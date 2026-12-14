import { renderMarkdown, escapeHtml } from "./markdown.js";

const el = (id) => document.getElementById(id);

const dom = {
  app: el("app"),
  sidebar: el("sidebar"),
  backdrop: el("backdrop"),
  convList: el("convList"),
  newChat: el("newChat"),
  importChatsBtn: el("importChatsBtn"),
  exportAllChatsBtn: el("exportAllChatsBtn"),
  wsChip: el("wsChip"),
  wsLabel: el("wsLabel"),
  modelChip: el("modelChip"),
  modelDot: el("modelDot"),
  modelLabel: el("modelLabel"),
  menuBtn: el("menuBtn"),
  chatTitle: el("chatTitle"),
  chatSub: el("chatSub"),
  workingIndicator: el("workingIndicator"),
  workingText: el("workingText"),
  wsPill: el("wsPill"),
  modelPill: el("modelPill"),
  modelPillDot: el("modelPillDot"),
  modelPillText: el("modelPillText"),
  settingsBtn: el("settingsBtn"),
  chat: el("chat"),
  empty: el("empty"),
  messages: el("messages"),
  setupCard: el("setupCard"),
  setupDownload: el("setupDownload"),
  setupSmall: el("setupSmall"),
  setupPick: el("setupPick"),
  setupProgress: el("setupProgress"),
  input: el("input"),
  sendBtn: el("sendBtn"),
  stopBtn: el("stopBtn"),
  attachBtn: el("attachBtn"),
  thinkToggle: el("thinkToggle"),
  composerModel: el("composerModel"),
  settingsModal: el("settingsModal"),
  providerSeg: el("providerSeg"),
  providerHint: el("providerHint"),
  cloudSection: el("cloudSection"),
  localSection: el("localSection"),
  setCloudBase: el("setCloudBase"),
  setCloudKey: el("setCloudKey"),
  setCloudModel: el("setCloudModel"),
  cloudTest: el("cloudTest"),
  setModelDot: el("setModelDot"),
  setModelName: el("setModelName"),
  setModelPath: el("setModelPath"),
  downloadStandard: el("downloadStandard"),
  downloadSmall: el("downloadSmall"),
  pickModel: el("pickModel"),
  dlProgress: el("dlProgress"),
  dlBar: el("dlBar"),
  dlText: el("dlText"),
  setWorkspace: el("setWorkspace"),
  pickWorkspace: el("pickWorkspace"),
  setTemp: el("setTemp"),
  tempVal: el("tempVal"),
  setMaxTokens: el("setMaxTokens"),
  maxTokVal: el("maxTokVal"),
  setContext: el("setContext"),
  ctxVal: el("ctxVal"),
  setThoughts: el("setThoughts"),
  setExtra: el("setExtra"),
  saveSettings: el("saveSettings"),
  aboutText: el("aboutText"),
  toasts: el("toasts"),
};

const state = {
  settings: null,
  model: null,
  conversations: [],
  activeId: null,
  activeConv: null,
  streaming: false,
  live: null,
  liveConvId: null,
  thoughts: true,
  download: { active: false, percent: 0, text: "" },
  appVersion: "",
  versions: {},
};

let draftProvider = "local";

const TOOL_ICONS = {
  list_dir: "▤",
  read_file: "◧",
  write_file: "✎",
  replace_in_file: "⇄",
  delete_path: "⊗",
  run_command: "›_",
  search_files: "⌕",
  get_time: "◷",
};

const TOOL_LABELS = {
  list_dir: "просмотр папки",
  read_file: "чтение файла",
  write_file: "запись файла",
  replace_in_file: "правку файла",
  delete_path: "удаление",
  run_command: "команду",
  search_files: "поиск",
  get_time: "время",
};

/* ------------------------------ helpers ------------------------------ */

function formatTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "вчера";
  return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
}

function shortPath(p) {
  if (!p) return "папка не выбрана";
  const parts = p.replace(/[\\/]+$/, "").split(/[\\/]/);
  if (parts.length <= 2) return p;
  return "…\\" + parts.slice(-2).join("\\");
}

function bytes(n) {
  if (!n) return "0 Б";
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + " КБ";
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(0) + " МБ";
  return (n / 1024 / 1024 / 1024).toFixed(2) + " ГБ";
}

function dotClass(status) {
  return ["ready", "idle", "loading", "error", "missing"].includes(status) ? status : "missing";
}

function modelLabel(model) {
  const m = model || {};
  const isCloud = m.provider === "cloud";
  switch (m.status) {
    case "ready":
      return m.modelName
        ? isCloud
          ? m.modelName
          : m.modelName.replace(/\.gguf$/i, "")
        : isCloud
          ? "Облачная модель"
          : "Модель загружена";
    case "loading":
      return isCloud ? "Подключение к API…" : "Загрузка модели…";
    case "idle":
      return "Модель готова к запуску";
    case "error":
      return "Ошибка модели";
    default:
      return isCloud ? "Облачная модель не настроена" : "Модель не установлена";
  }
}

