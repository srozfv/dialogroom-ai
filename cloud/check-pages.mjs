import assert from "node:assert/strict";
import { pagesChat, pagesProviders } from "../docs/transport.js";

const list = pagesProviders();
assert.deepEqual(list.map(({ id }) => id), ["openrouter", "groq", "gemini", "cerebras", "huggingface"]);
const messages = [{ role: "user", content: "ping" }];
for (const provider of list) {
  let called = false;
  globalThis.fetch = async (target, options) => {
    called = true;
    assert.match(target, /^https:\/\//);
    assert.equal(options.headers.authorization, "Bearer example-key");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    const data = JSON.parse(options.body);
    assert.equal(data.model, provider.model);
    assert.deepEqual(data.messages, messages);
    return Response.json({ choices: [{ message: { content: "pong" } }] });
  };
  assert.deepEqual(await pagesChat(provider.id, "example-key", messages), { text: "pong", model: provider.model });
  assert.ok(called);
}
globalThis.fetch = async () => new Response(null, { status: 429 });
await assert.rejects(() => pagesChat("groq", "example-key", messages), { status: 429 });
await assert.rejects(() => pagesChat("nvidia", "example-key", messages));
console.log("Direct provider routes, model IDs and quota errors passed.");
