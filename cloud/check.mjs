import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import worker from "./dist/server/index.js";

const origin = "https://rutina.example";
const messages = [{ role: "user", content: "ping" }];
const request = (provider, overrides = {}) => new Request(origin + "/api/chat", {
  method: "POST",
  headers: { origin, "content-type": "application/json", "x-provider-key": "test-key-not-real", ...overrides.headers },
  body: JSON.stringify({ provider, messages, model: "ignored" })
});
for (const path of ["/", "/style.css", "/app.js", "/logo.png"]) {
  assert.equal((await worker.fetch(new Request(origin + path))).status, 200);
}
assert.equal((await worker.fetch(request("groq", { headers: { origin: "https://outside.example" } }))).status, 403);
assert.equal((await worker.fetch(request("groq", { headers: { "x-provider-key": "" } }))).status, 401);
assert.equal((await worker.fetch(request("https://example.com"))).status, 400);
const catalog = await (await worker.fetch(new Request(origin + "/api/providers"))).json();
assert.equal(catalog.length, 8);
const cloudId = "a".repeat(32);
for (const [provider, url, model] of [
  ["openrouter", "https://openrouter.ai/api/v1/chat/completions", "openrouter/free"],
  ["groq", "https://api.groq.com/openai/v1/chat/completions", "openai/gpt-oss-20b"],
  ["gemini", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "gemini-3.1-flash-lite"],
  ["cerebras", "https://api.cerebras.ai/v1/chat/completions", "gpt-oss-120b"],
  ["sambanova", "https://api.sambanova.ai/v1/chat/completions", "Meta-Llama-3.3-70B-Instruct"],
  ["nvidia", "https://integrate.api.nvidia.com/v1/chat/completions", "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"],
  ["huggingface", "https://router.huggingface.co/v1/chat/completions", "deepseek-ai/DeepSeek-V4.1-Flash"],
  ["cloudflare", `https://api.cloudflare.com/client/v4/accounts/${cloudId}/ai/v1/chat/completions`, "@cf/meta/llama-3.1-8b-instruct"]
]) {
  let call;
  globalThis.fetch = async (target, options) => {
    call = { target, options };
    return Response.json({ model: "served", choices: [{ message: { content: "pong" } }] });
  };
  const response = await worker.fetch(request(provider, { headers: { "x-provider-account": cloudId } }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { text: "pong", model: "served" });
  assert.equal(call.target, url);
  assert.equal(call.options.redirect, "error");
  assert.equal(call.options.headers.authorization, "Bearer test-key-not-real");
  assert.equal(JSON.parse(call.options.body).model, model);
}
globalThis.fetch = async () => new Response(null, { status: 429 });
assert.equal((await worker.fetch(request("openrouter"))).status, 429);

const db = new DatabaseSync(":memory:");
db.exec(await readFile("drizzle/0000_google_dialogs.sql", "utf8"));
const env = { GOOGLE_CLIENT_ID: "test-client", GOOGLE_CLIENT_SECRET: "test-secret", DB: {
  prepare(query) {
    const sql = db.prepare(query);
    return { bind(...args) { return {
      first: () => sql.get(...args),
      all: () => ({ results: sql.all(...args) }),
      run: () => ({ meta: sql.run(...args) })
    }; } };
  }
} };
const prefix = origin + "/api/account";
const call = (path, { method = "GET", cookie, data, environment = env } = {}) => worker.fetch(new Request(prefix + path, {
  method, headers: { origin, ...(cookie ? { cookie } : {}), "content-type": "application/json" },
  body: data ? JSON.stringify(data) : undefined
}), environment);
assert.deepEqual(await (await call("/session", { environment: {} })).json(), { googleEnabled: false, user: null });
assert.equal((await call("/dialogs")).status, 401);

async function login(sub) {
  const start = await call("/google");
  assert.equal(start.status, 303);
  const oauth = new URL(start.headers.get("location"));
  const flow = start.headers.get("set-cookie").split(";")[0];
  assert.equal(oauth.searchParams.get("code_challenge_method"), "S256");
  assert.equal((await call("/callback?state=wrong&code=test", { cookie: flow })).headers.get("location"), "/?login=failed");
  globalThis.fetch = async (target, options) => {
    if (target === "https://oauth2.googleapis.com/token") {
      assert.equal(options.body.get("redirect_uri"), prefix + "/callback");
      assert.ok(options.body.get("code_verifier"));
      return Response.json({ access_token: "mock-access-token" });
    }
    assert.equal(target, "https://openidconnect.googleapis.com/v1/userinfo");
    return Response.json({ sub, email: sub + "@example.test", email_verified: true });
  };
  const finish = await call("/callback?state=" + oauth.searchParams.get("state") + "&code=test", { cookie: flow });
  assert.equal(finish.headers.get("location"), "/");
  return finish.headers.getSetCookie().find(s => s.startsWith("__Host-rutina-session")).split(";")[0];
}

const alice = await login("alice");
const bob = await login("bob");
const id = "/dialogs/" + crypto.randomUUID();
const transcript = [...messages, { role: "assistant", content: "pong", label: "OpenRouter" }];
const put = (cookie, version) => call(id, { method: "PUT", cookie, data: { version, messages: transcript } });
assert.equal((await put(alice, 0)).status, 200);
assert.equal((await put(alice, 0)).status, 409);
assert.equal((await put(bob, 1)).status, 409);
assert.equal((await call(id, { cookie: bob })).status, 404);
assert.equal((await call(id, { cookie: alice + "x" })).status, 401);
assert.deepEqual(await (await call(id, { cookie: alice })).json(), { version: 1, messages: transcript });
const secondDevice = await login("alice");
assert.equal((await (await call("/dialogs", { cookie: secondDevice })).json()).dialogs.length, 1);
assert.equal((await put(secondDevice, 1)).status, 200);
assert.equal((await put(alice, 1)).status, 409);
assert.equal((await call("/logout", { method: "POST", cookie: alice })).status, 204);
console.log("Eight API adapters, quota responses, OAuth and per-account dialog isolation passed.");
