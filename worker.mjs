import { assets } from "./assets.mjs";

const gateways = {
  "new-api": "NEW_API",
  inference: "INFERENCE_GATEWAY",
  "free-llm": "FREE_LLM_GATEWAY"
};
const json = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

function configured(env, prefix) {
  const origin = env[prefix + "_URL"];
  const model = env[prefix + "_MODEL"];
  if (!origin || !model) return null;
  try {
    const url = new URL(origin);
    const localhost = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && localhost)) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    const base = url.pathname.replace(/\/+$/, "").replace(/\/v1$/, "");
    url.pathname = base + "/v1/chat/completions";
    return { url, model, key: env[prefix + "_KEY"] };
  } catch {
    return null;
  }
}

function isMessage(item, index) {
  const role = index === 0 ? ["system"] : ["user", "assistant"];
  return item && role.includes(item.role) && typeof item.content === "string" && item.content.trim() && item.content.length <= 16_000;
}

async function chat(request, env) {
  const origin = request.headers.get("origin");
  if (origin && new URL(request.url).origin !== origin) return json({ error: "Запрос должен идти со страницы чата." }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({ error: "Ожидается JSON." }, 415);
  const raw = await request.text();
  if (raw.length > 48_000) return json({ error: "Диалог слишком длинный. Начни новый чат." }, 413);
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return json({ error: "Не удалось прочитать запрос." }, 400);
  }
  if (!input || !Array.isArray(input.messages) || input.messages.length < 2 || input.messages.length > 8 ||
      !input.messages.every(isMessage) || input.messages.at(-1).role !== "user") {
    return json({ error: "Проверь формат сообщений." }, 400);
  }
  const gateway = Object.hasOwn(gateways, input.source) && configured(env, gateways[input.source]);
  if (!gateway) return json({ error: "Этот шлюз ещё не настроен." }, 503);
  const headers = { "content-type": "application/json" };
  if (gateway.key) headers.authorization = "Bearer " + gateway.key;
  let response;
  try {
    response = await fetch(gateway.url, {
      method: "POST",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        model: gateway.model,
        messages: input.messages.map(({ role, content }) => ({ role, content })),
        max_tokens: 512,
        stream: false
      })
    });
    if (response.status === 429) return json({ error: "Шлюз исчерпал лимит. Выбери модель на устройстве или попробуй позже." }, 429);
    if (!response.ok) return json({ error: "Шлюз отклонил запрос. Проверь его ключ и имя модели." }, 502);
    const result = await response.json();
    const text = result.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) return json({ error: "Шлюз вернул пустой ответ." }, 502);
    return json({ text });
  } catch {
    return json({ error: "Шлюз недоступен или слишком долго отвечает." }, 502);
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/api/sources") {
      return json(Object.fromEntries(Object.entries(gateways).flatMap(([id, prefix]) => {
        const gateway = configured(env, prefix);
        return gateway ? [[id, gateway.model]] : [];
      })));
    }
    if (request.method === "POST" && pathname === "/api/chat") return chat(request, env);
    if (request.method === "GET" && Object.hasOwn(assets, pathname)) {
      const { content, type } = assets[pathname];
      return new Response(content, { headers: { "content-type": type, "x-content-type-options": "nosniff" } });
    }
    return new Response("404", { status: 404 });
  }
};
