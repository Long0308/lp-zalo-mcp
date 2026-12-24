// Cài bản mới khi ứng dụng AI đang mở: cùng một kết nối phải thành bản mới, không mất lời gọi nào.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lpz-nang-"));
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const until = async (ok, ms = 15_000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (await ok()) return true; await new Promise((r) => { setTimeout(r, 50); }); } return false; };

// Bản cài giả trong thư mục tạm, cổng giả, một ứng dụng nối vào. Hỏi cổng mỗi 100 ms thay vì 10 giây.
async function open(name) {
  const at = path.join(dir, name);
  fs.cpSync(path.join(ROOT, "src"), path.join(at, "src"), { recursive: true });
  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(at, "node_modules"), "junction");
  const cli = path.join(at, "src", "cli.js"), pkg = path.join(at, "package.json");
  const install = (version, change = (s) => s) => {
    fs.writeFileSync(cli, change(fs.readFileSync(path.join(ROOT, "src", "cli.js"), "utf8").replace("10_000)", "100)")));
    fs.writeFileSync(pkg, JSON.stringify({ name: "x", version, type: "module" }));
  };
  install("1.0.0");
  const gw = { version: "1.0.0", hold: null, calls: 0 };
  const srv = http.createServer(async (q, r) => {
    if (q.url !== "/v1/functions") { gw.calls++; await gw.hold; }
    r.setHeader("content-type", "application/json");
    r.end(JSON.stringify(q.url === "/v1/functions" ? { version: gw.version, owner: false, keyId: "k", items: [{ name: "get_account", level: "read", method: "GET", path: "/v1/account", summary: "x", inputSchema: { type: "object", properties: {} } }] } : { n: gw.calls }));
  });
  await new Promise((r) => { srv.listen(0, "127.0.0.1", r); });
  let err = "", listed = 0, closed = false;
  const t = new StdioClientTransport({ command: process.execPath, args: [cli, "mcp"], env: { ...process.env, LP_ZALO_HOME: at, LP_ZALO_KEY: "k", LP_ZALO_URL: `http://127.0.0.1:${srv.address().port}` }, stderr: "pipe" });
  t.stderr.on("data", (b) => { err += b; });
  const c = new Client({ name: "t", version: "1" }, { capabilities: { elicitation: {} } });
  c.onclose = () => { closed = true; };
  c.setNotificationHandler((await import("@modelcontextprotocol/sdk/types.js")).ToolListChangedNotificationSchema, () => { listed++; });
  await c.connect(t);
  const names = async () => (await c.listTools()).tools.map((x) => x.name);
  return { gw, c, install, names, err: () => err, listed: () => listed, closed: () => closed, call: async () => JSON.parse((await c.callTool({ name: "get_account", arguments: {} })).content[0].text).n,
    done: async () => { await c.close(); srv.closeAllConnections(); srv.close(); } };
}
const marked = (s) => s.replace("list: () => items,", 'list: () => items.map((f) => ({ ...f, summary: "bản mới" })),');

test("cài bản mới: ứng dụng đang mở tự có bản mới; việc đang dở được trả lời xong rồi mới chuyển", { timeout: 40_000 }, async () => {
  const m = await open("ok");
  try {
    let go; m.gw.hold = new Promise((r) => { go = r; });
    const slow = m.call(); // đang chờ cổng
    assert.ok(await until(() => m.gw.calls === 1));
    m.install("2.0.0", marked); // tệp xong nhưng cổng còn bản cũ: chưa chuyển
    m.gw.version = "2.0.0";
    await new Promise((r) => { setTimeout(r, 2500); });
    assert.equal(m.listed(), 0, "chuyển khi còn việc dở");
    go(); assert.equal(await slow, 1);
    assert.ok(await until(() => m.listed() > 0), m.err());
    assert.equal((await m.c.listTools()).tools[0].description, "bản mới");
    assert.deepEqual([await m.call(), await m.call(), m.closed()], [2, 3, false]);
  } finally { await m.done(); }
});

test("bản mới hỏng: giữ bản đang chạy, báo một lần", { timeout: 30_000 }, async () => {
  const m = await open("hong");
  try {
    m.install("3.0.0", () => "process.exit(3)"); m.gw.version = "3.0.0";
    assert.ok(await until(() => /vẫn chạy bản 1\.0\.0/.test(m.err())), m.err());
    await new Promise((r) => { setTimeout(r, 500); });
    assert.equal(m.err().match(/vẫn chạy bản/g).length, 1);
    assert.equal(await m.call(), 1); assert.deepEqual(await m.names(), ["get_account"]);
  } finally { await m.done(); }
});
