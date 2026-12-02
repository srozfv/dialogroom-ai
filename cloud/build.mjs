import { mkdir, readFile, writeFile } from "node:fs/promises";

const files = [
  ["/", "index.html", "text/html; charset=utf-8"],
  ["/style.css", "style.css", "text/css; charset=utf-8"],
  ["/app.js", "app.js", "text/javascript; charset=utf-8"],
  ["/logo.png", "logo.png", "image/png", true]
];
const assets = Object.fromEntries(await Promise.all(files.map(async ([path, file, type, binary]) =>
  [path, { content: await readFile(new URL(file, import.meta.url), binary ? "base64" : "utf8"), type, binary }]
)));
const parts = await Promise.all(["providers.mjs", "account.mjs", "worker.mjs"].map(file =>
  readFile(new URL(file, import.meta.url), "utf8")
));
const worker = parts.join("\n").replace('import { assets } from "./assets.mjs";', "");
await mkdir(new URL("./dist/server/", import.meta.url), { recursive: true });
await writeFile(new URL("./dist/server/index.js", import.meta.url),
  "const assets = " + JSON.stringify(assets) + ";\n" + worker);
