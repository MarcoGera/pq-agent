import { app, BrowserWindow, ipcMain, dialog, shell, Menu } from "electron";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

import { Store } from "./agent/store.js";
import { Brain } from "./agent/brain.js";
import { CloudBrain } from "./agent/cloud-brain.js";
import { runFallback } from "./agent/fallback.js";
import { buildSystemPrompt } from "./agent/prompt.js";
import {
  downloadModel,
  listModels,
  pickModelPath,
  MODEL_CATALOG,
} from "./agent/model-manager.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev = process.argv.includes("--dev");

// На части Windows-машин (RDP, виртуальные машины, старые/виртуальные
// видеоадаптеры) процесс GPU не может запуститься, и Chromium аварийно
// завершается с "GPU process isn't usable. Goodbye." Отключаем аппаратное
// ускорение, чтобы приложение гарантированно открывалось.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("disable-gpu-compositing");
// Запускаем GPU-часть внутри основного процесса и отключаем GPU-песочницу:
// отдельный GPU-процесс не может стартовать в части окружений (RDP/VM/UNC).
app.commandLine.appendSwitch("in-process-gpu");
app.commandLine.appendSwitch("disable-gpu-sandbox");

let win = null;
let store = null;
let brain = null; // локальный GGUF-движок (node-llama-cpp)
let cloud = null; // облачный OpenAI-совместимый движок
let downloadController = null;

function send(event) {
  if (win && !win.isDestroyed()) {
    win.webContents.send("pq-agent:event", event);
  }
}

function summary(conv) {
  return store.summary(conv);
}

function currentProvider() {
  return store?.settings?.provider === "cloud" ? "cloud" : "local";
}

function activeBrain() {
  return currentProvider() === "cloud" ? cloud : brain;
}

function modelSnapshot() {
  const provider = currentProvider();
  const engine = activeBrain();
  const snap = engine ? engine.snapshot() : { status: "missing" };
  return { ...snap, provider };
}

function createWindow() {
  const iconPath = path.join(__dirname, "..", "assets", "icon.png");
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    show: false,
    title: "[PQ] Agent",
    backgroundColor: "#0b0e10",
    autoHideMenuBar: true,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      // Приложение запускается с --no-sandbox (см. run.cmd и запись ниже),
      // поэтому renderer-песочница тоже отключена, иначе возможны конфликты
      // и пустое окно при запуске с сетевого (UNC) пути.
      sandbox: false,
      spellcheck: false,
    },
  });

  win.once("ready-to-show", () => win.show());

  if (process.argv.includes("--smoke")) {
    // Важно: подписываемся ДО loadFile, иначе на быстрой локальной загрузке
    // did-finish-load может сработать раньше, чем мы успеем повесить обработчик,
    // и приложение останется висеть открытым.
    const smokeTimer = setTimeout(() => {
      console.error("SMOKE_TIMEOUT");
      app.exit(3);
    }, 30000);
    win.webContents.once("did-finish-load", () => {
      clearTimeout(smokeTimer);
      console.log("SMOKE_OK");
      setTimeout(() => app.quit(), 400);
    });
    win.webContents.once("did-fail-load", (_event, code, description) => {
      clearTimeout(smokeTimer);
      console.error("SMOKE_FAIL", code, description);
      app.exit(2);
    });
  }

  win.loadFile(path.join(__dirname, "..", "src", "index.html"));

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith("file:")) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });

  if (isDev) win.webContents.openDevTools({ mode: "detach" });
  win.on("closed", () => {
    win = null;
  });
}

async function initCore() {
  Menu.setApplicationMenu(null);
  app.setAppUserModelId("PQAgent.Desktop");

  store = await new Store(app.getPath("userData")).init();

  if (!store.settings.workspace || !fs.existsSync(store.settings.workspace)) {
    store.updateSettings({ workspace: os.homedir() });
  }
  if (!store.settings.modelPath) {
    const found = pickModelPath();
    if (found) store.updateSettings({ modelPath: found });
  }

  brain = new Brain({
    onStatus: (model) => {
      if (currentProvider() === "local") {
        send({ type: "model-status", model: { ...model, provider: "local" } });
      }
    },
  });
  cloud = new CloudBrain({
    onStatus: (model) => {
      if (currentProvider() === "cloud") send({ type: "model-status", model });
    },
  });
  await brain.configure(store.settings);
  await cloud.configure(store.settings);
  await store.save();
}