function toast(message, kind = "info") {
  if (!message) return;
  const node = document.createElement("div");
  node.className = "toast" + (kind !== "info" ? " " + kind : "");
  node.textContent = message;
  dom.toasts.appendChild(node);
  setTimeout(() => {
    node.style.opacity = "0";
    node.style.transition = "opacity .25s";
    setTimeout(() => node.remove(), 260);
  }, 5200);
}

function scrollToBottom(force = false) {
  if (force || dom.chat.scrollHeight - dom.chat.scrollTop - dom.chat.clientHeight < 160) {
    dom.chat.scrollTop = dom.chat.scrollHeight;
  }
}

function autoGrow() {
  dom.input.style.height = "auto";
  dom.input.style.height = Math.min(dom.input.scrollHeight, 220) + "px";
}

/* ------------------------------ model / header ------------------------------ */

function applyModel() {
  const model = state.model || {};
  const isCloud = model.provider === "cloud";
  const label = modelLabel(model);
  const cls = "dot " + dotClass(model.status);

  dom.modelDot.className = cls;
  dom.modelLabel.textContent = label;
  dom.modelPillDot.className = cls;
  dom.modelPillText.textContent =
    model.status === "ready" && model.modelName
      ? isCloud
        ? model.modelName
        : model.modelName.replace(/\.gguf$/i, "")
      : label;
  dom.composerModel.textContent =
    model.status === "ready"
      ? isCloud
        ? "облачная модель"
        : "локальная модель"
      : "демо-режим";

  dom.setModelDot.className = cls;
  dom.setModelName.textContent = model.modelName || "Не выбрана";
  dom.setModelPath.textContent = model.modelPath || "—";

  const showSetup =
    !isCloud && (model.status === "missing" || model.status === "error") && !state.streaming;
  dom.setupCard.hidden = !showSetup || (state.activeConv?.messages?.length || 0) > 0;

  if (model.status === "ready" && state.download.percent > 0) {
    state.download = { active: false, percent: 0, text: "" };
    setProgress(dom.dlProgress, 0, "", false);
    setProgress(dom.setupProgress, 0, "", false);
    setDownloadControls();
  }
}

function updateProviderUI() {
  const provider = draftProvider === "cloud" ? "cloud" : "local";
  if (dom.providerSeg) {
    for (const btn of dom.providerSeg.querySelectorAll("[data-provider]")) {
      btn.classList.toggle("active", btn.dataset.provider === provider);
    }
  }
  if (dom.cloudSection) dom.cloudSection.hidden = provider !== "cloud";
  if (dom.localSection) dom.localSection.hidden = provider !== "local";
  if (dom.providerHint) {
    dom.providerHint.textContent =
      provider === "cloud"
        ? "Запросы уходят на облачный API. Нужен интернет и API-ключ (если требуется)."
        : "Модель работает офлайн на этом компьютере, данные не покидают его.";
  }
}

function refreshWorkspaceUI() {
  const ws = state.settings?.workspace || "";
  dom.wsLabel.textContent = shortPath(ws);
  dom.wsLabel.title = ws;
  dom.wsPill.innerHTML = '<span class="fi-ico">▣</span><span></span>';
  dom.wsPill.querySelector("span:last-child").textContent = shortPath(ws);
  dom.wsPill.title = ws;
}

function updateHeader() {
  const conv = state.activeConv;
  if (conv) {
    dom.chatTitle.textContent = conv.title || "Новый чат";
    const count = conv.messages?.length || 0;
    dom.chatSub.textContent =
      shortPath(conv.workspace || state.settings?.workspace) + (count ? ` · ${count} сообщ.` : "");
  } else {
    dom.chatTitle.textContent = "Новый чат";
    dom.chatSub.textContent = shortPath(state.settings?.workspace);
  }
}

/* ------------------------------ sidebar ------------------------------ */

function sortConversations() {
  state.conversations.sort((a, b) => {
    const ap = a.pinned ? 1 : 0;
    const bp = b.pinned ? 1 : 0;
    if (ap !== bp) return bp - ap;
    const at = a.pinned ? a.pinnedAt || a.updatedAt || 0 : a.updatedAt || 0;
    const bt = b.pinned ? b.pinnedAt || b.updatedAt || 0 : b.updatedAt || 0;
    return bt - at;
  });
}

function renderSidebar() {
  dom.convList.innerHTML = "";
  if (!state.conversations.length) {
    dom.convList.innerHTML =
      '<div class="empty-list">Пока нет чатов.<br>Начните новый разговор.</div>';
    return;
  }
  for (const conv of state.conversations) {
    const item = document.createElement("div");
    item.className =
      "conv-item" +
      (conv.id === state.activeId ? " active" : "") +
      (conv.pinned ? " pinned" : "");
    item.dataset.id = conv.id;
    item.innerHTML =
      '<button class="conv-open" type="button">' +
      '<span class="conv-title"></span>' +
      '<span class="conv-time"></span>' +
      "</button>" +
      '<div class="conv-actions">' +
      '<button class="conv-pin" type="button"></button>' +
      '<button class="conv-more" type="button" title="Действия с чатом">⋮</button>' +
      "</div>";
    const titleEl = item.querySelector(".conv-title");
    titleEl.textContent = (conv.pinned ? "📌 " : "") + (conv.title || "Новый чат");
    titleEl.title = conv.title || "Новый чат";
    item.querySelector(".conv-time").textContent = formatTime(conv.updatedAt);
    const pinBtn = item.querySelector(".conv-pin");
    pinBtn.textContent = conv.pinned ? "★" : "☆";
    pinBtn.title = conv.pinned ? "Открепить чат" : "Закрепить чат";
    dom.convList.appendChild(item);
  }
}

