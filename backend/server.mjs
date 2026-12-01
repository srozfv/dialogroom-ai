import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const port = Number(process.env.RUTINA_PORT ?? 8787);
const runtime = resolve(process.env.RUTINA_RUNTIME ?? "./runtime");
const allowedOrigin = process.env.RUTINA_ORIGIN ?? "https://srozfv.github.io";
const accessToken = process.env.RUTINA_ACCESS_TOKEN;
const staticTypes = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ...["app.js", "local.js", "server.js", "model-worker.js"].map(file => ["/" + file, [file, "text/javascript; charset=utf-8"]]),
  ["/style.css", ["style.css", "text/css; charset=utf-8"]],
  ["/logo.png", ["logo.png", "image/png"]]
]);
const localOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
const providers = [
  ["new-api", "New API", "NEW_API"],
  ["inference", "Inference Gateway", "INFERENCE_GATEWAY"],
  ["free-llm", "Free LLM Gateway", "FREE_LLM_GATEWAY"]
];
const models = new Map();
const running = new Map();
let llamaPromise;

function discoverLocal() {
  for (const size of ["0.5", "1.5"]) {
    const id = `server:qwen-${size}b`;
    const file = resolve(runtime, `qwen2.5-${size}b-instruct-q4_k_m.gguf`);
    if (!models.has(id) && existsSync(file)) models.set(id, { label: `Qwen2.5 ${size}B · сервер`, file });
  }
}
discoverLocal();

for (const [id, label, prefix] of providers) {
  const base = process.env[prefix + "_URL"];
  const names = process.env[prefix + "_MODELS"] ?? process.env[prefix + "_MODEL"];
  if (!base || !names) continue;
  const url = new URL(base);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw Error(prefix + "_URL must be HTTPS or loopback");
  if (url.username || url.password || url.search || url.hash) throw Error(prefix + "_URL must not contain credentials, query, or fragment");
  url.pathname = url.pathname.replace(/\/+$/, "").replace(/\/v1$/, "") + "/v1/chat/completions";
  for (const name of names.split(",").map(x => x.trim()).filter(Boolean)) {
    models.set(`server:${id}:${name}`, { label: `${name} · ${label}`, name, url, key: process.env[prefix + "_KEY"] });
  }
}

function authorized(header) {
  if (!accessToken) return true;
  const expected = Buffer.from("Bearer " + accessToken);
  const received = Buffer.from(header ?? "");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

function send(response, status, value) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}

async function body(request) {
  let length = 0;
  const buffers = [];
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 32_000) throw Error("Request too large");
    buffers.push(chunk);
  }
  return JSON.parse(Buffer.concat(buffers).toString("utf8"));
}

function modelMessages(input) {
  if (!Array.isArray(input) || input.length < 2 || input.length > 6) return null;
  for (const [index, item] of input.entries()) {
    const role = index === 0 ? "system" : index % 2 ? "user" : "assistant";
    if (item?.role !== role || typeof item.content !== "string" || item.content.length > 5000 || !item.content.trim()) return null;
  }
  if (input.at(-1).role !== "user") return null;
  return input.map(({ role, content }) => ({ role, content }));
}

async function localRuntime() {
  const importer = createRequire(resolve(runtime, "package.json"));
  const sdk = await import(pathToFileURL(importer.resolve("node-llama-cpp")).href);
  return { sdk, llama: await sdk.getLlama({ gpu: false }) };
}

async function localAnswer(model, messages, signal) {
  llamaPromise ??= localRuntime().catch(error => { llamaPromise = undefined; throw error; });
  const { sdk, llama } = await llamaPromise;
  model.loaded ??= llama.loadModel({ modelPath: model.file }).catch(error => { model.loaded = undefined; throw error; });
  const engine = await model.loaded;
  const context = await engine.createContext({ contextSize: 4096, threads: 6 });
  try {
    const session = new sdk.LlamaChatSession({ contextSequence: context.getSequence(), systemPrompt: messages[0].content });
    const history = session.getChatHistory();
    for (const message of messages.slice(1, -1)) {
      history.push(message.role === "user"
        ? { type: "user", text: message.content }
        : { type: "model", response: [message.content] });
    }
    session.setChatHistory(history);
    return await session.prompt(messages.at(-1).content, { maxTokens: 256, temperature: 0.6, signal });
  } finally {
    await context.dispose();
  }
}

