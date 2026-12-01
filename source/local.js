const modelId = "Qwen2.5-1.5B-Instruct-q4f32_1-MLC";
const runtimeUrl = "https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.79/+esm";
let enginePromise;

async function loadEngine(status) {
  if (!navigator.gpu || !(await navigator.gpu.requestAdapter())) {
    throw new Error("Для локальной модели нужен браузер и устройство с поддержкой WebGPU.");
  }
  status("Подключаем локальную модель…");
  try {
    const { CreateMLCEngine } = await import(runtimeUrl);
    return await CreateMLCEngine(modelId, {
      initProgressCallback: ({ progress }) => {
        status(`Подготовка модели · ${Math.round(progress * 100)}%`);
      }
    });
  } catch {
    throw new Error("Не удалось загрузить локальную модель. Проверь интернет и доступную память, затем повтори.");
  }
}

export async function localReply(messages, status) {
  if (!enginePromise) {
    enginePromise = loadEngine(status).catch(error => {
      enginePromise = undefined;
      throw error;
    });
  }
  const engine = await enginePromise;
  status("Модель пишет ответ…");
  try {
    const result = await engine.chat.completions.create({ messages, max_tokens: 480, temperature: 0.6 });
    return result.choices[0]?.message?.content;
  } catch {
    throw new Error("Модель не смогла завершить ответ. Попробуй сократить сообщение или начать новый чат.");
  }
}
