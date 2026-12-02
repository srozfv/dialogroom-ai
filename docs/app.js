import { pagesChat, pagesProviders } from "./transport.js?v=pages-1";

const byId = id => document.getElementById(id);
const keys = new Map();
const temporarilyUnavailable = new Map();
const provider = byId("provider");
const prompt = byId("prompt");
const dialog = byId("server-dialog");
const historyDialog = byId("history-dialog");
const log = byId("messages");
let providers = [];
let account = null;
let history = [];
let current = { id: crypto.randomUUID(), version: 0 };
let busy = false;

function status(text, error = false) {
  byId("status").textContent = text;
  byId("status").dataset.error = String(error);
}

function refreshHint() {
  if (!providers.length) return;
  status(keys.size ? "При автопереключении контекст получит следующий подключённый API." : "Добавь хотя бы один API-ключ.");
}

async function request(path, options) {
  if (path === "/api/providers") return pagesProviders();
  if (path === "/api/account/session") {
    byId("hosted-history").hidden = false;
    return { googleEnabled: false, user: null };
  }
  if (path === "/api/chat") {
    const { provider, messages } = JSON.parse(options.body);
    return pagesChat(provider, options.headers["x-provider-key"], messages, options.signal);
  }
  const response = await fetch(path, options);
  if (response.status === 204) return null;
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error ?? "Запрос не выполнен."), { status: response.status });
  return result;
}

function addMessage(message) {
  const article = document.createElement("article");
  article.className = message.role === "user" ? "message user" : "message";
  const title = document.createElement("h2");
  const body = document.createElement("p");
  title.textContent = message.label ?? (message.role === "user" ? "Ты" : "Ответ");
  body.textContent = message.content;
  article.append(title, body);
  log.append(article);
  const conversation = byId("conversation");
  conversation.scrollTop = conversation.scrollHeight;
}

function renderHistory() {
  log.replaceChildren();
  byId("welcome").hidden = history.length > 0;
  for (const message of history) addMessage(message);
}

function reset() {
  history = [];
  current = { id: crypto.randomUUID(), version: 0 };
  prompt.value = "";
  renderHistory();
  refreshHint();
}

function createField(parent, id, label, type, limit) {
  const caption = document.createElement("label");
  caption.htmlFor = id;
  caption.textContent = label;
  const input = document.createElement("input");
  input.id = id;
  input.type = type;
  input.maxLength = limit;
  input.autocomplete = "off";
  input.spellcheck = false;
  parent.append(caption, input);
}

function settings() {
  for (const { id, account: needsAccount } of providers) {
    byId(id + "-key").value = keys.get(id)?.key ?? "";
    if (needsAccount) byId(id + "-account").value = keys.get(id)?.account ?? "";
  }
  dialog.showModal();
  byId(provider.value + "-key")?.focus();
}

function setBusy(value) {
  busy = value;
  for (const control of [provider, byId("fallback"), byId("send"), byId("new"), byId("settings"), byId("account")]) control.disabled = value;
}

async function refreshAccount() {
  const session = await request("/api/account/session");
  account = session.user;
  byId("google-login").hidden = Boolean(account) || !session.googleEnabled;
  byId("logout").hidden = !account;
  byId("account-status").textContent = account?.email ??
    (session.googleEnabled ? "Войди через Google, чтобы сохранять диалоги между устройствами." : "Для входа через Google и синхронизации диалогов нужен облачный сервер.");
}

async function save() {
  if (!account || !history.length) return;
  const saved = await request("/api/account/dialogs/" + current.id, {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: current.version, messages: history })
  });
  current.version = saved.version;
}

async function openHistory() {
  historyDialog.showModal();
  byId("dialog-list").replaceChildren();
  try {
    await refreshAccount();
    if (!account) return;
    const { dialogs } = await request("/api/account/dialogs");
    if (!dialogs.length) byId("dialog-list").textContent = "Сохранённых диалогов пока нет.";
    for (const item of dialogs) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = item.title;
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          const entry = await request("/api/account/dialogs/" + item.id);
          current = { id: item.id, version: entry.version };
          history = entry.messages;
          prompt.value = "";
          renderHistory();
          refreshHint();
          historyDialog.close();
        } catch (error) {
          byId("account-status").textContent = error.message;
        } finally {
          button.disabled = false;
        }
      });
      byId("dialog-list").append(button);
    }
  } catch (error) {
    byId("account-status").textContent = error.message;
  }
}