function upsertConversation(summary) {
  if (!summary) return;
  const idx = state.conversations.findIndex((c) => c.id === summary.id);
  if (idx === -1) state.conversations.unshift(summary);
  else state.conversations[idx] = { ...state.conversations[idx], ...summary };
  sortConversations();
  renderSidebar();
}

/* ------------------------------ chat actions ------------------------------ */

async function renameChatPrompt(id) {
  const conv =
    state.conversations.find((c) => c.id === id) ||
    (state.activeConv?.id === id ? state.activeConv : null);
  if (!conv) return;
  const next = prompt("Название чата", conv.title || "");
  if (next == null) return;
  const summary = await window.pqAgent.renameConversation(id, next);
  if (summary) {
    if (state.activeConv?.id === id) state.activeConv.title = summary.title;
    upsertConversation(summary);
    updateHeader();
  }
}

async function togglePinChat(id, value) {
  const conv = state.conversations.find((c) => c.id === id);
  if (!conv) return;
  const next = typeof value === "boolean" ? value : !conv.pinned;
  const summary = await window.pqAgent.pinConversation(id, next);
  if (summary) upsertConversation(summary);
}

async function exportChat(id) {
  try {
    const res = await window.pqAgent.exportConversation(id || null);
    if (!res || res.canceled) return;
    if (res.ok) toast("Чат сохранён в файл");
    else if (res.error) toast(res.error, "error");
  } catch (e) {
    toast("Не удалось экспортировать: " + (e?.message || e), "error");
  }
}

async function importChats() {
  try {
    const res = await window.pqAgent.importConversations();
    if (!res || res.canceled) return;
    if (res.ok) {
      for (const summary of res.conversations || []) {
        const idx = state.conversations.findIndex((c) => c.id === summary.id);
        if (idx === -1) state.conversations.push(summary);
        else state.conversations[idx] = summary;
      }
      sortConversations();
      renderSidebar();
      toast(`Импортировано чатов: ${res.imported}`);
    } else if (res.error) {
      toast(res.error, "error");
    }
  } catch (e) {
    toast("Не удалось импортировать: " + (e?.message || e), "error");
  }
}

let chatMenuEl = null;

function closeChatMenu() {
  if (chatMenuEl) {
    chatMenuEl.remove();
    chatMenuEl = null;
  }
}

function openChatMenu(ev, id) {
  ev.preventDefault();
  ev.stopPropagation();
  closeChatMenu();
  const conv = state.conversations.find((c) => c.id === id);
  if (!conv) return;

  const menu = document.createElement("div");
  menu.className = "chat-menu";
  const actions = [
    ["Переименовать", () => renameChatPrompt(id)],
    [conv.pinned ? "Открепить" : "Закрепить", () => togglePinChat(id)],
    ["Экспорт чата", () => exportChat(id)],
    ["Удалить", () => deleteConversation(id), "danger"],
  ];
  for (const [label, action, kind] of actions) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chat-menu-item" + (kind ? " " + kind : "");
    btn.textContent = label;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeChatMenu();
      action();
    });
    menu.appendChild(btn);
  }
  document.body.appendChild(menu);
  chatMenuEl = menu;

  const rect = menu.getBoundingClientRect();
  const x = Math.min(ev.clientX, window.innerWidth - rect.width - 8);
  const y = Math.min(ev.clientY, window.innerHeight - rect.height - 8);
  menu.style.left = Math.max(8, x) + "px";
  menu.style.top = Math.max(8, y) + "px";

  setTimeout(() => {
    document.addEventListener("mousedown", closeChatMenu, { once: true });
    document.addEventListener("scroll", closeChatMenu, { once: true, capture: true });
  }, 0);
}


/* ------------------------------ messages ------------------------------ */

function renderMessages(conv) {
  dom.messages.innerHTML = "";
  const messages = conv?.messages || [];
  for (const msg of messages) dom.messages.appendChild(renderMessage(msg));
  dom.empty.hidden = messages.length > 0 || state.streaming;
  scrollToBottom(true);
}

function renderMessage(msg) {
  if (msg.role === "user") {
    const node = document.createElement("div");
    node.className = "msg user";
    node.textContent = msg.text || "";
    return node;
  }
  return renderAssistant(msg);
}

function renderAssistant(msg) {
  const wrap = document.createElement("div");
  wrap.className = "msg assistant";
  wrap.innerHTML = '<div class="avatar">P</div><div class="msg-body"></div>';
  const body = wrap.querySelector(".msg-body");
  const blocks = msg.blocks?.length
    ? msg.blocks
    : msg.text
      ? [{ kind: "text", id: "legacy", text: msg.text }]
      : [];
  for (const block of blocks) body.appendChild(renderBlock(block));
  return wrap;
}

