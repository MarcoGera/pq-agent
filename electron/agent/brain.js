import fs from "node:fs";
import path from "node:path";
import { createBlockCollector } from "./blocks.js";
import { createToolset } from "./tools.js";

/**
 * Локальный «мозг» на node-llama-cpp (GGUF-модель, без облака и API).
 */
export class Brain {
  constructor({ onStatus } = {}) {
    this.onStatus = typeof onStatus === "function" ? onStatus : () => {};
    this.status = "idle"; // idle | missing | loading | ready | error
    this.error = null;
    this.modelPath = "";
    this.settings = {};
    this.lib = null;
    this.llama = null;
    this.model = null;
    this.active = null; // { conversationId, systemPrompt, session, context }
    this.loading = null;
    this.controllers = new Map();
  }

  snapshot() {
    const exists = !!this.modelPath && fs.existsSync(this.modelPath);
    let size = 0;
    if (exists) {
      try {
        size = fs.statSync(this.modelPath).size;
      } catch {
        /* ignore */
      }
    }
    return {
      status: this.status,
      error: this.error,
      modelPath: this.modelPath,
      modelName: this.modelPath ? path.basename(this.modelPath) : "",
      modelSize: size,
      exists,
    };
  }

  setStatus(status, error = null) {
    this.status = status;
    this.error = error;
    this.onStatus(this.snapshot());
  }

  async configure(settings) {
    const prevPath = this.modelPath;
    this.settings = settings || {};
    const nextPath = settings?.modelPath || "";
    if (prevPath && nextPath && path.resolve(prevPath) !== path.resolve(nextPath)) {
      await this.disposeModel();
    }
    this.modelPath = nextPath;
    if (!nextPath || !fs.existsSync(nextPath)) {
      this.setStatus("missing");
    } else if (this.status !== "ready" && this.status !== "loading") {
      this.setStatus("idle");
    }
  }

  async _disposeActive() {
    if (this.active) {
      try {
        await this.active.context.dispose();
      } catch {
        /* ignore */
      }
      this.active = null;
    }
  }

  async _disposeModelOnly() {
    await this._disposeActive();
    if (this.model) {
      try {
        await this.model.dispose();
      } catch {
        /* ignore */
      }
      this.model = null;
    }
  }

  async disposeModel() {
    await this._disposeModelOnly();
    if (this.llama) {
      try {
        await this.llama.dispose();
      } catch {
        /* ignore */
      }
      this.llama = null;
    }
    this.setStatus(this.modelPath && fs.existsSync(this.modelPath) ? "idle" : "missing");
  }

  async ensureLoaded() {
    if (this.status === "ready") return;
    if (!this.modelPath || !fs.existsSync(this.modelPath)) {
      this.setStatus("missing");
      const err = new Error("MODEL_MISSING");
      err.code = "MODEL_MISSING";
      throw err;
    }
    if (this.loading) return this.loading;

    this.loading = (async () => {
      this.setStatus("loading");
      try {
        if (!this.lib) this.lib = await import("node-llama-cpp");
        if (!this.llama) {
          this.llama = await this.lib.getLlama({
            gpu: Number(this.settings.gpuLayers) > 0 ? "auto" : false,
          });
        }
        await this._disposeModelOnly();
        this.model = await this.llama.loadModel({
          modelPath: this.modelPath,
          gpuLayers: Number(this.settings.gpuLayers) || 0,
        });
        this.setStatus("ready");
      } catch (e) {
        this.error = e?.message || String(e);
        this.setStatus("error", this.error);
        throw e;
      } finally {
        this.loading = null;
      }
    })();

    return this.loading;
  }

  async _ensureSession({ conversationId, systemPrompt, history }) {
    if (
      this.active &&
      this.active.conversationId === conversationId &&
      this.active.systemPrompt === systemPrompt
    ) {
      return this.active.session;
    }
    await this._disposeActive();

    const contextSize = Math.max(2048, Number(this.settings.contextSize) || 8192);
    let context;
    try {
      context = await this.model.createContext({ contextSize });
    } catch {
      context = await this.model.createContext({ contextSize: 4096 });
    }
    const session = new this.lib.LlamaChatSession({
      contextSequence: context.getSequence(),
      systemPrompt,
    });

    const hist = (history || [])
      .filter((m) => m && (m.type === "user" ? m.text : m.response && m.response.length))
      .slice(-12);
    if (hist.length) {
      try {
        session.setChatHistory(hist);
      } catch {
        /* ignore unsupported history */
      }
    }

    this.active = { conversationId, systemPrompt, session, context };
    return session;
  }

  stop(conversationId) {
    const controller = this.controllers.get(conversationId);
    if (controller) controller.abort();
  }

  async chat({ conversationId, history, userText, systemPrompt, workspace, emit }) {
    await this.ensureLoaded();

    const col = createBlockCollector(emit);
    const tools = createToolset({ workspace, emit: col.emit });
    const session = await this._ensureSession({ conversationId, systemPrompt, history });

    const controller = new AbortController();
    this.controllers.set(conversationId, controller);
    const started = Date.now();

    try {
      const finalText = await session.prompt(userText, {
        functions: tools.functions,
        temperature: Number(this.settings.temperature ?? 0.7),
        maxTokens: Number(this.settings.maxTokens ?? 1024),
        signal: controller.signal,
        stopOnAbortSignal: true,
        onTextChunk: (chunk) => {
          if (controller.signal.aborted) throw new Error("__PICKLE_ABORT__");
          col.delta(chunk);
        },
      });

      col.end();
      if (!col.blocks.some((b) => b.kind === "text") && finalText) {
        col.start("text");
        col.delta(finalText);
        col.end();
      }

      return {
        blocks: col.blocks,
        answer: col.answer || finalText || "",
        aborted: false,
        durationMs: Date.now() - started,
      };
    } catch (e) {
      col.end();
      if (controller.signal.aborted || e?.message === "__PICKLE_ABORT__") {
        return {
          blocks: col.blocks,
          answer: col.answer,
          aborted: true,
          durationMs: Date.now() - started,
        };
      }
      throw e;
    } finally {
      this.controllers.delete(conversationId);
    }
  }

  async forgetConversation(conversationId) {
    if (this.active && this.active.conversationId === conversationId) {
      await this._disposeActive();
    }
  }
}
