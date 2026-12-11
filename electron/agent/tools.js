import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";

const execFileP = promisify(execFile);
const MAX_OUTPUT = 24000;
const MAX_MODEL_OUTPUT = 8000;
const MAX_READ_BYTES = 2 * 1024 * 1024;

const SKIP_DIRS = new Set([
  "node_modules", ".git", ".hg", ".svn", "dist", "build", "out", ".next",
  ".nuxt", ".cache", "coverage", "vendor", "__pycache__", ".venv", "venv",
  "target", ".idea", ".vs",
]);

const DENY_COMMANDS = [
  /\bformat\s+[a-z]:/i,
  /\bdiskpart\b/i,
  /\bbcdedit\b/i,
  /\bshutdown\b/i,
  /\brestart-computer\b/i,
  /\bstop-computer\b/i,
  /\bdel\s+\/[fsq]+\s+[a-z]:\\/i,
  /\brd\s+\/s\s+\/q\s+[a-z]:\\/i,
  /\brmdir\s+\/s\s+\/q\s+[a-z]:\\/i,
  /\bmkfs\b/i,
  /\bRemove-Item\b[^\n]*(?:-Recurse|\s-r\s)[^\n]*[a-zA-Z]:\\/i,
  /\bwmic\s+logicaldisk\b/i,
  /\bnet\s+user\b[^\n]*\/add/i,
];

function clampText(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  if (text.length <= MAX_OUTPUT) return text;
  return text.slice(0, MAX_OUTPUT) + `\n\n… (вывод обрезан, всего ${text.length} символов)`;
}

function resolveSafe(root, target = ".") {
  const abs = path.resolve(root, target || ".");
  const rel = path.relative(root, abs);
  if (rel && (rel.startsWith("..") || path.isAbsolute(rel))) {
    throw new Error(`Путь вне рабочей папки: ${target}`);
  }
  return abs;
}

function relPath(root, abs) {
  return path.relative(root, abs) || ".";
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return "?";
  if (bytes < 1024) return bytes + " Б";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " КБ";
  return (bytes / 1024 / 1024).toFixed(1) + " МБ";
}

function isBinary(buf) {
  return buf.subarray(0, 8000).includes(0);
}