function renderBlock(block) {
  if (block.kind === "thought") {
    const details = document.createElement("details");
    details.className = "thought";
    details.open = !!state.thoughts;
    details.innerHTML = "<summary>Размышления</summary><div class='thought-body'><div class='prose'></div></div>";
    details.querySelector(".prose").innerHTML = renderMarkdown(block.text || "");
    return details;
  }
  if (block.kind === "tool") {
    const card = createToolCard(block);
    applyToolStatus(card, { ok: block.ok, durationMs: block.durationMs, output: block.output });
    return card;
  }
  const div = document.createElement("div");
  div.className = "block text prose";
  div.innerHTML = renderMarkdown(block.text || "");
  return div;
}

function formatArgs(args) {
  if (!args || typeof args !== "object") return "";
  const parts = Object.entries(args).map(([k, v]) => {
    let val = typeof v === "string" ? v : JSON.stringify(v);
    if (val == null) val = String(v);
    if (val.length > 70) val = val.slice(0, 67) + "…";
    return `${k}: ${val}`;
  });
  return parts.join("  ");
}

function createToolCard(block) {
  const card = document.createElement("div");
  card.className = "tool";
  card.dataset.toolId = block.id || "";
  const icon = TOOL_ICONS[block.name] || "⚙";
  card.innerHTML =
    '<div class="tool-head">' +
    '<span class="tool-ico"></span>' +
    '<span class="tool-name"></span>' +
    '<span class="tool-args"></span>' +
    '<span class="tool-meta"><span class="tool-dur"></span><span class="tool-status"></span></span>' +
    "</div>" +
    '<details class="tool-body"><summary>Результат</summary><pre></pre></details>';
  card.querySelector(".tool-ico").textContent = icon;
  card.querySelector(".tool-name").textContent = block.name || "tool";
  const args = formatArgs(block.args);
  card.querySelector(".tool-args").textContent = args;
  card.querySelector(".tool-args").title = args;
  return card;
}

function applyToolStatus(card, { ok, durationMs, output }) {
  if (!card) return;
  const status = card.querySelector(".tool-status");
  const dur = card.querySelector(".tool-dur");
  if (ok === null || ok === undefined) {
    status.className = "tool-status";
    status.innerHTML = '<span class="spinner"></span>';
  } else {
    status.className = "tool-status " + (ok ? "ok" : "fail");
    status.textContent = ok ? "✓" : "✕";
  }
  if (durationMs) dur.textContent = durationMs < 1000 ? `${durationMs} мс` : `${(durationMs / 1000).toFixed(1)} с`;
  if (output !== undefined) {
    const pre = card.querySelector("pre");
    if (pre) pre.textContent = output || "(пусто)";
  }
}

/* ------------------------------ live streaming ------------------------------ */

function startLive() {
  for (const old of dom.messages.querySelectorAll(".msg.assistant.live")) old.remove();
  const wrap = document.createElement("div");
  wrap.className = "msg assistant live";
  wrap.innerHTML =
    '<div class="avatar">P</div><div class="msg-body"><div class="typing"><span></span><span></span><span></span></div></div>';
  dom.messages.appendChild(wrap);
  state.live = {
    wrap,
    body: wrap.querySelector(".msg-body"),
    typing: wrap.querySelector(".typing"),
    blocks: new Map(),
    tools: new Map(),
  };
  dom.empty.hidden = true;
  scrollToBottom(true);
}

function ensureLive() {
  if (!state.live) startLive();
  return state.live;
}

function removeTyping(live) {
  if (live.typing) {
    live.typing.remove();
    live.typing = null;
  }
}

function liveBlockStart(ev) {
  const live = ensureLive();
  removeTyping(live);
  const div = document.createElement("div");
  div.className = "block text streaming" + (ev.kind === "thought" ? " stream-thought" : "");
  div.dataset.blockId = ev.id;
  live.body.appendChild(div);
  live.blocks.set(ev.id, { el: div, raw: "", scheduled: false });
  setWorking(true, ev.kind === "thought" ? "Анализирует…" : "Отвечает…");
  scrollToBottom();
}

function liveDelta(ev) {
  const live = state.live;
  if (!live) return;
  const entry = live.blocks.get(ev.id);
  if (!entry) return;
  entry.raw += ev.text;
  if (!entry.scheduled) {
    entry.scheduled = true;
    requestAnimationFrame(() => {
      entry.scheduled = false;
      entry.el.textContent = entry.raw;
      scrollToBottom();
    });
  }
}

function liveBlockEnd(ev) {
  const live = state.live;
  if (!live) return;
  const entry = live.blocks.get(ev.id);
  if (!entry) return;
  entry.el.classList.remove("streaming");
  entry.el.classList.add("prose");
  entry.el.innerHTML = renderMarkdown(entry.raw);
  live.blocks.delete(ev.id);
  scrollToBottom();
}

function liveToolStart(ev) {
  const live = ensureLive();
  removeTyping(live);
  const card = createToolCard({ id: ev.id, name: ev.name, args: ev.args, ok: null });
  live.body.appendChild(card);
  live.tools.set(ev.id, card);
  const label = TOOL_LABELS[ev.name] || ev.name || "задачу";
  setWorking(true, `Выполняет: ${label}…`);
  scrollToBottom();
}

