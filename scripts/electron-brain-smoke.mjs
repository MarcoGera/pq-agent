// Диагностический запуск «мозга» внутри Electron (не часть приложения).
// Запуск: electron scripts/electron-brain-smoke.mjs
import { app } from "electron";
import path from "node:path";
import os from "node:os";
import { Brain } from "../electron/agent/brain.js";

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const model = path.join(
    os.homedir(),
    ".pq-agent",
    "models",
    "qwen2.5-1.5b-instruct-q4_k_m.gguf"
  );
  const brain = new Brain({ onStatus: (s) => console.log("status", s.status, s.error || "") });
  await brain.configure({ modelPath: model, contextSize: 1024, temperature: 0.1, maxTokens: 48, gpuLayers: 0 });
  const events = [];
  const result = await brain.chat({
    conversationId: "electron-smoke",
    history: [],
    userText: "Ответь одним словом: сколько будет 2+2?",
    systemPrompt: "Ты полезный ассистент. Отвечай кратко по-русски.",
    workspace: process.cwd(),
    emit: (e) => events.push(e.type),
  });
  console.log("ANSWER=" + JSON.stringify(result.answer));
  console.log("BLOCKS=" + result.blocks.length + " EVENTS=" + events.length);
  console.log("ELECTRON_BRAIN_OK");
  setTimeout(() => app.quit(), 300);
}).catch((err) => {
  console.error("ELECTRON_BRAIN_FAIL", err && err.stack ? err.stack : String(err));
  app.exit(2);
});
