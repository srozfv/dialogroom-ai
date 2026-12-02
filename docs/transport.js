import { providers } from "./providers.js?v=pages-1";

const direct = new Set(["openrouter", "groq", "gemini", "cerebras", "huggingface"]);

export function pagesProviders() {
  return Object.entries(providers)
    .filter(([id]) => direct.has(id))
    .map(([id, { label, model, keys }]) => ({ id, label, model, keys }));
}

export async function pagesChat(id, key, messages, signal) {
  if (!direct.has(id)) throw new Error("Этот API нужно подключить через облачный сервер.");
  const { url, model, maxField } = providers[id];
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + key },
    body: JSON.stringify({ model, messages, [maxField ?? "max_tokens"]: 1000, stream: false }),
    signal,
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer"
  });
  if (!response.ok) {
    const errors = {
      400: "Провайдер отклонил запрос. Попробуй изменить текст.",
      401: "Провайдер отклонил ключ.",
      402: "Бесплатный запрос недоступен.",
      403: "Ключу недоступна выбранная модель.",
      404: "Модель у провайдера недоступна.",
      429: "Квота исчерпана или модель перегружена."
    };
    const mapped = { 400: 422, 403: 401, 404: 503 }[response.status] ?? response.status;
    throw Object.assign(new Error(errors[response.status] ?? "Провайдер временно не может ответить."), { status: mapped });
  }
  const data = await response.json();
  const text = data.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw Object.assign(new Error("Модель вернула пустой ответ."), { status: 502 });
  return { text, model: typeof data.model === "string" ? data.model : model };
}