function liveToolEnd(ev) {
  const live = state.live;
  if (!live) return;
  const card = live.tools.get(ev.id);
  if (card) applyToolStatus(card, ev);
  if (state.streaming) setWorking(true, "Думает…");
}

function liveError(message) {
  const live = ensureLive();
  removeTyping(live);
  const div = document.createElement("div");
  div.className = "block error";
  div.textContent = "Ошибка: " + message;
  live.body.appendChild(div);
  scrollToBottom();
}

/* ------------------------------ conversations ------------------------------ */

async function refreshFromState() {
  const s = await window.pqAgent.getState();
  state.settings = s.settings;
  state.model = s.model;
  state.conversations = s.conversations || [];
  state.appVersion = s.appVersion;
  state.versions = s.versions || {};
  draftProvider = s.settings.provider === "cloud" ? "cloud" : "local";
  applyModel();
  refreshWorkspaceUI();
  renderSidebar();
}

async function ensureConversation() {
  const conv = await window.pqAgent.createConversation({ workspace: state.settings.workspace });
  state.activeId = conv.id;
  state.activeConv = conv;
  state.conversations.unshift({
    id: conv.id,
    title: conv.title,
    updatedAt: conv.updatedAt,
    createdAt: conv.createdAt,
    messageCount: 0,
    workspace: conv.workspace,
  });
  renderSidebar();
  updateHeader();
  return conv;
}

async function openConversation(id) {
  const conv = await window.pqAgent.getConversation(id);
  if (!conv) return;
  state.live = null;
  state.activeId = id;
  state.activeConv = conv;
  renderMessages(conv);
  renderSidebar();
  updateHeader();
  applyModel();
  closeSidebar();
}

async function newChat() {
  const conv = await window.pqAgent.createConversation({ workspace: state.settings.workspace });
  state.live = null;
  state.activeId = conv.id;
  state.activeConv = conv;
  upsertConversation({
    id: conv.id,
    title: conv.title,
    updatedAt: conv.updatedAt,
    createdAt: conv.createdAt,
    messageCount: 0,
    workspace: conv.workspace,
  });
  dom.messages.innerHTML = "";
  dom.empty.hidden = false;
  updateHeader();
  applyModel();
  closeSidebar();
  dom.input.focus();
}

async function deleteConversation(id) {
  if (!confirm("Удалить этот чат?")) return;
  await window.pqAgent.deleteConversation(id);
  state.conversations = state.conversations.filter((c) => c.id !== id);
  if (state.activeId === id) {
    if (state.conversations.length) await openConversation(state.conversations[0].id);
    else {
      state.activeId = null;
      state.activeConv = null;
      dom.messages.innerHTML = "";
      dom.empty.hidden = false;
      renderSidebar();
      updateHeader();
      applyModel();
    }
  } else {
    renderSidebar();
  }
}

/* ------------------------------ sending ------------------------------ */

function setWorking(working, text) {
  document.body.classList.toggle("agent-working", !!working);
  if (dom.workingIndicator) dom.workingIndicator.hidden = !working;
  if (dom.workingText && text) dom.workingText.textContent = text;
}

function setStreaming(value) {
  state.streaming = value;
  dom.sendBtn.hidden = value;
  dom.stopBtn.hidden = !value;
  dom.sendBtn.disabled = value;
  setWorking(value, value ? "Думает…" : "");
  applyModel();
}

async function sendMessage() {
  const text = dom.input.value.trim();
  if (!text || state.streaming) return;

  if (!state.activeConv) await ensureConversation();
  const conv = state.activeConv;

  conv.messages = conv.messages || [];
  conv.messages.push({ id: "local-" + Date.now(), role: "user", text, createdAt: Date.now() });
  const userNode = document.createElement("div");
  userNode.className = "msg user";
  userNode.textContent = text;
  dom.messages.appendChild(userNode);

  dom.input.value = "";
  autoGrow();
  dom.empty.hidden = true;
  setStreaming(true);
  scrollToBottom(true);

  const result = await window.pqAgent.sendChat(conv.id, text);
  if (result && result.ok === false) {
    toast(result.error || "Не удалось отправить сообщение", "error");
    setStreaming(false);
  }
}

async function stopGeneration() {
  if (!state.activeId) return;
  await window.pqAgent.stopChat(state.activeId);
}

/* ------------------------------ settings ------------------------------ */

