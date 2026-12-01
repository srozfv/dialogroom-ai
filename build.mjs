import { mkdir, readFile, writeFile } from "node:fs/promises";

const entries = [
  ["/", "index.html", "text/html; charset=utf-8"],
  ["/style.css", "style.css", "text/css; charset=utf-8"],
  ["/app.js", "app.js", "text/javascript; charset=utf-8"],
  ["/local.js", "local.js", "text/javascript; charset=utf-8"]
];
const assets = Object.fromEntries(await Promise.all(entries.map(async ([path, file, type]) =>
  [path, { content: await readFile("source/" + file, "utf8"), type }]
)));
const worker = await readFile("worker.mjs", "utf8");
const { project_id } = JSON.parse(await readFile(".openai/hosting.json", "utf8"));
if (!project_id) throw new Error("Missing Sites project ID");
await Promise.all([mkdir("dist/server", { recursive: true }), mkdir("dist/.openai", { recursive: true })]);
await Promise.all([
  writeFile("dist/server/index.js", worker.replace('import { assets } from "./assets.mjs";', "const assets = " + JSON.stringify(assets) + ";")),
  writeFile("dist/.openai/hosting.json", JSON.stringify({ project_id }))
]);
