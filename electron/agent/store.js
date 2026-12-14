import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

export const defaultSettings = () => ({
  workspace: os.homedir(),
  // "local" = GGUF через node-llama-cpp, "cloud" = OpenAI-совместимый API
  provider: "local",

  // Локальная модель
  modelPath: "",
  contextSize: 8192,
  temperature: 0.7,
  maxTokens: 1024,
  gpuLayers: 0,

  // Облачная модель (OpenAI-совместимый API: OpenAI, OpenRouter, LM Studio, Ollama и т.д.)
  cloudBaseUrl: "https://api.openai.com/v1",
  cloudApiKey: "",
  cloudModel: "gpt-4o-mini",

  showThoughts: true,
  extraSystemPrompt: "",
});

export class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, "data.json");
    this.data = { settings: defaultSettings(), conversations: [] };
  }

  async init() {
    await fs.mkdir(this.dir, { recursive: true });
    try {
      const raw = await fs.readFile(this.file, "utf8");
      const parsed = JSON.parse(raw);
      this.data.settings = { ...defaultSettings(), ...(parsed.settings || {}) };
      this.data.conversations = Array.isArray(parsed.conversations) ? parsed.conversations : [];
    } catch {
      /* first run or corrupted file — start fresh */
    }
    return this;
  }

  async save() {
    try {
      await fs.writeFile(this.file, JSON.stringify(this.data, null, 2), "utf8");
    } catch (e) {
      console.error("[PQ] Agent: не удалось сохранить данные:", e?.message || e);
    }
  }

  get settings() {
    return this.data.settings;
  }

  updateSettings(patch) {
    this.data.settings = { ...this.data.settings, ...(patch || {}) };
    return this.data.settings;
  }

  summary(conv) {
    return {
      id: conv.id,
      title: conv.title || "Новый чат",
      updatedAt: conv.updatedAt || conv.createdAt || Date.now(),
      createdAt: conv.createdAt || Date.now(),
      messageCount: conv.messages?.length || 0,
      workspace: conv.workspace || "",
      pinned: !!conv.pinned,
      pinnedAt: conv.pinnedAt || 0,
    };
  }

  listConversations() {
    return [...this.data.conversations]
      .sort((a, b) => {
        const ap = a.pinned ? 1 : 0;
        const bp = b.pinned ? 1 : 0;
        if (ap !== bp) return bp - ap;
        const at = a.pinned ? (a.pinnedAt || a.updatedAt || 0) : (a.updatedAt || 0);
        const bt = b.pinned ? (b.pinnedAt || b.updatedAt || 0) : (b.updatedAt || 0);
        return bt - at;
      })
      .map((c) => this.summary(c));
  }

  getConversation(id) {
    return this.data.conversations.find((c) => c.id === id) || null;
  }

  createConversation({ workspace, title } = {}) {
    const now = Date.now();
    const conv = {
      id: randomUUID(),
      title: title || "Новый чат",
      createdAt: now,
      updatedAt: now,
      workspace: workspace || this.settings.workspace || os.homedir(),
      messages: [],
      pinned: false,
      pinnedAt: 0,
    };
    this.data.conversations.push(conv);
    return conv;
  }

  async deleteConversation(id) {
    const idx = this.data.conversations.findIndex((c) => c.id === id);
    if (idx === -1) return false;
    this.data.conversations.splice(idx, 1);
    await this.save();
    return true;
  }

  async renameConversation(id, title) {
    const conv = this.getConversation(id);
    if (!conv) return null;
    conv.title = String(title || "").trim().slice(0, 120) || "Новый чат";
    conv.updatedAt = Date.now();
    await this.save();
    return this.summary(conv);
  }

  async pinConversation(id, pinned) {
    const conv = this.getConversation(id);
    if (!conv) return null;
    conv.pinned = !!pinned;
    conv.pinnedAt = conv.pinned ? Date.now() : 0;
    conv.updatedAt = Date.now();
    await this.save();
    return this.summary(conv);
  }

  exportConversation(id) {
    const conv = this.getConversation(id);
    if (!conv) return null;
    return JSON.parse(JSON.stringify(conv));
  }

  exportAllConversations() {
    return JSON.parse(JSON.stringify(this.data.conversations || []));
  }

  normalizeImportedConversation(raw) {
    if (!raw || typeof raw !== "object") return null;
    const now = Date.now();
    const messages = Array.isArray(raw.messages)
      ? raw.messages
          .filter((m) => m && typeof m === "object")
          .map((m) => {
            const msg = {
              id: typeof m.id === "string" && m.id ? m.id : randomUUID(),
              role: ["user", "assistant", "system", "tool"].includes(m.role) ? m.role : "assistant",
              text: typeof m.text === "string" ? m.text : "",
              createdAt: typeof m.createdAt === "number" ? m.createdAt : now,
            };
            if (Array.isArray(m.blocks)) msg.blocks = m.blocks;
            return msg;
          })
      : [];
    return {
      id: randomUUID(),
      title: String(raw.title || "Импортированный чат").trim().slice(0, 120) || "Импортированный чат",
      createdAt: typeof raw.createdAt === "number" ? raw.createdAt : now,
      updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : now,
      workspace:
        typeof raw.workspace === "string" && raw.workspace
          ? raw.workspace
          : this.settings.workspace || os.homedir(),
      messages,
      pinned: !!raw.pinned,
      pinnedAt: typeof raw.pinnedAt === "number" ? raw.pinnedAt : 0,
    };
  }

  async importConversations(payload) {
    let items = [];
    if (Array.isArray(payload)) items = payload;
    else if (payload && typeof payload === "object" && Array.isArray(payload.conversations)) {
      items = payload.conversations;
    } else if (payload && typeof payload === "object" && (payload.messages || payload.title)) {
      items = [payload];
    } else {
      throw new Error("Некорректный формат файла импорта.");
    }

    const imported = [];
    for (const raw of items) {
      const conv = this.normalizeImportedConversation(raw);
      if (conv) {
        this.data.conversations.push(conv);
        imported.push(this.summary(conv));
      }
    }
    if (!imported.length) throw new Error("В файле не найдено чатов для импорта.");
    await this.save();
    return imported;
  }
}