export function createToolset({ workspace, emit }) {
  const root = path.resolve(workspace || process.cwd());

  const definitions = {
    list_dir: {
      description:
        "List files and folders in a directory inside the workspace. Use '.' for the workspace root.",
      params: {
        type: "object",
        properties: {
          path: { type: "string", description: "Directory path relative to the workspace. Default '.'" },
        },
      },
      async run({ path: p = "." } = {}) {
        const abs = resolveSafe(root, p);
        const entries = await fs.readdir(abs, { withFileTypes: true });
        const rows = [];
        for (const e of entries.slice(0, 400)) {
          if (e.isDirectory()) rows.push(`[dir]  ${e.name}/`);
          else if (e.isFile()) {
            let size = "";
            try {
              size = ` (${formatSize((await fs.stat(path.join(abs, e.name))).size)})`;
            } catch {
              /* ignore */
            }
            rows.push(`[file] ${e.name}${size}`);
          } else rows.push(`[link] ${e.name}`);
        }
        rows.sort((a, b) => {
          const ad = a.startsWith("[dir]");
          const bd = b.startsWith("[dir]");
          if (ad !== bd) return ad ? -1 : 1;
          return a.localeCompare(b);
        });
        return (
          `Папка: ${relPath(root, abs)}\n` +
          (rows.length ? rows.join("\n") : "(пусто)") +
          (entries.length > 400 ? `\n… показано 400 из ${entries.length}` : "")
        );
      },
    },

    read_file: {
      description: "Read a text file from the workspace. Returns its content.",
      params: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path relative to the workspace" },
          startLine: { type: "number", description: "Optional first line (1-based)" },
          endLine: { type: "number", description: "Optional last line (inclusive)" },
        },
        required: ["path"],
      },
      async run({ path: p, startLine, endLine } = {}) {
        if (!p) throw new Error("Укажите путь к файлу");
        const abs = resolveSafe(root, p);
        const st = await fs.stat(abs);
        if (st.isDirectory()) throw new Error("Это папка — используйте list_dir");
        if (st.size > MAX_READ_BYTES) {
          throw new Error(`Файл слишком большой (${formatSize(st.size)}), максимум ${formatSize(MAX_READ_BYTES)}`);
        }
        const buf = await fs.readFile(abs);
        if (isBinary(buf)) throw new Error("Похоже, это бинарный файл");
        const all = buf.toString("utf8").split(/\r?\n/);
        let from = 1;
        let to = all.length;
        if (Number.isFinite(Number(startLine))) from = Math.max(1, Number(startLine));
        if (Number.isFinite(Number(endLine))) to = Math.min(all.length, Number(endLine));
        const slice = all.slice(from - 1, to);
        return `# ${relPath(root, abs)} (строки ${from}–${to} из ${all.length})\n` + slice.join("\n");
      },
    },

    write_file: {
      description:
        "Create or overwrite a text file in the workspace. Parent folders are created automatically.",
      params: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path relative to the workspace" },
          content: { type: "string", description: "Full file content" },
          append: { type: "boolean", description: "Append instead of overwrite" },
        },
        required: ["path", "content"],
      },
      async run({ path: p, content = "", append = false } = {}) {
        if (!p) throw new Error("Укажите путь к файлу");
        const abs = resolveSafe(root, p);
        await fs.mkdir(path.dirname(abs), { recursive: true });
        if (append) await fs.appendFile(abs, String(content), "utf8");
        else await fs.writeFile(abs, String(content), "utf8");
        const st = await fs.stat(abs);
        return `${append ? "Дописано в" : "Записано в"} ${relPath(root, abs)} — ${formatSize(st.size)}.`;
      },
    },

    replace_in_file: {
      description:
        "Replace an exact text fragment inside a file. By default the fragment must occur exactly once.",
      params: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path relative to the workspace" },
          find: { type: "string", description: "Exact text to find" },
          replace: { type: "string", description: "Replacement text" },
          all: { type: "boolean", description: "Replace every occurrence" },
        },
        required: ["path", "find", "replace"],
      },
      async run({ path: p, find, replace = "", all = false } = {}) {
        if (!p) throw new Error("Укажите путь к файлу");
        if (typeof find !== "string" || find.length === 0) throw new Error("Пустой фрагмент поиска");
        const abs = resolveSafe(root, p);
        const original = await fs.readFile(abs, "utf8");
        const count = original.split(find).length - 1;
        if (count === 0) throw new Error("Фрагмент не найден в файле");
        if (count > 1 && !all) {
          throw new Error(`Фрагмент встречается ${count} раз. Уточните его или передайте all=true`);
        }
        const updated = all ? original.split(find).join(replace) : original.replace(find, replace);
        await fs.writeFile(abs, updated, "utf8");
        return `Заменено вхождений: ${all ? count : 1} в ${relPath(root, abs)}.`;
      },
    },

    delete_path: {
      description: "Delete a file or folder inside the workspace. Folders require recursive=true.",
      params: {
        type: "object",
        properties: {
          path: { type: "string", description: "Path relative to the workspace" },
          recursive: { type: "boolean", description: "Allow deleting a non-empty folder" },
        },
        required: ["path"],
      },
      async run({ path: p, recursive = false } = {}) {
        if (!p) throw new Error("Укажите путь");
        const abs = resolveSafe(root, p);
        if (abs === root) throw new Error("Нельзя удалить корень рабочей папки");
        const st = await fs.lstat(abs);
        if (st.isDirectory() && !recursive) {
          throw new Error("Это папка. Передайте recursive=true для удаления");
        }
        await fs.rm(abs, { recursive: !!recursive, force: false });
        return `Удалено: ${relPath(root, abs)}.`;
      },
    },

    run_command: {
      description:
        "Run a non-interactive PowerShell command in the workspace folder and return stdout, stderr and the exit code.",
      params: {
        type: "object",
        properties: {
          command: { type: "string", description: "PowerShell command to execute" },
          timeoutSec: { type: "number", description: "Timeout in seconds (default 60, max 300)" },
        },
        required: ["command"],
      },
      async run({ command = "", timeoutSec = 60 } = {}) {
        const cmd = String(command).trim();
        if (!cmd) throw new Error("Пустая команда");
        if (cmd.length > 4000) throw new Error("Команда слишком длинная");
        if (DENY_COMMANDS.some((re) => re.test(cmd))) {
          throw new Error("Команда заблокирована политикой безопасности");
        }
        const timeout = Math.min(Math.max(Number(timeoutSec) || 60, 1), 300) * 1000;
        const wrapped =
          "$ProgressPreference='SilentlyContinue';" +
          "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;" +
          cmd;
        try {
          const { stdout, stderr } = await execFileP(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", wrapped],
            { cwd: root, timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true, encoding: "utf8" },
          );
          return (
            `$ ${cmd}\nкод выхода: 0\n` +
            (stdout ? `--- stdout ---\n${stdout}` : "") +
            (stderr ? `\n--- stderr ---\n${stderr}` : "")
          ).trim();
        } catch (err) {
          const out = err.stdout || "";
          const errOut = err.stderr || "";
          const code = err.killed ? "прервано по таймауту" : err.code ?? "ошибка";
          return (
            `$ ${cmd}\nкод выхода: ${code}\n` +
            (out ? `--- stdout ---\n${out}` : "") +
            (errOut ? `\n--- stderr ---\n${errOut}` : "")
          ).trim();
        }
      },
    },

    search_files: {
      description:
        "Recursively search for text or file names inside the workspace. Returns matching lines as file:line: text.",
      params: {
        type: "object",
        properties: {
          query: { type: "string", description: "Text to search for (case-insensitive)" },
          path: { type: "string", description: "Folder to start from, default '.'" },
          maxResults: { type: "number", description: "Maximum matches, default 60" },
        },
        required: ["query"],
      },
      async run({ query, path: p = ".", maxResults = 60 } = {}) {
        const needle = String(query || "").trim();
        if (!needle) throw new Error("Пустой поисковый запрос");
        const abs = resolveSafe(root, p);
        const limit = Math.min(Math.max(Number(maxResults) || 60, 1), 200);
        const results = [];
        const lower = needle.toLowerCase();

        async function walk(dir, depth) {
          if (results.length >= limit || depth > 12) return;
          let entries;
          try {
            entries = await fs.readdir(dir, { withFileTypes: true });
          } catch {
            return;
          }
          for (const e of entries) {
            if (results.length >= limit) return;
            const full = path.join(dir, e.name);
            if (e.isDirectory()) {
              if (SKIP_DIRS.has(e.name)) continue;
              await walk(full, depth + 1);
            } else if (e.isFile()) {
              const rel = relPath(root, full);
              if (e.name.toLowerCase().includes(lower)) results.push(`${rel}: (имя файла)`);
              let st;
              try {
                st = await fs.stat(full);
              } catch {
                continue;
              }
              if (st.size > 512 * 1024) continue;
              let buf;
              try {
                buf = await fs.readFile(full);
              } catch {
                continue;
              }
              if (isBinary(buf)) continue;
              const content = buf.toString("utf8");
              if (!content.toLowerCase().includes(lower)) continue;
              const lines = content.split(/\r?\n/);
              for (let i = 0; i < lines.length; i++) {
                if (lines[i].toLowerCase().includes(lower)) {
                  results.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 200)}`);
                  if (results.length >= limit) return;
                }
              }
            }
          }
        }

        await walk(abs, 0);
        return results.length ? results.join("\n") : "Ничего не найдено.";
      },
    },

    get_time: {
      description: "Return the current local date and time.",
      params: { type: "object", properties: {} },
      async run() {
        const now = new Date();
        return now.toLocaleString("ru-RU", { dateStyle: "full", timeStyle: "medium" });
      },
    },
  };

  const functions = {};
  for (const [name, def] of Object.entries(definitions)) {
    functions[name] = {
      description: def.description,
      params: def.params,
      async handler(args = {}) {
        const id = randomUUID();
        const safeArgs = args && typeof args === "object" ? args : {};
        emit({ type: "tool-start", id, name, args: safeArgs });
        const started = Date.now();
        try {
          const output = await def.run(safeArgs);
          const text = clampText(output);
          emit({ type: "tool-end", id, ok: true, output: text, durationMs: Date.now() - started });
          if (text.length > MAX_MODEL_OUTPUT) {
            return text.slice(0, MAX_MODEL_OUTPUT) + "\n\n… (результат обрезан для модели; используйте диапазон строк)";
          }
          return text;
        } catch (err) {
          const message = err && err.message ? err.message : String(err);
          emit({ type: "tool-end", id, ok: false, output: message, durationMs: Date.now() - started });
          return "Ошибка инструмента: " + message;
        }
      },
    };
  }

  return { functions, root };
}
