const accountPrefix = "/api/account";
const sessionCookie = "__Host-rutina-session";
const oauthCookie = "__Host-rutina-oauth";
const encoder = new TextEncoder();
const cookieValue = (request, key) => (request.headers.get("cookie") ?? "").split(/;\s*/).find(x => x.startsWith(key + "="))?.slice(key.length + 1);
const makeCookie = (key, value, age) => `${key}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;
const encode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const decode = value => Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
const configuredGoogle = env => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.DB);
const siteUser = req => req.headers.get("oai-authenticated-user-id") ?? "";
const validId = id => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);

function hmac(env) {
  return crypto.subtle.importKey("raw", encoder.encode("rutina-google-session-v1:" + env.GOOGLE_CLIENT_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function signSession(request, env, user) {
  const data = encode(encoder.encode(JSON.stringify({
    sub: user.sub, email: user.email, site: siteUser(request), exp: Date.now() + 7 * 86400000
  })));
  const sig = await crypto.subtle.sign("HMAC", await hmac(env), encoder.encode(data));
  return data + "." + encode(new Uint8Array(sig));
}

async function googleSession(request, env) {
  const raw = cookieValue(request, sessionCookie);
  if (!configuredGoogle(env) || !raw || !/^[\w-]{1,2048}\.[\w-]{43}$/.test(raw)) return null;
  try {
    const [data, sig] = raw.split(".");
    if (!await crypto.subtle.verify("HMAC", await hmac(env), decode(sig), encoder.encode(data))) return null;
    const record = JSON.parse(new TextDecoder().decode(decode(data)));
    if (!record.sub || record.exp < Date.now() || record.site !== siteUser(request)) return null;
    return record;
  } catch {
    return null;
  }
}

function go(location, ...cookies) {
  const headers = new Headers({ location, "cache-control": "no-store", "referrer-policy": "no-referrer" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
}

async function googleStart(request, env) {
  if (!configuredGoogle(env)) return go("/?login=unavailable");
  const verifier = random();
  const state = random();
  const challenge = encode(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(verifier))));
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: new URL(request.url).origin + accountPrefix + "/callback",
    response_type: "code", scope: "openid email", state, code_challenge: challenge,
    code_challenge_method: "S256", prompt: "select_account"
  });
  return go(url.href, makeCookie(oauthCookie, state + "." + verifier, 600));
}

async function googleCallback(request, env) {
  const expired = makeCookie(oauthCookie, "", 0);
  const fail = () => go("/?login=failed", expired);
  if (!configuredGoogle(env)) return fail();
  const flow = cookieValue(request, oauthCookie);
  const url = new URL(request.url);
  if (!flow || !/^[\w-]{43}\.[\w-]{43}$/.test(flow)) return fail();
  const [state, verifier] = flow.split(".");
  const code = url.searchParams.get("code");
  if (state !== url.searchParams.get("state") || !code) return fail();
  try {
    const token = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({
        code, code_verifier: verifier, grant_type: "authorization_code",
        client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: url.origin + accountPrefix + "/callback"
      })
    });
    if (!token.ok) return fail();
    const { access_token } = await token.json();
    if (!access_token) return fail();
    const response = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: "Bearer " + access_token }, redirect: "error", signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return fail();
    const user = await response.json();
    if (!user.email_verified || typeof user.email !== "string" || typeof user.sub !== "string") return fail();
    return go("/", expired, makeCookie(sessionCookie, await signSession(request, env, user), 7 * 86400));
  } catch {
    return fail();
  }
}

async function accountRoutes(request, env, path) {
  const get = request.method === "GET";
  if (get && path === accountPrefix + "/google") return googleStart(request, env);
  if (get && path === accountPrefix + "/callback") return googleCallback(request, env);
  if (!get && request.headers.get("origin") !== new URL(request.url).origin) return json({ error: "Запрос отклонён." }, 403);
  if (request.method === "POST" && path === accountPrefix + "/logout") {
    return new Response(null, { status: 204, headers: { "set-cookie": makeCookie(sessionCookie, "", 0), "cache-control": "no-store" } });
  }
  const user = await googleSession(request, env);
  if (get && path === accountPrefix + "/session") return json({ googleEnabled: configuredGoogle(env), user: user ? { email: user.email } : null });
  if (!user) return json({ error: "Войди через Google, чтобы открыть историю." }, 401);
  const root = accountPrefix + "/dialogs";
  const owner = user.sub;
  try {
    if (get && path === root) {
      const { results } = await env.DB.prepare("SELECT id, title, version, updated_at FROM dialogs WHERE owner = ? ORDER BY updated_at DESC LIMIT 100").bind(owner).all();
      return json({ dialogs: results });
    }
    const id = path.startsWith(root + "/") ? path.slice(root.length + 1) : "";
    if (!validId(id)) return json({ error: "Диалог не найден." }, 404);
    if (get) {
      const row = await env.DB.prepare("SELECT transcript, version FROM dialogs WHERE owner = ? AND id = ?").bind(owner, id).first();
      return row ? json({ version: row.version, messages: JSON.parse(row.transcript) }) : json({ error: "Диалог не найден." }, 404);
    }
    if (request.method !== "PUT") return json({ error: "Метод не поддерживается." }, 405);
    const raw = await request.text();
    if (raw.length > 200000) return json({ error: "Диалог слишком длинный для сохранения." }, 413);
    let data;
    try { data = JSON.parse(raw); } catch { return json({ error: "Неверный формат диалога." }, 400); }
    if (!Number.isSafeInteger(data?.version) || data.version < 0 ||
        !Array.isArray(data.messages) || data.messages.length < 2 || data.messages.length > 120 || data.messages.length % 2 ||
        !data.messages.every((m, i) => m?.role === (i % 2 ? "assistant" : "user") &&
          typeof m.content === "string" && m.content.trim() && m.content.length <= 8000 &&
          (m.label === undefined || (typeof m.label === "string" && m.label.length <= 160)))) {
      return json({ error: "Неверный формат диалога." }, 400);
    }
    const title = data.messages[0].content.slice(0, 90);
    const transcript = JSON.stringify(data.messages.map(({ role, content, label }) => ({ role, content, label })));
    const now = Date.now();
    const statement = data.version === 0
      ? env.DB.prepare("INSERT INTO dialogs(owner,id,title,transcript,version,updated_at) VALUES (?,?,?,?,1,?) ON CONFLICT DO NOTHING").bind(owner, id, title, transcript, now)
      : env.DB.prepare("UPDATE dialogs SET title=?, transcript=?, version=version+1, updated_at=? WHERE owner=? AND id=? AND version=?").bind(title, transcript, now, owner, id, data.version);
    const result = await statement.run();
    if (result.meta.changes !== 1) return json({ error: "Диалог изменился на другом устройстве. Открой его заново из истории." }, 409);
    return json({ version: data.version + 1 });
  } catch {
    return json({ error: "История временно недоступна." }, 503);
  }
}
