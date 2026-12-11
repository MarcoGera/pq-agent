import { downloadModel, MODELS_DIR, MODEL_CATALOG } from "../electron/agent/model-manager.js";

const variant = process.argv.includes("--small") ? "small" : "standard";
const item = MODEL_CATALOG[variant];

console.log(`[PQ] Agent: скачиваю ${item.label}`);
console.log(`Папка: ${MODELS_DIR}`);
console.log("");

let lastPercent = -1;

try {
  const dest = await downloadModel({
    variant,
    onProgress: (p) => {
      if (p.phase === "progress" || p.phase === "start") {
        const percent = Math.floor(p.percent || 0);
        if (percent !== lastPercent) {
          lastPercent = percent;
          const mb = (n) => (n / 1024 / 1024).toFixed(1);
          process.stdout.write(`\r${percent}%  ${mb(p.received)} / ${mb(p.total)} МБ   `);
        }
      } else if (p.phase === "done") {
        process.stdout.write("\n");
      }
    },
  });
  console.log("");
  console.log("Готово!");
  console.log("Модель сохранена:", dest);
  console.log("Запустите приложение: run.cmd");
} catch (err) {
  console.error("\nОшибка загрузки:", err?.message || err);
  process.exitCode = 1;
}
