import assert from "node:assert/strict";
import worker from "./dist/server/index.js";

const env = {
  NEW_API_URL: "https://new-api.example",
  NEW_API_MODEL: "qwen-local",
  NEW_API_KEY: "new-key",
  INFERENCE_GATEWAY_URL: "https://inference.example/v1/",
  INFERENCE_GATEWAY_MODEL: "ollama/qwen",
  INFERENCE_GATEWAY_KEY: "inference-key",
  FREE_LLM_GATEWAY_URL: "https://free-llm.example/gateway",
  FREE_LLM_GATEWAY_MODEL: "qwen",
  FREE_LLM_GATEWAY_KEY: "free-key"
};
const input = [{ role: "system", content: "Стиль" }, { role: "user", content: "Привет" }];
const request = (path, body) => new Request("https://chat.example" + path, body && {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body)
});

for (const path of ["/", "/style.css", "/app.js", "/local.js"]) {
  assert.equal((await worker.fetch(request(path), env)).status, 200);
}
assert.deepEqual(await (await worker.fetch(request("/api/sources"), {})).json(), {});
assert.deepEqual(await (await worker.fetch(request("/api/sources"), env)).json(), {
  "new-api": "qwen-local", inference: "ollama/qwen", "free-llm": "qwen"
});
assert.equal((await worker.fetch(request("/api/chat", { source: "new-api", messages: input }), {})).status, 503);

for (const [source, url, key, model] of [
  ["new-api", "https://new-api.example/v1/chat/completions", "new-key", "qwen-local"],
  ["inference", "https://inference.example/v1/chat/completions", "inference-key", "ollama/qwen"],
  ["free-llm", "https://free-llm.example/gateway/v1/chat/completions", "free-key", "qwen"]
]) {
  let called = false;
  globalThis.fetch = async (target, options) => {
    called = true;
    assert.equal(target.href, url);
    assert.equal(options.headers.authorization, "Bearer " + key);
    assert.equal(options.redirect, "error");
    const body = JSON.parse(options.body);
    assert.equal(body.model, model);
    assert.deepEqual(body.messages, input);
    return Response.json({ choices: [{ message: { content: "Ответ" } }] });
  };
  const result = await worker.fetch(request("/api/chat", { source, model: "ignored", messages: input }), env);
  assert.equal(called, true);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { text: "Ответ" });
}
globalThis.fetch = async () => new Response(null, { status: 429 });
assert.equal((await worker.fetch(request("/api/chat", { source: "new-api", messages: input }), env)).status, 429);
console.log("Site assets and all three gateway adapters passed.");