function fillSettings() {
  const s = state.settings || {};
  const m = state.model || {};
  draftProvider = s.provider === "cloud" ? "cloud" : "local";
  dom.setModelDot.className = "dot " + dotClass(m.status);
  dom.setModelName.textContent = m.modelName || "Не выбрана";
  dom.setModelPath.textContent = m.modelPath || "—";
  dom.setWorkspace.value = s.workspace || "";
  dom.setTemp.value = s.temperature ?? 0.7;
  dom.setMaxTokens.value = s.maxTokens ?? 1024;
  dom.setContext.value = s.contextSize ?? 8192;
  dom.setThoughts.checked = s.showThoughts !== false;
  dom.setExtra.value = s.extraSystemPrompt || "";
  dom.setCloudBase.value = s.cloudBaseUrl || "https://api.openai.com/v1";
  dom.setCloudKey.value = s.cloudApiKey || "";
  dom.setCloudModel.value = s.cloudModel || "";
  updateProviderUI();
  dom.tempVal.textContent = Number(dom.setTemp.value).toFixed(2);
  dom.maxTokVal.textContent = String(dom.setMaxTokens.value);
  dom.ctxVal.textContent = String(dom.setContext.value);
  dom.aboutText.textContent =
    `[PQ] Agent ${state.appVersion || ""} · Electron ${state.versions.electron || "?"} · ` +
    `Node ${state.versions.node || "?"} · локальные (GGUF) и облачные (OpenAI-совместимые) модели.`;
  setProgress(dom.dlProgress, state.download.percent, state.download.text, state.download.active);
}

function openSettings() {
  fillSettings();
  dom.settingsModal.hidden = false;
}

function closeSettings() {
  dom.settingsModal.hidden = true;
}

function setProgress(container, percent, text, visible) {
  if (!container) return;
  container.hidden = !visible;
  const bar = container.querySelector(".progress-bar span");
  const label = container.querySelector(".progress-text");
  if (bar) bar.style.width = Math.max(0, Math.min(100, percent || 0)) + "%";
  if (label) label.textContent = text || "";
}

function setDownloadControls() {
  const busy = state.download.active;
  for (const btn of [dom.downloadStandard, dom.downloadSmall, dom.setupDownload, dom.setupSmall]) {
    if (btn) btn.disabled = busy;
  }
}

async function saveSettings() {
  const patch = {
    workspace: dom.setWorkspace.value.trim() || state.settings.workspace,
    temperature: Number(dom.setTemp.value),
    maxTokens: Number(dom.setMaxTokens.value),
    contextSize: Number(dom.setContext.value),
    showThoughts: dom.setThoughts.checked,
    extraSystemPrompt: dom.setExtra.value,
    provider: draftProvider === "cloud" ? "cloud" : "local",
    cloudBaseUrl: dom.setCloudBase.value.trim() || "https://api.openai.com/v1",
    cloudApiKey: dom.setCloudKey.value.trim(),
    cloudModel: dom.setCloudModel.value.trim(),
  };
  const res = await window.pqAgent.saveSettings(patch);
  state.settings = res.settings;
  state.model = res.model;
  state.thoughts = res.settings.showThoughts !== false;
  draftProvider = res.settings.provider === "cloud" ? "cloud" : "local";
  applyModel();
  updateProviderUI();
  refreshWorkspaceUI();
  updateThoughts();
  updateHeader();
  closeSettings();
  toast(
    draftProvider === "cloud"
      ? "Настройки сохранены. Используется облачная модель."
      : "Настройки сохранены",
  );
}

async function startDownload(variant) {
  state.download = { active: true, percent: 0, text: "Начинаю загрузку…" };
  setDownloadControls();
  setProgress(dom.dlProgress, 0, state.download.text, true);
  setProgress(dom.setupProgress, 0, state.download.text, true);
  const res = await window.pqAgent.downloadModel(variant);
  if (res && res.ok === false) {
    state.download.active = false;
    setDownloadControls();
    toast(res.error || "Не удалось начать загрузку", "error");
  }
}

function updateDownload(ev) {
  if (ev.phase === "start" || ev.phase === "progress") {
    const percent = ev.percent || 0;
    const text = `Скачивание модели: ${bytes(ev.received)} из ${bytes(ev.total)} (${percent.toFixed(1)}%)`;
    state.download = { active: true, percent, text };
    setProgress(dom.dlProgress, percent, text, true);
    setProgress(dom.setupProgress, percent, text, true);
    setDownloadControls();
    return;
  }
  if (ev.phase === "done") {
    state.download = { active: false, percent: 100, text: "Модель скачана. Загружаю в память…" };
    setProgress(dom.dlProgress, 100, state.download.text, true);
    setProgress(dom.setupProgress, 100, state.download.text, true);
    setDownloadControls();
    toast("Модель скачана — загружаю её в память");
    return;
  }
  if (ev.phase === "cancelled") {
    state.download = { active: false, percent: 0, text: "" };
    setProgress(dom.dlProgress, 0, "", false);
    setProgress(dom.setupProgress, 0, "", false);
    setDownloadControls();
    toast("Загрузка отменена", "warn");
    return;
  }
  if (ev.phase === "error") {
    state.download = { active: false, percent: 0, text: "" };
    setProgress(dom.dlProgress, 0, "", false);
    setProgress(dom.setupProgress, 0, "", false);
    setDownloadControls();
    toast("Ошибка загрузки: " + (ev.message || "неизвестно"), "error");
  }
}

async function pickModel() {
  const res = await window.pqAgent.pickModel();
  if (res?.ok) {
    state.model = res.model;
    applyModel();
    toast("Модель выбрана");
  }
}

