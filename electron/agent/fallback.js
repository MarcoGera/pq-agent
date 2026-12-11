import { createBlockCollector } from "./blocks.js";
import { createToolset } from "./tools.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fence = (code, lang = "") => "```" + lang + "\n" + code + "\n```";

const HELP = [
  "Я **[PQ] Agent** — локальный AI-агент. Сейчас активен **демо-режим** (языковая модель ещё не загружена).",
  "",
  "Что я умею даже без модели:",
  "- «покажи файлы» — содержимое рабочей папки",
  "- «прочитай package.json» — чтение файла",
  "- «создай test.txt с текстом: привет» — создание файла",
  "- «запусти node --version» — выполнение команды",
  "",
  "Чтобы включить полноценное мышление и анализ кода — откройте ⚙️ Настройки → «Модель» и скачайте Qwen2.5-3B (≈2 ГБ). Всё работает локально, без облака и API.",
].join("\n");

export async function runFallback({ text, workspace, emit }) {
  const col = createBlockCollector(emit);
  const tools = createToolset({ workspace, emit: col.emit });

  const type = async (s, speed = 1) => {
    const step = 4;
    for (let i = 0; i < s.length; i += step) {
      col.delta(s.slice(i, i + step));
      if (speed) await sleep(speed);
    }
  };

  const thought = async (s) => {
    col.start("thought");
    await type(s, 0);
    col.end("thought");
  };

  const answer = async (s) => {
    col.start("text");
    await type(s, 1);
    col.end("text");
    return col.answer;
  };

  const runTool = async (name, args) => {
    const fn = tools.functions[name];
    if (!fn) return "";
    return await fn.handler(args);
  };

  const q = (text || "").trim();
  if (!q) return { blocks: col.blocks, answer: "" };

  const greeting = /^(привет|здравств|хай|hello|hi|добрый|доброе)/i.test(q);
  if (greeting) {
    await thought("Приветствие. Модель не загружена, отвечает встроенное офлайн-ядро.");
    const a = await answer(
      [
        "Привет! Я **[PQ] Agent** — ваш локальный агент.",
        "",
        "Сейчас я работаю на встроенном демо-ядре: полноценная модель ещё не установлена, поэтому сложные рассуждения недоступны. Но базовые операции — уже работают.",
        "",
        "Скачайте локальную модель (≈2 ГБ) в настройках, и я стану заметно умнее. Всё считается на вашем компьютере, без API и облака.",
      ].join("\n"),
    );
    return { blocks: col.blocks, answer: a };
  }

  if (/(кто ты|что ты|твои возможност|помощь|help|что умеешь)/i.test(q)) {
    await thought("Запрос о возможностях. Показываю справку по демо-режиму.");
    const a = await answer(HELP);
    return { blocks: col.blocks, answer: a };
  }

  const wantsList =
    /^(ls|dir)\b/i.test(q) ||
    /(покажи|список|list)\s+(файл|папк|каталог)/i.test(q) ||
    /(файлы|папки)\s+(в|рабочей)/i.test(q) ||
    /что\s+в\s+папк/i.test(q);

  if (wantsList) {
    await thought("Похоже на запрос списка файлов. Вызываю list_dir для рабочей папки.");
    const out = await runTool("list_dir", { path: "." });
    const a = await answer(
      `Содержимое рабочей папки:\n\n${fence(out)}\n\nПапка: ${workspace}`,
    );
    return { blocks: col.blocks, answer: a };
  }

  const readMatch = q.match(/(?:прочитай|прочти|открой|read|cat)\s+(?:файл\s+)?["'`]?([^\s"'`]+)["'`]?/i);
  if (readMatch && !/^(файл|файлы|папк|папку|каталог)$/i.test(readMatch[1])) {
    const p = readMatch[1];
    await thought(`Запрос на чтение файла «${p}». Вызываю read_file.`);
    const out = await runTool("read_file", { path: p });
    const ok = !out.startsWith("Ошибка инструмента:");
    const body = ok ? out.slice(0, 6000) + (out.length > 6000 ? "\n… (обрезано в ответе)" : "") : out;
    const a = await answer(ok ? `Прочитал \`${p}\`:\n\n${fence(body)}` : out);
    return { blocks: col.blocks, answer: a };
  }

  const writeMatch = q.match(
    /(?:создай|запиши|write|create)\s+(?:файл\s+)?["'`]?([^\s"'`]+)["'`]?(?:\s+(?:с|со)\s+(?:содержимым|текстом))?\s*[:\-]?\s*([\s\S]*)$/i,
  );
  if (writeMatch) {
    const [, p, body] = writeMatch;
    const content = (body || "").replace(/^["']|["']$/g, "");
    if (!content.trim()) {
      const a = await answer(`Укажите содержимое файла: «создай ${p} с текстом: ...».`);
      return { blocks: col.blocks, answer: a };
    }
    await thought(`Запрос на создание файла «${p}». Вызываю write_file.`);
    const out = await runTool("write_file", { path: p, content });
    const a = await answer(out.startsWith("Ошибка") ? out : `Готово. ${out}`);
    return { blocks: col.blocks, answer: a };
  }

  const runMatch = q.match(/^(?:запусти|выполни|run|exec|cmd)\s*[:\-]?\s*([\s\S]+)$/i);
  if (runMatch) {
    const cmd = runMatch[1].trim();
    await thought(`Запрос на выполнение команды. Запускаю в PowerShell: ${cmd.slice(0, 160)}`);
    const out = await runTool("run_command", { command: cmd });
    const a = await answer(`Выполнил команду:\n\n${fence(out)}`);
    return { blocks: col.blocks, answer: a };
  }

  await thought(
    `Запрос: «${q.slice(0, 160)}». Демо-ядро разбирает его по ключевым словам: для сложного анализа нужна языковая модель.`,
  );
  const a = await answer(
    [
      "Я принял запрос, но сейчас работаю в **демо-режиме** — без языковой модели я умею только простые операции с файлами и командами.",
      "",
      "**Чтобы включить полноценный интеллект:** ⚙️ Настройки → «Модель» → «Скачать Qwen2.5-3B» (≈2 ГБ). После загрузки я смогу анализировать код, планировать и выполнять многошаговые задачи.",
      "",
      "Пока доступны команды: «покажи файлы», «прочитай <файл>», «создай <файл> с текстом: …», «запусти <команда>».",
    ].join("\n"),
  );
  return { blocks: col.blocks, answer: a };
}