async function handleSend(conversationId, text) {
  const conv = store.getConversation(conversationId);
  if (!conv) throw new Error("Чат не найден");

  const userMessage = {
    id: randomUUID(),
    role: "user",
    text,
    createdAt: Date.now(),
  };
  conv.messages.push(userMessage);
  if (!conv.title || conv.title === "Новый чат") {
    conv.title = text.replace(/\s+/g, " ").slice(0, 60);
  }
  conv.updatedAt = Date.now();
  await store.save();
  send({ type: "conv-updated", conversation: summary(conv) });
  send({ type: "turn-start", conversationId, userMessageId: userMessage.id });

  const workspace = conv.workspace || store.settings.workspace;
  const history = conv.messages
    .slice(0, -1)
    .map((m) =>
      m.role === "assistant"
        ? { type: "model", response: [m.text || ""] }
        : { type: "user", text: m.text || "" },
    )
    .filter((m) => (m.type === "user" ? m.text : (m.response[0] || "").trim()));

  const systemPrompt = buildSystemPrompt({ workspace, settings: store.settings });

  let result = null;
  try {
    if (currentProvider() === "cloud") {
      result = await cloud.chat({
        conversationId,
        history,
        userText: text,
        systemPrompt,
        workspace,
        emit: send,
      });
    } else {
      if (brain.status !== "ready" && brain.modelPath && fs.existsSync(brain.modelPath)) {
        try {
          await brain.ensureLoaded();
        } catch (e) {
          send({
            type: "notice",
            level: "warn",
            message: "Не удалось загрузить модель: " + (e?.message || e) + ". Отвечаю демо-ядром.",
          });
        }
      }

      if (brain.status === "ready") {
        result = await brain.chat({
          conversationId,
          history,
          userText: text,
          systemPrompt,
          workspace,
          emit: send,
        });
      } else {
        result = await runFallback({ text, workspace, emit: send });
      }
    }
  } catch (e) {
    send({
      type: "turn-error",
      conversationId,
      message: e?.message || String(e),
    });
    return { ok: false, error: e?.message || String(e) };
  }

  const assistant = {
    id: randomUUID(),
    role: "assistant",
    createdAt: Date.now(),
    text: result.answer || "",
    blocks: result.blocks || [],
  };
  conv.messages.push(assistant);
  conv.updatedAt = Date.now();
  await store.save();

  send({ type: "turn-end", conversationId, message: assistant, aborted: !!result.aborted });
  send({ type: "conv-updated", conversation: summary(conv) });
  return { ok: true, message: assistant };
}

