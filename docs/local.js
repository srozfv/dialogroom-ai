export const models = {
  cpu: { label: "Qwen2.5 0.5B" },
  gpu: { label: "Qwen2.5 1.5B" }
};

let worker;
let active;
let enginePromise;

function createWorker() {
  const instance = new Worker(new URL("./model-worker.js?v=rutina-1", import.meta.url), { type: "module" });
  instance.onmessage = ({ data }) => {
    if (!active) return;
    if (data.type === "status") active.status(data.text);
    if (data.type === "answer" || data.type === "error") {
      const { resolve, reject } = active;
      active = undefined;
      if (data.type === "answer") resolve(data.text);
      else reject(new Error(data.text));
    }
  };
  instance.onerror = () => {
    active?.reject(new Error("Браузер не смог запустить локальный движок."));
    active = undefined;
    instance.terminate();
    worker = undefined;
  };
  return instance;
}

function cpuReply(messages, status) {
  worker ??= createWorker();
  return new Promise((resolve, reject) => {
    active = { resolve, reject, status };
    worker.postMessage(messages);
  });
}

async function loadGpu(status) {
  if (!navigator.gpu || !(await navigator.gpu.requestAdapter())) {
    throw new Error("Устройство или браузер не поддерживает WebGPU. Выбери Qwen2.5 0.5B.");
  }
  status("Запускаем WebGPU…");
  try {
    const { CreateMLCEngine } = await import("https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.79/+esm");
    return await CreateMLCEngine("Qwen2.5-1.5B-Instruct-q4f32_1-MLC", {
      initProgressCallback: ({ progress }) => status(`Подготовка модели · ${Math.round(progress * 100)}%`)
    });
  } catch {
    throw new Error("Не удалось загрузить модель WebGPU. Проверь интернет и доступную память или выбери Qwen2.5 0.5B.");
  }
}

async function gpuReply(messages, status) {
  enginePromise ??= loadGpu(status).catch(error => {
    enginePromise = undefined;
    throw error;
  });
  const engine = await enginePromise;
  status("Пишем ответ…");
  const result = await engine.chat.completions.create({ messages, max_tokens: 320, temperature: 0.6 });
  return result.choices[0]?.message?.content;
}

export function reply(model, messages, status) {
  return model === "gpu" ? gpuReply(messages, status) : cpuReply(messages, status);
}
