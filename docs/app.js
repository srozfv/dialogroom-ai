import { localReply } from "./local.js";

const byId = id => document.getElementById(id);
const source = byId("source");
const prompt = byId("prompt");
const send = byId("send");
const messages = byId("messages");
const welcome = byId("welcome");
const history = [];
const styles = {
  balanced: ["Структурированные ответы", "Начни с главного. Для сложных вопросов добавь понятную структуру и пример."],
  deep: ["Подробные объяснения", "Объясняй ход рассуждений через проверяемые аргументы, допущения и нюансы. Дай итог."],
  quick: ["Краткие ответы", "Ответь коротко и по существу. Если уместно, дай до трёх конкретных шагов."]
};
let mode = "balanced";
let busy = false;
let gateways = {};

function status(text, error = false) {
  byId("status").textContent = text;
  byId("status").dataset.error = String(error);
}

function updateSource() {
  const local = source.value === "local";
  byId("source-note").textContent = local ? "Qwen2.5 1.5B · WebGPU" : gateways[source.value];
  byId("side-note").textContent = local ? "Запросы обрабатываются на устройстве." : "Запросы отправляются выбранному шлюзу.";
  if (!busy) status(local ? "При первом запросе браузер загрузит модель." : "Запросы обрабатывает модель, настроенная в шлюзе.");
}

async function loadSources() {
  try {
    const reply = await fetch("/api/sources");
    if (!reply.ok) return;
    gateways = await reply.json();
    for (const option of source.options) {
      if (option.value === "local") continue;
      option.disabled = !gateways[option.value];
      if (option.disabled) option.textContent += " · не настроен";
    }
  } catch {
    // The local model can still run when the site API is unavailable.
  }
}

function scrollToLatest() {
  const conversation = byId("conversation");
  conversation.scrollTop = conversation.scrollHeight;
}

function addMessage(role, text, label) {
  const card = document.createElement("article");
  card.className = "message " + role;
  const title = document.createElement("h2");
  title.textContent = label;
  const content = document.createElement("p");
  content.textContent = text;
  card.append(title, content);
  messages.append(card);
  scrollToLatest();
  return card;
}

function reset() {
  history.length = 0;
  messages.replaceChildren();
  welcome.hidden = false;
  prompt.value = "";
  updateSource();
}

function setBusy(value) {
  busy = value;
  send.disabled = value;
  source.disabled = value;
  byId("new").disabled = value;
  send.textContent = value ? "Ждём ответ…" : "Отправить";
}

async function remoteReply(selected, input) {
  const reply = await fetch("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ source: selected, messages: input })
  });
  const data = await reply.json();
  if (!reply.ok) throw new Error(data.error ?? "Шлюз временно недоступен.");
  return data.text;
}

byId("form").addEventListener("submit", async event => {
  event.preventDefault();
  const text = prompt.value.trim();
  if (busy || !text) return;
  const selected = source.value;
  const request = { role: "user", content: text };
  const system = { role: "system", content: "Ты помощник сайта «Диалог». Отвечай на языке пользователя. " + styles[mode][1] };
  const input = [system, ...history.slice(-6), request];
  const model = selected === "local" ? "Qwen2.5 1.5B" : gateways[selected];
  setBusy(true);
  prompt.value = "";
  welcome.hidden = true;
  const userCard = addMessage("user", text, "Ты");
  try {
    status("Готовим ответ…");
    const answer = selected === "local" ? await localReply(input, status) : await remoteReply(selected, input);
    if (!answer?.trim()) throw new Error("Модель вернула пустой ответ. Попробуй ещё раз.");
    history.push(request, { role: "assistant", content: answer });
    if (history.length > 6) history.splice(0, 2);
    addMessage("assistant", answer, model);
    status("Ответ готов.");
  } catch (error) {
    userCard.remove();
    welcome.hidden = messages.childElementCount > 0;
    if (!prompt.value) prompt.value = text;
    status(error.message || "Не удалось получить ответ.", true);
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
source.addEventListener("change", reset);
byId("new").addEventListener("click", () => { reset(); prompt.focus(); });
for (const button of document.querySelectorAll("[data-mode]")) {
  button.addEventListener("click", () => {
    mode = button.dataset.mode;
    for (const option of document.querySelectorAll("[data-mode]")) {
      option.setAttribute("aria-pressed", String(option === button));
    }
    byId("mode-note").textContent = styles[mode][0];
  });
}
for (const button of document.querySelectorAll("[data-prompt]")) {
  button.addEventListener("click", () => { prompt.value = button.dataset.prompt; prompt.focus(); });
}
for (const option of source.options) if (option.disabled) option.textContent += " · нужен сервер";