function registerIpc() {
  ipcMain.handle("state:get", async () => ({
    settings: store.settings,
    model: modelSnapshot(),
    conversations: store.listConversations(),
    models: listModels(),
    catalog: MODEL_CATALOG,
    workspaceExists: !!store.settings.workspace && fs.existsSync(store.settings.workspace),
    appVersion: app.getVersion(),
    versions: {
      electron: process.versions.electron,
      node: process.versions.node,
      chrome: process.versions.chrome,
    },
  }));

  ipcMain.handle("settings:save", async (_e, patch) => {
    const safe = patch && typeof patch === "object" ? patch : {};
    const next = store.updateSettings(safe);
    await store.save();
    await brain.configure(next);
    await cloud.configure(next);
    send({ type: "settings", settings: next });
    send({ type: "model-status", model: modelSnapshot() });
    return { settings: next, model: modelSnapshot() };
  });

  ipcMain.handle("workspace:pick", async () => {
    const res = await dialog.showOpenDialog(win, {
      title: "Выберите рабочую папку",
      properties: ["openDirectory", "createDirectory"],
      defaultPath: store.settings.workspace || os.homedir(),
    });
    if (res.canceled || !res.filePaths?.length) return null;
    return res.filePaths[0];
  });

  ipcMain.handle("conv:create", async (_e, payload = {}) => {
    const conv = store.createConversation({
      workspace: payload.workspace || store.settings.workspace,
      title: payload.title,
    });
    await store.save();
    return conv;
  });

  ipcMain.handle("conv:get", async (_e, id) => store.getConversation(id));

  ipcMain.handle("conv:delete", async (_e, id) => {
    await brain.forgetConversation(id);
    await cloud.forgetConversation(id);
    const ok = await store.deleteConversation(id);
    return ok;
  });

  ipcMain.handle("conv:rename", async (_e, { id, title } = {}) => {
    return store.renameConversation(id, title);
  });

  ipcMain.handle("conv:pin", async (_e, { id, pinned } = {}) => {
    return store.pinConversation(id, pinned);
  });

  ipcMain.handle("conv:export", async (_e, { id } = {}) => {
    const conv = id ? store.getConversation(id) : null;
    const payload = id
      ? store.exportConversation(id)
      : { exportedAt: new Date().toISOString(), conversations: store.exportAllConversations() };
    if (!payload) return { ok: false, error: "Чат не найден" };
    const safe = (conv?.title || "chat").replace(/[^\wа-яА-ЯёЁ -]+/g, "").trim().slice(0, 40) || "chat";
    const defName = id ? `pq-agent-chat-${safe}.json` : "pq-agent-chats.json";
    const res = await dialog.showSaveDialog(win, {
      title: id ? "Экспорт чата" : "Экспорт всех чатов",
      defaultPath: path.join(app.getPath("documents"), defName),
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    await fs.promises.writeFile(res.filePath, JSON.stringify(payload, null, 2), "utf8");
    return { ok: true, path: res.filePath };
  });

  ipcMain.handle("conv:import", async () => {
    const res = await dialog.showOpenDialog(win, {
      title: "Импорт чатов",
      properties: ["openFile"],
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (res.canceled || !res.filePaths?.length) return { ok: false, canceled: true };
    const raw = await fs.promises.readFile(res.filePaths[0], "utf8");
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, error: "Не удалось прочитать JSON-файл." };
    }
    try {
      const imported = await store.importConversations(parsed);
      return { ok: true, imported: imported.length, conversations: imported };
    } catch (e) {
      return { ok: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle("conv:set-workspace", async (_e, { id, workspace } = {}) => {
    const conv = store.getConversation(id);
    if (!conv) return null;
    if (workspace && fs.existsSync(workspace)) conv.workspace = workspace;
    conv.updatedAt = Date.now();
    await store.save();
    return summary(conv);
  });

  ipcMain.handle("chat:send", async (_e, { conversationId, text } = {}) => {
    const value = String(text || "").trim();
    if (!conversationId) return { ok: false, error: "Не выбран чат" };
    if (!value) return { ok: false, error: "Пустое сообщение" };
    return handleSend(conversationId, value);
  });

  ipcMain.handle("chat:stop", async (_e, { conversationId } = {}) => {
    if (conversationId) {
      if (brain) brain.stop(conversationId);
      if (cloud) cloud.stop(conversationId);
    }
    return { ok: true };
  });

  ipcMain.handle("model:pick", async () => {
    const res = await dialog.showOpenDialog(win, {
      title: "Выберите GGUF-модель",
      properties: ["openFile"],
      filters: [{ name: "GGUF модель", extensions: ["gguf"] }],
      defaultPath: path.join(os.homedir(), ".pq-agent", "models"),
    });
    if (res.canceled || !res.filePaths?.length) return { ok: false };
    store.updateSettings({ modelPath: res.filePaths[0] });
    await store.save();
    await brain.configure(store.settings);
    send({ type: "model-status", model: modelSnapshot() });
    return { ok: true, model: modelSnapshot() };
  });

  ipcMain.handle("model:load", async () => {
    try {
      await brain.ensureLoaded();
      return { ok: true, model: modelSnapshot() };
    } catch (e) {
      return { ok: false, error: e?.message || String(e), model: modelSnapshot() };
    }
  });

  ipcMain.handle("model:unload", async () => {
    await brain.disposeModel();
    return { ok: true, model: modelSnapshot() };
  });

  ipcMain.handle("model:download", async (_e, { variant } = {}) => {
    if (downloadController) return { ok: false, error: "Загрузка уже идёт" };
    downloadController = new AbortController();
    const key = variant === "small" ? "small" : "standard";
    (async () => {
      try {
        const dest = await downloadModel({
          variant: key,
          signal: downloadController.signal,
          onProgress: (progress) => send({ type: "model-download", ...progress }),
        });
        store.updateSettings({ modelPath: dest });
        await store.save();
        await brain.configure(store.settings);
        send({ type: "model-status", model: modelSnapshot() });
        brain.ensureLoaded().catch((e) => {
          send({ type: "model-status", model: modelSnapshot() });
          send({ type: "notice", level: "warn", message: "Модель скачана, но не загрузилась: " + (e?.message || e) });
        });
      } catch (e) {
        send({
          type: "model-download",
          phase: e?.name === "AbortError" ? "cancelled" : "error",
          message: e?.message || String(e),
        });
      } finally {
        downloadController = null;
      }
    })();
    return { ok: true };
  });

  ipcMain.handle("model:cancel-download", async () => {
    if (downloadController) downloadController.abort();
    return { ok: true };
  });

  ipcMain.handle("cloud:test", async (_e, config) => {
    const patch = config && typeof config === "object" ? config : {};
    const probe = new CloudBrain({});
    try {
      await probe.configure({ ...store.settings, ...patch });
      await probe.test();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle("folder:open", async (_e, target) => {
    if (typeof target === "string" && target) await shell.openPath(target);
    return { ok: true };
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    await initCore();
    registerIpc();
    createWindow();
  });

  app.on("window-all-closed", () => {
    app.quit();
  });
}