async function testCloud() {
  if (!dom.cloudTest) return;
  dom.cloudTest.disabled = true;
  const prev = dom.cloudTest.textContent;
  dom.cloudTest.textContent = "Проверяю…";
  try {
    const res = await window.pqAgent.testCloud({
      cloudBaseUrl: dom.setCloudBase.value.trim() || "https://api.openai.com/v1",
      cloudApiKey: dom.setCloudKey.value.trim(),
      cloudModel: dom.setCloudModel.value.trim(),
    });
    if (res?.ok) toast("Подключение к API работает");
    else toast("Не удалось подключиться: " + (res?.error || "неизвестно"), "error");
  } catch (e) {
    toast("Ошибка проверки: " + (e?.message || e), "error");
  } finally {
    dom.cloudTest.disabled = false;
    dom.cloudTest.textContent = prev;
  }
}

async function pickWorkspaceForSettings() {
  const p = await window.pqAgent.pickWorkspace();
  if (p) dom.setWorkspace.value = p;
}

async function changeWorkspace() {
  const p = await window.pqAgent.pickWorkspace();
  if (!p) return;
  const res = await window.pqAgent.saveSettings({ workspace: p });
  state.settings = res.settings;
  state.model = res.model;
  if (state.activeConv) {
    const summary = await window.pqAgent.setConversationWorkspace(state.activeConv.id, p);
    if (summary) {
      state.activeConv.workspace = p;
      upsertConversation(summary);
    }
  }
  refreshWorkspaceUI();
  applyModel();
  updateHeader();
  toast("Рабочая папка: " + p);
}

function updateThoughts() {
  dom.thinkToggle.classList.toggle("on", state.thoughts);
  for (const d of dom.messages.querySelectorAll("details.thought")) d.open = state.thoughts;
}

/* ------------------------------ events ------------------------------ */

async function finishTurn(ev) {
  state.liveConvId = null;
  setStreaming(false);
  state.live = null;
  if (ev.conversationId === state.activeId) {
    const conv = await window.pqAgent.getConversation(ev.conversationId);
    if (conv) {
      state.activeConv = conv;
      renderMessages(conv);
      updateHeader();
    }
  }
  const fresh = await window.pqAgent.getState();
  state.conversations = fresh.conversations || [];
  state.model = fresh.model;
  applyModel();
  renderSidebar();
}

const STREAM_EVENTS = new Set([
  "block-start",
  "block-delta",
  "block-kind",
  "block-end",
  "tool-start",
  "tool-end",
  "turn-error",
]);

async function handleEvent(ev) {
  if (STREAM_EVENTS.has(ev.type) && state.liveConvId && state.liveConvId !== state.activeId) return;
  switch (ev.type) {
    case "turn-start":
      state.liveConvId = ev.conversationId;
      setStreaming(true);
      if (ev.conversationId === state.activeId) startLive();
      else state.live = null;
      break;
    case "block-start":
      liveBlockStart(ev);
      break;
    case "block-delta":
      liveDelta(ev);
      break;
    case "block-kind":
      break;
    case "block-end":
      liveBlockEnd(ev);
      break;
    case "tool-start":
      liveToolStart(ev);
      break;
    case "tool-end":
      liveToolEnd(ev);
      break;
    case "turn-end":
      await finishTurn(ev);
      break;
    case "turn-error":
      setStreaming(false);
      liveError(ev.message || "неизвестная ошибка");
      toast(ev.message || "Ошибка генерации", "error");
      break;
    case "model-status":
      state.model = ev.model;
      applyModel();
      break;
    case "model-download":
      updateDownload(ev);
      break;
    case "settings":
      state.settings = ev.settings;
      draftProvider = ev.settings.provider === "cloud" ? "cloud" : "local";
      refreshWorkspaceUI();
      break;
    case "conv-updated":
      upsertConversation(ev.conversation);
      break;
    case "notice":
      toast(ev.message, ev.level === "warn" ? "warn" : "info");
      break;
    default:
      break;
  }
}

/* ------------------------------ sidebar mobile ------------------------------ */

function closeSidebar() {
  dom.app.classList.remove("sidebar-open");
}

function toggleSidebar() {
  dom.app.classList.toggle("sidebar-open");
}

/* ------------------------------ bind ------------------------------ */

