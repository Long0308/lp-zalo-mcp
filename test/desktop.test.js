import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { Agents } from "../src/agents.js";
import { desktopApp, parsePs } from "../src/desktop.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lpz-desk-"));
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

// Máy giả có Claude Desktop. started: mốc ứng dụng khởi động, null là không chạy.
function machine(name) {
  const user = path.join(dir, name, "user"), home = path.join(dir, name, "home"), vars = { APPDATA: process.env.APPDATA };
  const app = { started: null, asked: 0, restarts: 0, canRestart: true, startedAt: async () => { app.asked++; return app.started; }, restart: async () => { if (app.broken) throw new Error("x"); app.restarts++; app.started = Date.now() + 5; } };
  process.env.APPDATA = path.join(user, "AppData", "Roaming");
  const conf = process.platform === "win32" ? path.join(process.env.APPDATA, "Claude") : process.platform === "darwin" ? path.join(user, "Library", "Application Support", "Claude") : path.join(user, ".config", "Claude");
  fs.mkdirSync(conf, { recursive: true }); fs.writeFileSync(path.join(conf, "claude_desktop_config.json"), "{}");
  const make = () => new Agents({ home, user, customHome: false, desktop: app });
  const me = async () => (await make().check()).find((x) => x.id === "claude-desktop");
  return { app, home, conf, make, me, done: () => { if (vars.APPDATA === undefined) delete process.env.APPDATA; else process.env.APPDATA = vars.APPDATA; } };
}

test("Claude Desktop chạy từ trước lúc nối: báo chưa nạp, đóng cửa sổ vẫn báo, mở lại thật mới hết và thôi hỏi hệ điều hành", async () => {
  const m = machine("a");
  try {
    m.app.started = Date.now() - 60_000;
    assert.equal((await m.me()).stale, undefined); // chưa nối thì không có gì để nạp
    const r = await m.make().connect("claude-desktop");
    assert.ok(r.ok); assert.match(r.message, /CHƯA thấy Zalo/);
    const x = await m.me();
    assert.deepEqual([x.state, x.stale, x.canRestart], ["connected", true, true]);
    assert.match((await m.make().connect("claude-desktop")).message, /nối từ trước, nhưng .*CHƯA thấy/);
    m.app.started = null; // đang tắt hẳn: lần mở tới sẽ nạp, nhưng chưa được coi là đã nạp
    assert.equal((await m.me()).stale, undefined);
    m.app.started = Date.now() - 60_000;
    assert.equal((await m.me()).stale, true);
    m.app.started = Date.now() + 1000;
    assert.equal((await m.me()).stale, undefined);
    const n = m.app.asked;
    m.app.started = 1; // đã nạp rồi thì không hỏi lại
    assert.equal((await m.me()).stale, undefined); assert.equal(m.app.asked, n);
  } finally { m.done(); }
});

test("nâng từ bản chưa tự chuyển được: Claude Desktop đang mở phải mở lại một lần", async () => {
  const m = machine("nang");
  try {
    m.app.started = Date.now() - 60_000; await m.make().connect("claude-desktop");
    m.app.started = Date.now() + 5; assert.equal((await m.me()).stale, undefined); // đã nạp
    m.app.started = Date.now() - 1; m.make().outdated();
    assert.equal((await m.me()).stale, true);
    m.app.started = Date.now() + 1000; assert.equal((await m.me()).stale, undefined);
  } finally { m.done(); }
});

test("nút Mở lại: chạy xong thì hết báo; hỏng hoặc máy không hỗ trợ thì chỉ cách làm tay; ứng dụng khác không đụng", async () => {
  const m = machine("b");
  try {
    m.app.started = Date.now() - 60_000;
    await m.make().connect("claude-desktop");
    m.app.broken = true;
    const bad = await m.make().restart("claude-desktop");
    assert.equal(bad.ok, false); assert.match(bad.message, /Quit|⌘Q/);
    m.app.broken = false; m.app.canRestart = false;
    assert.equal((await m.make().restart("claude-desktop")).ok, false);
    m.app.canRestart = true;
    assert.equal((await m.make().restart("cursor")).ok, false); assert.equal(m.app.restarts, 0);
    assert.ok((await m.make().restart("claude-desktop")).ok); assert.equal(m.app.restarts, 1);
    assert.equal((await m.me()).stale, undefined);
  } finally { m.done(); }
});

