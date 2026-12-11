import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export const MODELS_DIR = path.join(os.homedir(), ".pq-agent", "models");

export const MODEL_CATALOG = {
  standard: {
    label: "Qwen2.5-3B-Instruct — умнее, ≈2 ГБ",
    file: "qwen2.5-3b-instruct-q4_k_m.gguf",
    url: "https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf",
    size: 2007 * 1024 * 1024,
  },
  small: {
    label: "Qwen2.5-1.5B-Instruct — быстрее, ≈1 ГБ",
    file: "qwen2.5-1.5b-instruct-q4_k_m.gguf",
    url: "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf",
    size: 1066 * 1024 * 1024,
  },
};

export function listModels() {
  if (!fs.existsSync(MODELS_DIR)) return [];
  try {
    return fs
      .readdirSync(MODELS_DIR)
      .filter((f) => f.toLowerCase().endsWith(".gguf"))
      .map((f) => {
        const p = path.join(MODELS_DIR, f);
        let size = 0;
        try {
          size = fs.statSync(p).size;
        } catch {
          /* ignore */
        }
        return { name: f, path: p, size };
      });
  } catch {
    return [];
  }
}

export function pickModelPath(preferred = "standard") {
  const models = listModels();
  if (!models.length) return "";
  const want = MODEL_CATALOG[preferred]?.file;
  return (models.find((m) => m.name === want) || models[0]).path;
}

export async function downloadModel({ variant = "standard", onProgress = () => {}, signal } = {}) {
  const item = MODEL_CATALOG[variant] || MODEL_CATALOG.standard;
  await fsp.mkdir(MODELS_DIR, { recursive: true });
  const dest = path.join(MODELS_DIR, item.file);

  if (fs.existsSync(dest) && fs.statSync(dest).size > item.size * 0.5) {
    onProgress({ phase: "done", path: dest, percent: 100, received: fs.statSync(dest).size, total: item.size });
    return dest;
  }

  const part = dest + ".part";
  try {
    if (fs.existsSync(part)) fs.unlinkSync(part);
  } catch {
    /* ignore */
  }

  onProgress({ phase: "start", path: dest, percent: 0, received: 0, total: item.size, label: item.label });

  const res = await fetch(item.url, {
    signal,
    redirect: "follow",
    headers: { "User-Agent": "PQAgent/1.0 (+local)" },
  });
  if (!res.ok || !res.body) {
    throw new Error(`Не удалось скачать модель: HTTP ${res.status}`);
  }

  const total = Number(res.headers.get("content-length")) || item.size;
  let received = 0;
  let lastEmit = 0;

  const source = Readable.fromWeb(res.body);
  source.on("data", (chunk) => {
    received += chunk.length;
    const now = Date.now();
    if (now - lastEmit > 250) {
      lastEmit = now;
      onProgress({
        phase: "progress",
        path: dest,
        received,
        total,
        percent: total ? Math.min(99.9, (received / total) * 100) : 0,
        label: item.label,
      });
    }
  });

  const out = fs.createWriteStream(part);
  try {
    await pipeline(source, out);
  } catch (e) {
    try {
      fs.unlinkSync(part);
    } catch {
      /* ignore */
    }
    throw e;
  }

  await fsp.rename(part, dest);
  onProgress({ phase: "done", path: dest, received, total, percent: 100, label: item.label });
  return dest;
}
