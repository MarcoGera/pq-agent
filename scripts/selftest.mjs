import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createToolset } from "../electron/agent/tools.js";
import { runFallback } from "../electron/agent/fallback.js";

const ws = await fs.mkdtemp(path.join(os.tmpdir(), "pickle-selftest-"));
const events = [];
const emit = (e) => events.push(e);
const tools = createToolset({ workspace: ws, emit });

const results = [];
function check(name, ok, extra = "") {
  results.push({ name, ok, extra });
}

try {
  const w = await tools.functions.write_file.handler({ path: "demo/hello.txt", content: "привет\nмир\n" });
  check("write_file", w.includes("Записано"), w);

  const r = await tools.functions.read_file.handler({ path: "demo/hello.txt" });
  check("read_file", r.includes("привет"), r.slice(0, 60));

  const rep = await tools.functions.replace_in_file.handler({ path: "demo/hello.txt", find: "мир", replace: "Pickle" });
  check("replace_in_file", rep.includes("Заменено"), rep);

  const list = await tools.functions.list_dir.handler({ path: "." });
  check("list_dir", list.includes("demo"), list.split("\n")[1]);

  const search = await tools.functions.search_files.handler({ query: "Pickle" });
  check("search_files", search.includes("hello.txt"), search.slice(0, 80));

  const cmd = await tools.functions.run_command.handler({ command: "node --version" });
  check("run_command", /v\d+\./.test(cmd), cmd.split("\n")[0]);

  const outside = await tools.functions.read_file.handler({ path: "../../../etc/passwd" });
  check("sandbox blocks ..", outside.startsWith("Ошибка"), outside.slice(0, 60));

  const fb = await runFallback({ text: "покажи файлы", workspace: ws, emit });
  check("fallback stream", fb.blocks.some((b) => b.kind === "tool") && !!fb.answer, `blocks=${fb.blocks.length}`);

  const fb2 = await runFallback({ text: "привет", workspace: ws, emit });
  check("fallback greeting", fb2.answer.includes("[PQ] Agent"), fb2.answer.slice(0, 40));
} finally {
  await fs.rm(ws, { recursive: true, force: true }).catch(() => {});
}

let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.extra ? "  — " + r.extra.replace(/\n/g, " ⏎ ").slice(0, 90) : ""}`);
  if (!r.ok) failed += 1;
}
console.log(`\n${results.length - failed}/${results.length} passed, events: ${events.length}`);
process.exitCode = failed ? 1 : 0;