test("nối bằng bản trước 0.6.2 (chưa có sổ): lấy mốc từ bản sao lưu cấu hình", { skip: process.platform !== "win32" }, async () => {
  const m = machine("c"), old = new Date(Date.now() - 3600_000);
  fs.utimesSync(path.join(m.conf, "claude_desktop_config.json"), old, old); // tệp sửa từ lâu, nối thì mới đây
  try {
    m.app.started = Date.now() - 60_000;
    await m.make().connect("claude-desktop");
    fs.rmSync(path.join(m.home, "apps.json"));
    assert.equal((await m.me()).stale, true);
    m.app.started = Date.now() + 1000;
    assert.equal((await m.me()).stale, undefined);
  } finally { m.done(); }
});

test("đọc giờ khởi động trên Mac: chỉ tính tiến trình chính của Claude.app", () => {
  const out = "Thu Dec 24 07:27:18 2026     /Applications/Claude.app/Contents/MacOS/Claude\nThu Dec  3 01:00:00 2026     /Applications/Claude.app/Contents/Frameworks/Claude Helper.app/Contents/MacOS/Claude Helper\nThu Dec 24 01:00:00 2026 claude\n";
  assert.equal(parsePs(out), Date.parse("Thu Dec 24 07:27:18 2026")); assert.equal(parsePs("x\n"), null);
});

test("Windows thật: thấy giờ khởi động, tắt đúng ứng dụng rồi mở lại; tiến trình cùng tên ở chỗ khác còn nguyên", { skip: process.platform !== "win32" }, async () => {
  const exe = (d) => { const f = path.join(dir, d, "claude.exe"); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(process.execPath, f); return f; };
  const live = path.join(dir, "live.cjs"), pids = path.join(dir, "pids"); fs.writeFileSync(live, `require("fs").appendFileSync(${JSON.stringify(pids)}, process.pid + "\\n"); setInterval(() => {}, 1000); setTimeout(() => process.exit(), 50000);`);
  const env = { ...process.env, NODE_OPTIONS: `--require "${live.replace(/\\/g, "/")}"` };
  const mine = spawn(exe("LpzFakeDesk"), ["-e", "0"], { env, windowsHide: true, stdio: "ignore" }), other = spawn(exe("LpzFakeCli"), ["-e", "0"], { env, windowsHide: true, stdio: "ignore" });
  const old = process.env.NODE_OPTIONS; let again;
  try {
    const d = desktopApp("\\\\LpzFakeDesk\\\\"), t0 = Date.now();
    let at = null; for (let i = 0; i < 10 && !at; i++) at = await d.startedAt();
    assert.ok(Math.abs(at - t0) < 20_000);
    process.env.NODE_OPTIONS = env.NODE_OPTIONS; // ứng dụng giả mở lại không có tham số, sống nhờ tệp này
    await d.restart();
    if (old === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = old;
    let later = null; for (let i = 0; i < 10 && !(later > at); i++) later = await d.startedAt();
    assert.ok(later > at, "phải là tiến trình mới");
    assert.ok(mine.exitCode !== null || mine.signalCode !== null || !alive(mine.pid)); assert.ok(alive(other.pid));
    await assert.rejects(desktopApp("\\\\LpzKhongCo\\\\").restart());
  } finally {
    if (old === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = old;
    again = fs.existsSync(pids) ? fs.readFileSync(pids, "utf8").split("\n").filter(Boolean).map(Number) : [];
    for (const p of again) try { process.kill(p); } catch { /* đã tắt */ }
  }
});
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