async function remoteAnswer(model, messages, signal) {
  const headers = { "content-type": "application/json" };
  if (model.key) headers.authorization = "Bearer " + model.key;
  const result = await fetch(model.url, {
    method: "POST", headers, redirect: "error", signal,
    body: JSON.stringify({ model: model.name, messages, max_tokens: 320, stream: false })
  });
  if (!result.ok) throw Object.assign(Error("Upstream rejected the request"), { status: result.status });
  return (await result.json()).choices?.[0]?.message?.content;
}

async function handle(request, response) {
  const origin = request.headers.origin;
  if (origin && origin !== allowedOrigin && !localOrigins.has(origin)) return send(response, 403, { error: "Этот сайт не может использовать сервер." });
  if (origin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
  }
  const path = new URL(request.url, "http://127.0.0.1").pathname;
  const asset = staticTypes.get(path);
  if (request.method === "GET" && asset) {
    const [file, type] = asset;
    const content = await readFile(new URL("../docs/" + file, import.meta.url));
    response.writeHead(200, { "content-type": type, "x-content-type-options": "nosniff", "cache-control": "no-store" });
    response.end(content);
    return;
  }
  if (request.method === "OPTIONS") {
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "content-type, authorization");
    response.setHeader("Access-Control-Allow-Private-Network", "true");
    response.writeHead(204).end();
    return;
  }
  if (request.method === "GET" && request.url === "/health") return send(response, 200, { ok: true });
  if (!authorized(request.headers.authorization)) return send(response, 401, { error: "Проверь ключ доступа к серверу." });
  if (request.method === "GET" && request.url === "/api/models") {
    discoverLocal();
    return send(response, 200, { models: [...models].map(([id, model]) => ({ id, label: model.label })) });
  }
  if (request.method !== "POST" || request.url !== "/api/chat") return send(response, 404, { error: "Маршрут не найден." });
  if (!request.headers["content-type"]?.startsWith("application/json")) return send(response, 415, { error: "Ожидается JSON." });
  let input;
  try { input = await body(request); } catch { return send(response, 400, { error: "Неверный формат запроса." }); }
  const messages = modelMessages(input?.messages);
  const model = models.get(input?.model);
  if (!model || !messages) return send(response, 400, { error: "Проверь модель и сообщения." });
  if (running.has(model) || running.size >= 2) return send(response, 429, { error: "Сервер занят. Повтори запрос через несколько секунд." });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90_000);
  response.on("close", () => { if (!response.writableEnded) controller.abort(); });
  running.set(model, controller);
  try {
    const text = model.file
      ? await localAnswer(model, messages, controller.signal)
      : await remoteAnswer(model, messages, controller.signal);
    if (typeof text !== "string" || !text.trim()) return send(response, 502, { error: "Модель вернула пустой ответ." });
    send(response, 200, { text: text.trim() });
  } catch (error) {
    console.error(model.label, error.code ?? error.status ?? error.name);
    if (!response.destroyed) send(response, error.status === 429 ? 429 : 502, { error: error.status === 429 ? "Лимит модели исчерпан." : "Модель не смогла завершить ответ." });
  } finally {
    clearTimeout(timeout);
    running.delete(model);
  }
}

const server = createServer((request, response) => {
  handle(request, response).catch(() => { if (!response.headersSent && !response.destroyed) send(response, 500, { error: "Ошибка сервера." }); });
});
server.listen(port, "127.0.0.1", () => console.log(`Rutina API on http://127.0.0.1:${port} (${models.size} models)`));
