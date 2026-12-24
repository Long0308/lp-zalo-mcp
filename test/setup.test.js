import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { Core } from "../src/core.js";
import { Keys } from "../src/keys.js";
import { createServer } from "../src/server.js";
import { Session } from "../src/session.js";
import { autostart, loadConfig, setup } from "../src/setup.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lpz-setup-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("tự chạy: đường dẫn có dấu cách, tiếng Việt và ký tự đặc biệt vẫn đúng trên cả ba hệ", () => {
  const w = autostart({ platform: "win32", node: "C:\\Program Files\\nodejs\\node.exe", cli: "C:\\Người Dùng\\cli.js", home: "C:\\Người Dùng\\.lp", appData: "C:\\A" });
  assert.match(w.file, /Startup\\lp-zalo-mcp\.vbs$/);
  assert.equal(w.encoding, "utf16le"); // WSH đọc tệp ANSI thì hỏng đường dẫn tiếng Việt
  assert.ok(w.text.startsWith("\ufeff"));
  assert.ok(w.text.includes('sh.Run("""C:\\Program Files\\nodejs\\node.exe"" ""C:\\Người Dùng\\cli.js"" start --log", 0, True)'));
  const m = autostart({ platform: "darwin", node: "/n", cli: "/a & b/cli.js", home: "/h", user: "/Users/x" });
  assert.equal(m.file, "/Users/x/Library/LaunchAgents/lp-zalo-mcp.plist");
  assert.ok(m.text.includes("<string>/a &amp; b/cli.js</string>"));
  const l = autostart({ platform: "linux", node: "/n", cli: "/a b/100%/cli.js", home: "/h", user: "/home/x" });
  assert.equal(l.file, "/home/x/.config/systemd/user/lp-zalo-mcp.service");
  assert.ok(l.text.includes('ExecStart="/n" "/a b/100%%/cli.js" start --log'));
});

test("dừng cổng: chỉ khoá chủ; bản nhúng trong ứng dụng khác thì không có đường này", async () => {
  const keys = new Keys(path.join(dir, "k"));
  const owner = keys.add({ name: "chủ", levels: ["owner", "read"] }).secret, read = keys.add({ name: "đọc", levels: ["read"] }).secret;
  let stopped = 0;
  for (const [stop, want] of [[() => stopped++, 200], [null, 404]]) {
    const s = createServer({ core: new Core({ dataDir: path.join(dir, "k") }), keys, stop });
    await new Promise((r) => s.listen(0, "127.0.0.1", r));
    const del = (k) => fetch(`http://127.0.0.1:${s.address().port}/v1/gateway`, { method: "DELETE", headers: { authorization: `Bearer ${k}` } });
    if (stop) assert.equal((await del(read)).status, 403);
    assert.equal((await del(owner)).status, want);
    s.closeAllConnections(); s.close();
  }
  assert.equal(stopped, 1);
});

test("setup từ chối tên MCP lạ và cổng đang có chương trình khác, trước khi đụng vào máy", async () => {
  const home = path.join(dir, "s");
  await assert.rejects(setup({ home, name: "a b" }), /--mcp-name/);
  const s = (await import("node:net")).createServer(); await new Promise((r) => s.listen(0, "127.0.0.1", r));
  await assert.rejects(setup({ home, port: String(s.address().port) }), /đang có chương trình khác/);
  s.close();
  assert.deepEqual(loadConfig(home), {});
});

async function paired(name, logout) {
  const home = path.join(dir, name);
  const core = new Core({ dataDir: home });
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, "session.json"), JSON.stringify({ cookie: [], imei: "x", userAgent: "y" }));
  const listener = Object.assign(new EventEmitter(), { starts: 0, start() { this.starts++; }, stop() { this.emit("closed", 1000); }, requestOldMessages() {} });
  const api = { listener, logout, getOwnId: () => "1", fetchAccountInfo: async () => ({ profile: { displayName: "An" } }) };
  const s = new Session(core);
  s.connect = async () => api;
  await s.restore();
  return { s, core, api, file: path.join(home, "session.json") };
}

test("đăng xuất: Zalo huỷ phiên, máy sạch, và không tự nối lại", async () => {
  let asked = 0;
  const { s, core, api, file } = await paired("o1", async () => { asked++; api.listener.stop(); return { status: true }; });
  assert.equal(s.state, "connected");
  api.listener.emit("message", { threadId: "1000000009", type: 0, isSelf: true, data: { msgId: "1", cliMsgId: "2", ts: "1", content: "riêng tư" } });
  assert.deepEqual(await s.logout(), { done: true, zaloLoggedOut: true });
  assert.equal(asked, 1);
  assert.equal(s.state, "unpaired"); // sự kiện "closed" do đăng xuất không được biến thành "đang nối lại"
  assert.equal(s.account, null);
  assert.ok(!fs.existsSync(file) && !fs.existsSync(path.join(path.dirname(file), "sent.jsonl")));
  assert.deepEqual(core.store.threads(10), []);
  api.listener.start();
  assert.equal(api.listener.starts, 1);
  assert.deepEqual(await s.logout(), { done: true, zaloLoggedOut: false }); // bấm lần hai: không có gì để nhắc
});

test("đăng xuất khi Zalo báo lỗi: máy vẫn sạch và nói rõ phải đăng xuất trên điện thoại", async () => {
  const { s, file } = await paired("o2", async () => { throw new Error("mạng"); });
  const r = await s.logout();
  assert.equal(r.zaloLoggedOut, false);
  assert.match(r.note, /điện thoại/);
  assert.equal(s.state, "unpaired");
  assert.ok(!fs.existsSync(file));
});

test("đăng xuất đúng lúc đang nối lại thì phiên không sống dậy", async () => {
  const { s, api, file } = await paired("o3", async () => ({ status: true }));
  await s.logout();
  fs.writeFileSync(file, JSON.stringify({ cookie: [] }));
  let go; s.connect = () => new Promise((r) => { go = () => r(api); });
  const p = s.restore();
  await s.logout(); go(); await p;
  assert.equal(s.state, "unpaired");
});
