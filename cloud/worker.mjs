import { assets } from "./assets.mjs";

const json = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

async function chat(request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({ error: "Открой чат на сайте «рутина.ии»." }, 403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return json({ error: "Ожидается JSON." }, 415);
  const key = request.headers.get("x-provider-key");
  if (!key || !/^[\x21-\x7e]{8,512}$/.test(key)) return json({ error: "Укажи API-ключ выбранного провайдера." }, 401);
  let input;
  try {
    const raw = await request.text();
    if (raw.length > 24000) return json({ error: "Диалог слишком длинный. Начни новый чат." }, 413);
    input = JSON.parse(raw);
  } catch {
    return json({ error: "Неверный формат запроса." }, 400);
  }
  const { provider, messages } = input ?? {};
  if (typeof provider !== "string" || !Object.hasOwn(providers, provider) ||
      !Array.isArray(messages) || messages.length < 1 || messages.length > 7 || messages.length % 2 !== 1 ||
      !messages.every((m, i) => m?.role === (i % 2 ? "assistant" : "user") &&
        typeof m.content === "string" && m.content.trim() && m.content.length <= 4000)) {
    return json({ error: "Проверь провайдера и текст сообщения." }, 400);
  }
  const { url, model, maxField, account } = providers[provider];
  const accountId = request.headers.get("x-provider-account") ?? "";
  if (account && !/^[a-f0-9]{32}$/i.test(accountId)) return json({ error: "Укажи Account ID Cloudflare." }, 422);
  try {
    const reply = await fetch(account ? url.replace("{account}", accountId) : url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + key },
      redirect: "error",
      signal: AbortSignal.timeout(18000),
      body: JSON.stringify({
        model, messages: messages.map(({ role, content }) => ({ role, content })),
        [maxField ?? "max_tokens"]: 1000, stream: false
      })
    });
    if (reply.status === 401 || reply.status === 403) return json({ error: "Провайдер отклонил ключ или доступ к модели." }, 401);
    if (reply.status === 402) return json({ error: "Бесплатный запрос недоступен. Выбери другой API." }, 402);
    if (reply.status === 404) return json({ error: "Модель у провайдера недоступна." }, 503);
    if (reply.status === 429) return json({ error: "Квота исчерпана или модель перегружена. Выбери другой API или повтори позже." }, 429);
    if (reply.status === 400 || reply.status === 422) return json({ error: "Провайдер отклонил запрос. Попробуй изменить текст." }, 422);
    if (!reply.ok) return json({ error: "Провайдер временно не может ответить." }, 502);
    const result = await reply.json();
    const text = result.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) return json({ error: "Модель вернула пустой ответ." }, 502);
    return json({ text, model: typeof result.model === "string" ? result.model : model });
  } catch {
    return json({ error: "Провайдер недоступен или отвечает слишком долго." }, 502);
  }
}

export default {
  async fetch(request, env = {}) {
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/api/providers") return json(providerList());
    if (pathname.startsWith("/api/account/")) return accountRoutes(request, env, pathname);
    if (request.method === "POST" && pathname === "/api/chat") return chat(request);
    if (request.method === "GET" && Object.hasOwn(assets, pathname)) {
      const { content, type, binary } = assets[pathname];
      return new Response(binary ? Uint8Array.from(atob(content), c => c.charCodeAt(0)) : content, {
        headers: { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" }
      });
    }
    return new Response("404", { status: 404 });
  }
};
