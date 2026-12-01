const runtimeUrl = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js";
const modelId = "onnx-community/Qwen2.5-0.5B-Instruct";
let modelPromise;

function post(type, text) {
  self.postMessage({ type, text });
}

async function loadModel() {
  post("status", "Загружаем движок…");
  const { env, pipeline } = await import(runtimeUrl);
  env.allowLocalModels = false;
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.proxy = false;
  return pipeline("text-generation", modelId, {
    device: "wasm",
    dtype: "q8",
    progress_callback: event => {
      if (event.status === "progress" && event.total > 10_000_000) {
        post("status", `Скачиваем модель · ${Math.floor(event.progress)}%`);
      }
    }
  });
}

self.onmessage = async ({ data: messages }) => {
  try {
    modelPromise ??= loadModel().catch(error => { modelPromise = undefined; throw error; });
    const generator = await modelPromise;
    post("status", "Пишем ответ…");
    const result = await generator(messages, { max_new_tokens: 160, do_sample: false, return_full_text: false });
    const generated = result[0]?.generated_text;
    const answer = typeof generated === "string" ? generated : generated?.at(-1)?.content;
    post("answer", answer ?? "");
  } catch (error) {
    console.error("Local inference failed", error);
    post("error", "Не удалось запустить модель. Проверь интернет и доступную память, затем повтори запрос.");
  }
};
