import { afterAll, beforeAll, expect, test } from "bun:test";
import { resolve } from "node:path";
import { ROOT } from "../src/core/config.ts";
import { writeConfig } from "./fixtures.ts";

// Boots the real server against a config whose Pi doesn't exist (.invalid never resolves).
const PORT = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${PORT}`;
let server: Bun.Subprocess;

beforeAll(async () => {
  writeConfig(
    `components:
  operator: { source: { mode: builtin } }
  vision: { source: { mode: builtin } }
  camera: { source: { mode: builtin } }
pis:
  ghost: { name: Ghost, host: ghost.invalid }
`,
  );
  server = Bun.spawn(["bun", resolve(ROOT, "src/server.tsx")], { env: { ...process.env, PORT: String(PORT) }, stdout: "pipe", stderr: "inherit" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(base).then(() => true, () => false)) return;
    await Bun.sleep(100);
  }
  throw new Error("server did not start");
});
afterAll(() => server?.kill());

test("dashboard renders with the configured Pi", async () => {
  const r = await fetch(base);
  expect(r.status).toBe(200);
  expect(await r.text()).toContain("Ghost");
});

test("static assets are served", async () => {
  for (const p of ["/static/app.css", "/static/app.js", "/vendor/htmx.min.js"]) expect((await fetch(base + p)).status).toBe(200);
});

test("settings pages render", async () => {
  for (const p of ["/settings", "/fleet/add", "/pis/ghost/settings"]) expect((await fetch(base + p)).status).toBe(200);
});

test("state changes need the X-Gaia header", async () => {
  expect((await fetch(base + "/pis/ghost/settings", { method: "POST" })).status).toBe(403);
});

test("foreign Host headers are refused", async () => {
  expect((await fetch(base, { headers: { host: "evil.example" } })).status).toBe(403);
});

test("MCP lists its tools", async () => {
  const r = await fetch(base + "/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  expect(r.status).toBe(200);
  const text = await r.text();
  for (const tool of ["status", "deploy", "pi_exec"]) expect(text).toContain(`"name":"${tool}"`);
});
