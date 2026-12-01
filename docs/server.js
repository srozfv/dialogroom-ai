function getBase(address) {
  const url = new URL(address);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) || url.username || url.password || url.search || url.hash) {
    throw new Error("Укажи HTTPS-адрес сервера или локальный адрес.");
  }
  return url.href.replace(/\/+$/, "");
}

export async function connectServer(address, token) {
  const base = getBase(address);
  async function request(path, data) {
    const headers = token ? { authorization: "Bearer " + token } : {};
    if (data) headers["content-type"] = "application/json";
    let response;
    try {
      response = await fetch(base + path, {
        method: data ? "POST" : "GET",
        headers,
        body: data ? JSON.stringify(data) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(data ? 95_000 : 6000)
      });
    } catch {
      throw new Error("Сервер недоступен. Проверь адрес и разрешение браузера на доступ к локальной сети.");
    }
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) throw new Error(result?.error ?? "Сервер вернул ошибку.");
    return result;
  }
  const { models } = await request("/api/models");
  if (!Array.isArray(models) || !models.every(x => typeof x.label === "string" && x.id?.startsWith("server:"))) {
    throw new Error("Сервер вернул неверный список моделей.");
  }
  if (!models.length) throw new Error("На сервере пока нет подключённых моделей.");
  return { models, async reply(model, messages) { return (await request("/api/chat", { model, messages })).text; } };
}