byId("settings").addEventListener("click", settings);
byId("close").addEventListener("click", () => dialog.close());
dialog.addEventListener("close", () => {
  for (const { id } of providers) byId(id + "-key").value = "";
});
byId("server-form").addEventListener("submit", event => {
  event.preventDefault();
  for (const { id } of providers) {
    const key = byId(id + "-key").value.trim();
    const accountId = byId(id + "-account")?.value.trim();
    if (key) keys.set(id, { key, account: accountId });
    else keys.delete(id);
  }
  temporarilyUnavailable.clear();
  dialog.close();
  refreshHint();
});
provider.addEventListener("change", refreshHint);
byId("fallback").addEventListener("change", () => {
  if (byId("fallback").checked) refreshHint();
  else status("Запросы идут только через выбранный API.");
});
byId("new").addEventListener("click", () => { reset(); prompt.focus(); });
byId("account").addEventListener("click", openHistory);
byId("history-close").addEventListener("click", () => historyDialog.close());
byId("logout").addEventListener("click", async () => {
  try {
    await request("/api/account/logout", { method: "POST" });
    historyDialog.close();
    account = null;
    reset();
  } catch (error) {
    byId("account-status").textContent = error.message;
  }
});

async function reply(messages) {
  const preferred = providers.find(p => p.id === provider.value);
  const automatic = byId("fallback").checked;
  const ordered = automatic ? [preferred, ...providers.filter(p => p !== preferred)] : [preferred];
  const available = ordered.filter(p => p && keys.has(p.id));
  const candidates = automatic
    ? available.filter(p => (temporarilyUnavailable.get(p.id) ?? 0) <= Date.now())
    : available;
  if (!candidates.length) throw new Error("Подключённые API временно недоступны. Можно выбрать API вручную и повторить запрос.");
  let latest;
  const deadline = Date.now() + 58000;
  for (const [index, item] of candidates.entries()) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    status(index ? `Пробуем ${item.label}…` : `Запрашиваем ${item.label}…`);
    const { key, account: accountId } = keys.get(item.id);
    const headers = { "content-type": "application/json", "x-provider-key": key };
    if (accountId) headers["x-provider-account"] = accountId;
    try {
      const result = await request("/api/chat", {
        method: "POST", headers, body: JSON.stringify({ provider: item.id, messages }),
        signal: AbortSignal.timeout(Math.min(remaining, 20000))
      });
      return { label: `${item.label} · ${result.model}`.slice(0, 160), content: result.text.trim() };
    } catch (error) {
      latest = error;
      if (error.status && ![401, 402, 429, 502, 503, 504].includes(error.status)) throw error;
      temporarilyUnavailable.set(item.id, Date.now() + (error.status === 429 || error.status === 402 ? 120000 : 30000));
    }
  }
  throw latest ?? new Error("Запрос занял слишком много времени.");
}

byId("form").addEventListener("submit", async event => {
  event.preventDefault();
  const content = prompt.value.trim();
  if (!content || busy) return;
  if (!keys.size || (!byId("fallback").checked && !keys.has(provider.value))) { settings(); return; }
  if (history.length >= 120) { status("Диалог достиг предела. Начни новый чат.", true); return; }
  const user = { role: "user", content };
  const messages = [...history.slice(-6), user].map(({ role, content }) => ({ role, content: content.slice(0, 4000) }));
  setBusy(true);
  try {
    const answer = { role: "assistant", ...await reply(messages) };
    history.push(user, { ...answer, content: answer.content.slice(0, 8000) });
    byId("welcome").hidden = true;
    addMessage(user);
    addMessage(answer);
    if (prompt.value.trim() === content) prompt.value = "";
    if (account) {
      try { await save(); status("Ответ готов. Диалог сохранён."); }
      catch (error) { status(error.message, true); }
    } else {
      status("Ответ готов.");
    }
  } catch (error) {
    status(error.status ? error.message : "Связь с API прервалась. Попробуй ещё раз.", true);
    if (!error.status && error.name === "Error") status(error.message, true);
  } finally {
    setBusy(false);
  }
});
prompt.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    byId("form").requestSubmit();
  }
});
for (const button of document.querySelectorAll("[data-prompt]")) {
  button.addEventListener("click", () => { prompt.value = button.dataset.prompt; prompt.focus(); });
}

async function start() {
  try {
    const catalog = await request("/api/providers");
    providers = catalog;
    provider.replaceChildren();
    const fields = byId("provider-fields");
    for (const item of providers) {
      provider.add(new Option(item.label, item.id));
      const row = document.createElement("div");
      row.className = "provider-field";
      createField(row, item.id + "-key", item.label, "password", 512);
      if (item.account) createField(row, item.id + "-account", "Cloudflare Account ID", "text", 32);
      const link = document.createElement("a");
      link.href = item.keys;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Получить ключ";
      row.append(link);
      fields.append(row);
    }
    refreshHint();
  } catch {
    status("Не удалось загрузить список API. Обнови страницу.", true);
  }
  try {
    await refreshAccount();
    const login = new URL(location.href).searchParams.get("login");
    if (login) status(login === "unavailable" ? "Вход через Google ещё не настроен." : "Google не завершил вход. Попробуй снова.", true);
  } catch {
    byId("account-status").textContent = "История временно недоступна.";
  }
}
start();
