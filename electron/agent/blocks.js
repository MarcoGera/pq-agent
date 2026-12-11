import { randomUUID } from "node:crypto";

/**
 * Собирает потоковые события агента в упорядоченный список блоков
 * (text / thought / tool) и пересылает их в рендерер.
 */
export function createBlockCollector(rawEmit) {
  const blocks = [];
  let current = null;

  function forward(ev) {
    try {
      rawEmit(ev);
    } catch {
      /* ignore */
    }
  }

  function emit(ev) {
    if (ev.type === "tool-start") {
      if (current) {
        current.kind = "thought";
        forward({ type: "block-kind", id: current.id, kind: "thought" });
        forward({ type: "block-end", id: current.id, kind: "thought" });
        current = null;
      }
      blocks.push({
        kind: "tool",
        id: ev.id,
        name: ev.name,
        args: ev.args || {},
        output: "",
        ok: null,
        durationMs: 0,
      });
    } else if (ev.type === "tool-end") {
      const b = blocks.find((x) => x.kind === "tool" && x.id === ev.id);
      if (b) {
        b.output = ev.output || "";
        b.ok = !!ev.ok;
        b.durationMs = ev.durationMs || 0;
      }
    }
    forward(ev);
  }

  function start(kind = "text") {
    if (current) return current;
    current = { kind, id: randomUUID(), text: "" };
    blocks.push(current);
    forward({ type: "block-start", id: current.id, kind });
    return current;
  }

  function delta(text) {
    if (!text) return;
    const b = start("text");
    b.text += text;
    forward({ type: "block-delta", id: b.id, text });
  }

  function end(kind) {
    if (!current) return;
    if (kind) current.kind = kind;
    forward({ type: "block-end", id: current.id, kind: current.kind });
    current = null;
  }

  return {
    blocks,
    emit,
    start,
    end,
    delta,
    thoughtStart() {
      return start("thought");
    },
    thoughtEnd() {
      end("thought");
    },
    get answer() {
      return blocks
        .filter((b) => b.kind === "text")
        .map((b) => b.text)
        .join("\n\n")
        .trim();
    },
  };
}