function bind() {
  dom.newChat.addEventListener("click", newChat);
  dom.menuBtn.addEventListener("click", toggleSidebar);
  dom.backdrop.addEventListener("click", closeSidebar);

  dom.convList.addEventListener("click", (ev) => {
    const pin = ev.target.closest(".conv-pin");
    const more = ev.target.closest(".conv-more");
    const open = ev.target.closest(".conv-open");
    const item = ev.target.closest(".conv-item");
    if (!item) return;
    const id = item.dataset.id;
    if (pin) togglePinChat(id);
    else if (more) openChatMenu(ev, id);
    else if (open && id !== state.activeId) openConversation(id);
    else closeSidebar();
  });

  dom.convList.addEventListener("contextmenu", (ev) => {
    const item = ev.target.closest(".conv-item");
    if (!item) return;
    openChatMenu(ev, item.dataset.id);
  });

  dom.convList.addEventListener("dblclick", (ev) => {
    const title = ev.target.closest(".conv-title");
    const item = ev.target.closest(".conv-item");
    if (!title || !item) return;
    ev.preventDefault();
    renameChatPrompt(item.dataset.id);
  });

  dom.importChatsBtn.addEventListener("click", importChats);
  dom.exportAllChatsBtn.addEventListener("click", () => exportChat(null));

  dom.chatTitle.addEventListener("dblclick", async () => {
    if (!state.activeConv) return;
    renameChatPrompt(state.activeConv.id);
  });

  dom.sendBtn.addEventListener("click", sendMessage);
  dom.stopBtn.addEventListener("click", stopGeneration);

  dom.input.addEventListener("input", autoGrow);
  dom.input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey) {
      ev.preventDefault();
      sendMessage();
    }
  });

  dom.attachBtn.addEventListener("click", changeWorkspace);
  dom.wsChip.addEventListener("click", changeWorkspace);
  dom.wsPill.addEventListener("click", changeWorkspace);

  dom.thinkToggle.addEventListener("click", async () => {
    state.thoughts = !state.thoughts;
    updateThoughts();
    try {
      const res = await window.pqAgent.saveSettings({ showThoughts: state.thoughts });
      state.settings = res.settings;
      state.model = res.model;
    } catch {
      /* ignore */
    }
  });

  dom.modelChip.addEventListener("click", openSettings);
  dom.modelPill.addEventListener("click", openSettings);
  dom.settingsBtn.addEventListener("click", openSettings);

  dom.settingsModal.addEventListener("click", (ev) => {
    if (ev.target.closest("[data-close]")) closeSettings();
  });

  dom.setTemp.addEventListener("input", () => {
    dom.tempVal.textContent = Number(dom.setTemp.value).toFixed(2);
  });
  dom.setMaxTokens.addEventListener("input", () => {
    dom.maxTokVal.textContent = String(dom.setMaxTokens.value);
  });
  dom.setContext.addEventListener("input", () => {
    dom.ctxVal.textContent = String(dom.setContext.value);
  });

  dom.saveSettings.addEventListener("click", saveSettings);
  dom.pickWorkspace.addEventListener("click", pickWorkspaceForSettings);
  dom.pickModel.addEventListener("click", pickModel);
  if (dom.cloudTest) dom.cloudTest.addEventListener("click", testCloud);
  if (dom.providerSeg) {
    dom.providerSeg.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-provider]");
      if (!btn) return;
      draftProvider = btn.dataset.provider === "cloud" ? "cloud" : "local";
      updateProviderUI();
    });
  }
  dom.downloadStandard.addEventListener("click", () => startDownload("standard"));
  dom.downloadSmall.addEventListener("click", () => startDownload("small"));
  dom.setupDownload.addEventListener("click", () => startDownload("standard"));
  dom.setupSmall.addEventListener("click", () => startDownload("small"));
  dom.setupPick.addEventListener("click", pickModel);

  dom.empty.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-prompt]");
    if (!btn) return;
    dom.input.value = btn.dataset.prompt;
    autoGrow();
    sendMessage();
  });

  dom.messages.addEventListener("click", async (ev) => {
    const copy = ev.target.closest("[data-copy]");
    if (copy) {
      const block = copy.closest(".codeblock");
      const code = block?.querySelector("code");
      if (code) {
        let ok = false;
        try {
          await navigator.clipboard.writeText(code.textContent);
          ok = true;
        } catch {
          try {
            const ta = document.createElement("textarea");
            ta.value = code.textContent;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            ok = document.execCommand("copy");
            ta.remove();
          } catch {
            ok = false;
          }
        }
        if (ok) {
          copy.textContent = "Скопировано";
          setTimeout(() => (copy.textContent = "Копировать"), 1500);
        } else {
          toast("Не удалось скопировать", "warn");
        }
      }
    }
  });

  document.addEventListener("keydown", (ev) => {
    if (ev.ctrlKey && !ev.shiftKey && ev.key.toLowerCase() === "n") {
      ev.preventDefault();
      newChat();
    }
    if (ev.ctrlKey && ev.key === ",") {
      ev.preventDefault();
      openSettings();
    }
    if (ev.key === "Escape") {
      if (!dom.settingsModal.hidden) closeSettings();
      else closeSidebar();
    }
  });
}

async function init() {
  bind();
  window.pqAgent.onEvent((ev) => {
    handleEvent(ev).catch((err) => console.error("event error", err));
  });

  const s = await window.pqAgent.getState();
  state.settings = s.settings;
  state.model = s.model;
  state.conversations = s.conversations || [];
  state.appVersion = s.appVersion;
  state.versions = s.versions || {};
  state.thoughts = s.settings.showThoughts !== false;

  sortConversations();
  applyModel();
  refreshWorkspaceUI();
  renderSidebar();

  if (state.conversations.length) await openConversation(state.conversations[0].id);
  else {
    dom.empty.hidden = false;
    updateHeader();
  }

  updateThoughts();
  autoGrow();
  dom.input.focus();
}

init().catch((err) => {
  console.error(err);
  toast("Ошибка запуска интерфейса: " + (err?.message || err), "error");
});
