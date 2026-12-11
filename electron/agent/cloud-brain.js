import { createBlockCollector } from "./blocks.js";
import { createToolset } from "./tools.js";

/**
 * "Мозг" через облачный OpenAI-совместимый API (Chat Completions + tools).
 * Работает с OpenAI, OpenRouter, Groq, Together, LM Studio, Ollama (/v1) и т.п.
 */
export class CloudBrain {
  constructor({ onStatus } = {}) {
    this.onStatus = typeof onStatus === "function" ? onStatus : () => {};
    this.status = "missing"; // missing | ready | error
    this.error = null;
    this.settings = {};
    this.modelName = "";
    this.baseUrl = "";
    this.controllers = new Map();
  }

  snapshot() {
    const model = (this.settings.cloudModel || "").trim();
    const base = (this.settings.cloudBaseUrl || "").trim();
    return {
      status: this.status,
      error: this.error,
      modelPath: base,
      modelName: model || "",
      modelSize: 0,
      exists: !!model,
      provider: "cloud",
    };
  }

  setStatus(status, error = null) {
    this.status = status;
    this.error = error;
    this.onStatus(this.snapshot());
  }

  async configure(settings) {
    this.settings = settings || {};
    this.modelName = (settings?.cloudModel || "").trim();
    this.baseUrl = (settings?.cloudBaseUrl || "").trim();
    if (!this.modelName) {
      this.setStatus("missing");
    } else {
      this.setStatus("ready");
    }
  }

  async ensureLoaded() {
    // Для облака "загрузка" не нужна — достаточно конфигурации.
    if (!this.modelName) {
      const err = new Error("Не указана облачная модель (cloudModel)");
      err.code = "MODEL_MISSING";
      this.setStatus("missing", err.message);
      throw err;
    }
    this.setStatus("ready");
  }

  async disposeModel() {
    // нечего освобождать
    this.setStatus(this.modelName ? "ready" : "missing");
  }

