import { reply, models } from "./local.js?v=rutina-1";
import { connectServer } from "./server.js?v=server-1";

const byId = id => document.getElementById(id);
const form = byId("form");
const prompt = byId("prompt");
const primary = byId("primary");
const secondary = byId("secondary");
const send = byId("send");
const modes = [...document.querySelectorAll("[data-mode]")];
const sharedStyle = "Ты помощник сайта «рутина.ии». Давай полезные ответы на языке пользователя. ";
const styles = {
  balanced: "Ответь ясно и по существу.",
  structured: "Начни с главного. Разбей сложный ответ на короткие пункты.",
  detailed: "Объясни причины и добавь конкретный пример, если это уместно.",
  short: "Ответь кратко. Если уместно, выдели до трёх действий."
};
let mode = "chat";
let busy = false;
let history = [];
let server;
const serverModels = new Map();
const modelLabel = id => serverModels.get(id) ?? models[id].label;
const isServer = id => id.startsWith("server:");

function status(text, error = false) {
  byId("status").textContent = text;
  byId("status").dataset.error = String(error);
}

function scrollToLatest() {
  const view = byId("conversation");
  view.scrollTop = view.scrollHeight;
}

function card(container, name, text, isUser = false) {
  const article = document.createElement("article");
  article.className = isUser ? "message user" : "message";
  const title = document.createElement("h2");
  const content = document.createElement("p");
  title.textContent = name;
  content.textContent = text;
  article.append(title, content);
  container.append(article);
  scrollToLatest();
  return { article, content };
}

function setBusy(value) {
  busy = value;
  for (const control of [send, primary, secondary, byId("style"), byId("new"), byId("server-open"), ...modes]) control.disabled = value;
  send.textContent = value ? "Готовим ответ…" : "Отправить";
}

function refreshHint() {
  if (isServer(primary.value) || (mode === "compare" && isServer(secondary.value))) {
    status("Запросы к серверным моделям отправляются на подключённый сервер.");
    return;
  }
  const hint = primary.value === "gpu" || (mode === "compare" && secondary.value === "gpu")
    ? "Модель 1.5B требует WebGPU. При первом запуске нужно скачать её файлы."
    : "При первом запросе скачаются файлы выбранной модели. API-ключ не нужен.";
  status(hint);
}

function setMode(value) {
  if (value !== mode) history = [];
  mode = value;
  const compare = mode === "compare";
  byId("secondary-field").hidden = !compare;
  byId("style-field").hidden = compare;
  primary.options[0].textContent = compare ? "Qwen2.5 0.5B · подробно" : "Qwen2.5 0.5B";
  for (const button of modes) button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  refreshHint();
}

async function generate(view, model, input) {
  try {
    const answer = isServer(model)
      ? await server.reply(model, input)
      : await reply(model, input, text => status(modelLabel(model) + " · " + text));
    if (!answer?.trim()) throw new Error("Модель вернула пустой ответ. Попробуй уточнить запрос.");
    view.content.textContent = answer.trim();
    scrollToLatest();
    return answer.trim();
  } catch (error) {
    view.content.textContent = error.message || "Не удалось получить ответ.";
    view.article.dataset.error = "true";
    return "";
  }
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  const text = prompt.value.trim();
  if (busy || !text) return;
  setBusy(true);
  prompt.value = "";
  byId("welcome").hidden = true;
  const log = byId("messages");
  card(log, "Ты", text, true);
  const user = { role: "user", content: text };
  const input = (style, prior = []) => [{ role: "system", content: sharedStyle + styles[style] }, ...prior, user];
  try {
    if (mode === "chat") {
      const selected = primary.value;
      const view = card(log, modelLabel(selected), "Подготовка модели…");
      const answer = await generate(view, selected, input(byId("style").value, history));
      if (answer) history = [...history, user, { role: "assistant", content: answer }].slice(-4);
      else if (!prompt.value) prompt.value = text;
      status(answer ? "Ответ готов." : "Ответ не получен. Запрос можно отправить повторно.", !answer);
    } else {
      const pair = document.createElement("div");
      pair.className = "comparison";
      log.append(pair);
      const sameModel = primary.value === secondary.value;
      const left = card(pair, modelLabel(primary.value) + (sameModel ? " · подробно" : ""), "Подготовка модели…");
      const right = card(pair, modelLabel(secondary.value) + (sameModel ? " · кратко" : ""), "Ожидает запуска…");
      const first = await generate(left, primary.value, input(sameModel ? "detailed" : "balanced"));
      right.content.textContent = "Подготовка модели…";
      const second = await generate(right, secondary.value, input(sameModel ? "short" : "balanced"));
      if (!first && !second && !prompt.value) prompt.value = text;
      status(first && second ? "Два ответа готовы." : "Один или оба ответа не получены.", !(first && second));
    }
  } finally {
    setBusy(false);
  }
});

prompt.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});
byId("new").addEventListener("click", () => {
  history = [];
  byId("messages").replaceChildren();
  byId("welcome").hidden = false;
  prompt.value = "";
  refreshHint();
  prompt.focus();
});
primary.addEventListener("change", () => { history = []; refreshHint(); });
secondary.addEventListener("change", refreshHint);
for (const button of modes) button.addEventListener("click", () => setMode(button.dataset.mode));
for (const button of document.querySelectorAll("[data-prompt]")) {
  button.addEventListener("click", () => { prompt.value = button.dataset.prompt; prompt.focus(); });
}
setMode("chat");

const dialog = byId("server-dialog");
byId("server-open").addEventListener("click", () => dialog.showModal());
byId("server-close").addEventListener("click", () => dialog.close());
byId("server-form").addEventListener("submit", async event => {
  event.preventDefault();
  const connect = byId("server-connect");
  const feedback = byId("server-status");
  connect.disabled = true;
  feedback.textContent = "Проверяем подключение…";
  try {
    const next = await connectServer(byId("server-address").value.trim(), byId("server-token").value.trim());
    server = next;
    serverModels.clear();
    for (const select of [primary, secondary]) {
      for (const option of [...select.options]) if (isServer(option.value)) option.remove();
      for (const model of next.models) select.add(new Option(model.label, model.id));
    }
    for (const { id, label } of next.models) serverModels.set(id, label);
    primary.value = next.models[0].id;
    history = [];
    byId("server-token").value = "";
    refreshHint();
    dialog.close();
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    connect.disabled = false;
  }
});