  async test() {
    // Небольшой пробный запрос, чтобы проверить URL/ключ/модель.
    await this.ensureLoaded();
    const res = await fetch(this._url("/chat/completions"), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...this._authHeaders() },
      body: JSON.stringify({
        model: (this.settings.cloudModel || "").trim(),
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 1,
        stream: false,
      }),
    });
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      throw new Error(this._friendlyHttpError(res.status, t));
    }
    return { ok: true };
  }

  stop(conversationId) {
    const controller = this.controllers.get(conversationId);
    if (controller) controller.abort();
  }

  async forgetConversation(_conversationId) {
    // состояние хранится в истории чата, отдельной сессии нет
  }

  _authHeaders() {
    const key = (this.settings.cloudApiKey || "").trim();
    if (!key) return {};
    return { Authorization: `Bearer ${key}` };
  }

  _url(path) {
    let base = (this.settings.cloudBaseUrl || "https://api.openai.com/v1").trim();
    if (!base) base = "https://api.openai.com/v1";
    base = base.replace(/\/+$/, "");
    if (base.endsWith("/chat/completions") && path === "/chat/completions") return base;
    return base + path;
  }

  _friendlyHttpError(status, bodyText) {
    let detail = "";
    try {
      const j = JSON.parse(bodyText);
      detail =
        j?.error?.message ||
        j?.error?.code ||
        j?.message ||
        j?.detail ||
        "";
    } catch {
      detail = (bodyText || "").slice(0, 300);
    }
    const prefix = `Ошибка API (${status})`;
    return detail ? `${prefix}: ${detail}` : prefix;
  }

  _buildMessages(systemPrompt, history, userText) {
    const messages = [];
    if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
    const hist = Array.isArray(history) ? history.slice(-20) : [];
    for (const m of hist) {
      if (!m) continue;
      if (m.type === "user") {
        if (m.text) messages.push({ role: "user", content: String(m.text) });
      } else if (m.type === "model") {
        const text = Array.isArray(m.response) ? m.response.filter(Boolean).join("\n") : (m.response || "");
        if (text) messages.push({ role: "assistant", content: String(text) });
      } else if (m.role === "user" || m.role === "assistant") {
        // already in OpenAI format
        if (m.content) messages.push({ role: m.role, content: m.content });
      }
    }
    messages.push({ role: "user", content: String(userText || "") });
    return messages;
  }

  _toolDefs(functions) {
    return Object.entries(functions || {}).map(([name, def]) => ({
      type: "function",
      function: {
        name,
        description: def.description || "",
        parameters: def.params || { type: "object", properties: {} },
      },
    }));
  }

  async _streamCompletion({ messages, toolDefs, signal, onTextDelta }) {
    const url = this._url("/chat/completions");
    const headers = {
      "Content-Type": "application/json",
      ...this._authHeaders(),
    };

    const body = {
      model: (this.settings.cloudModel || "").trim(),
      messages,
      temperature: Number(this.settings.temperature ?? 0.7),
      max_tokens: Number(this.settings.maxTokens ?? 1024),
      stream: true,
    };
    if (toolDefs.length) {
      body.tools = toolDefs;
      body.tool_choice = "auto";
    }

    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      const t = await res.text().catch(() => "");
      throw new Error(this._friendlyHttpError(res.status, t));
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    // Fallback: non-streaming JSON response
    if (contentType.includes("application/json")) {
      const json = await res.json();
      const msg = json?.choices?.[0]?.message || {};
      const text = typeof msg.content === "string" ? msg.content : "";
      if (text) onTextDelta(text);
      const toolCalls = Array.isArray(msg.tool_calls)
        ? msg.tool_calls.map((tc, i) => ({
            id: tc.id || `call_${i}`,
            name: tc.function?.name || tc.name || "",
            argsJson: typeof tc.function?.arguments === "string"
              ? tc.function.arguments
              : JSON.stringify(tc.function?.arguments || tc.arguments || {}),
          }))
        : [];
      return { text, toolCalls };
    }

    let text = "";
    const toolCalls = [];
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });

      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        let line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        line = line.replace(/\r$/, "");
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") continue;

        let json;
        try {
          json = JSON.parse(data);
        } catch {
          continue;
        }

        const choice = json.choices?.[0];
        const delta = choice?.delta;
        if (!delta) {
          // some providers stream full message in choices[0].message
          const msg = choice?.message;
          if (msg?.content && typeof msg.content === "string") {
            text += msg.content;
            onTextDelta(msg.content);
          }
          continue;
        }

        if (typeof delta.content === "string" && delta.content) {
          text += delta.content;
          onTextDelta(delta.content);
        }

        // Some reasoning models stream reasoning separately; show as plain text marker-free.
        // (We keep it simple to avoid UI changes.)

        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const i = Number.isInteger(tc.index) ? tc.index : toolCalls.length;
            if (!toolCalls[i]) {
              toolCalls[i] = { id: tc.id || `call_${i}_${Date.now()}`, name: "", argsJson: "" };
            }
            if (tc.id) toolCalls[i].id = tc.id;
            const fn = tc.function || {};
            if (fn.name) toolCalls[i].name += fn.name;
            if (typeof fn.arguments === "string") toolCalls[i].argsJson += fn.arguments;
            else if (fn.arguments && typeof fn.arguments === "object") toolCalls[i].argsJson += JSON.stringify(fn.arguments);
          }
        }
      }
    }

    return { text, toolCalls: toolCalls.filter((t) => t && t.name) };
  }

  async chat({ conversationId, history, userText, systemPrompt, workspace, emit }) {
    await this.ensureLoaded();

    const col = createBlockCollector(emit);
    const tools = createToolset({ workspace, emit: col.emit });
    const toolDefs = this._toolDefs(tools.functions);
    const messages = this._buildMessages(systemPrompt, history, userText);

    const controller = new AbortController();
    this.controllers.set(conversationId, controller);
    const started = Date.now();

    try {
      let steps = 0;
      while (true) {
        steps += 1;
        if (steps > 20) {
          throw new Error("Слишком много шагов инструментов (возможный цикл).");
        }

        const { text, toolCalls } = await this._streamCompletion({
          messages,
          toolDefs,
          signal: controller.signal,
          onTextDelta: (chunk) => {
            if (controller.signal.aborted) throw new Error("__PICKLE_ABORT__");
            col.delta(chunk);
          },
        });

        const assistantMsg = { role: "assistant", content: text || "" };
        if (toolCalls.length) {
          assistantMsg.tool_calls = toolCalls.map((tc) => ({
            id: tc.id,
            type: "function",
            function: {
              name: tc.name,
              arguments: tc.argsJson || "{}",
            },
          }));
          // OpenAI expects content to be null or string; keep string.
          if (!assistantMsg.content) assistantMsg.content = null;
        }
        messages.push(assistantMsg);

        if (!toolCalls.length) {
          col.end();
          if (!col.blocks.some((b) => b.kind === "text") && text) {
            col.start("text");
            col.delta(text);
            col.end();
          }
          return {
            blocks: col.blocks,
            answer: col.answer || text || "",
            aborted: false,
            durationMs: Date.now() - started,
          };
        }

        // Выполняем инструменты, результаты добавляем в сообщения.
        for (const tc of toolCalls) {
          const fn = tools.functions[tc.name];
          let resultText = "";
          let args = {};
          if (tc.argsJson) {
            try {
              args = JSON.parse(tc.argsJson);
            } catch {
              args = { _raw: tc.argsJson };
            }
          }
          if (!fn) {
            const id = `missing_${Date.now()}`;
            col.emit({ type: "tool-start", id, name: tc.name, args });
            resultText = `Ошибка: неизвестный инструмент ${tc.name}`;
            col.emit({ type: "tool-end", id, ok: false, output: resultText, durationMs: 0 });
          } else {
            try {
              resultText = await fn.handler(args);
            } catch (e) {
              resultText = "Ошибка инструмента: " + (e?.message || String(e));
            }
          }

          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: typeof resultText === "string" ? resultText : JSON.stringify(resultText),
          });
        }
        // цикл продолжится — модель увидит результаты инструментов
      }
    } catch (e) {
      col.end();
      if (controller.signal.aborted || e?.message === "__PICKLE_ABORT__" || e?.name === "AbortError") {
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
}
