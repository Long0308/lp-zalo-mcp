import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { Accounts } from "../src/accounts.js";
import { Agents, CLI, foreign } from "../src/agents.js";
import { Clients } from "../src/clients.js";
import { accountDir, accountIds, newId } from "../src/places.js";
import { probe, Remotes } from "../src/remotes.js";
import { createServer } from "../src/server.js";
import { Session } from "../src/session.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lpz-acc-"));
const open = new Set();
after(() => { for (const done of open) done(); fs.rmSync(dir, { recursive: true, force: true }); });

const api = (uid, name) => ({ listener: Object.assign(new EventEmitter(), { start() {}, stop() { this.stopped = true; }, requestOldMessages() {} }), getOwnId: () => uid, fetchAccountInfo: async () => ({ profile: { userId: uid, displayName: name } }), logout: async () => ({ status: true }),
  sendMessage: async () => ({ message: { msgId: 1 }, attachment: [] }), getContext: () => ({ loginInfo: {} }) });

async function boot(name) {
  const home = path.join(dir, name), user = path.join(home, "user");
  fs.mkdirSync(path.join(user, ".cursor"), { recursive: true });
  const accounts = new Accounts({ home, agents: { user, customHome: false } }), { keys } = accounts.get("");
  const owner = keys.add({ name: "chủ", levels: ["owner", "read"] });
  const remotes = new Remotes({ find: () => [{ id: "tro-ly@may-kia", name: "tro-ly", host: "may-kia", apps: ["Cursor"], run: { command: "bi-mat", args: ["KHOA=zmk_bimat"] } }], test: async () => ({ at: 1, ms: 5, ok: true, account: "Trợ lý", version: "0.6.1", sends: false }) });
  const server = createServer({ accounts, remotes });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  const done = () => { open.delete(done); for (const a of accounts.all()) { a.core.schedules?.stop(); a.core.archive.close(); } server.closeAllConnections(); server.close(); };
  open.add(done);
  const port = server.address().port;
  const http = async (method, p, secret, body, headers = {}) => { const x = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { authorization: `Bearer ${secret}`, ...headers }, body: body && JSON.stringify(body) }); return { status: x.status, body: await x.json() }; };
  return { home, user, accounts, keys, owner: owner.secret, http, port, done };
}
const as = (id) => ({ "x-lp-account": id });

test("mã tài khoản: từ tên tiếng Việt, không trùng, không thoát ra ngoài thư mục", () => {
  assert.equal(newId("Bán hàng Đà Nẵng", [""]), "ban-hang-da-nang");
  assert.equal(newId("Bán hàng", ["ban-hang"]), "ban-hang-2");
  assert.equal(newId("???", []), "tai-khoan"); assert.equal(newId("Con", []), "tk-con");
  for (const bad of ["../x", "a/b", "A", "..", "-a", "a".repeat(31)]) assert.throws(() => accountDir(dir, bad));
  assert.equal(accountDir(dir, ""), dir);
});

test("mỗi khoá chỉ vào đúng tài khoản của nó; chỉ khoá chủ chọn được tài khoản", async () => {
  const x = await boot("rieng");
  const made = await x.http("POST", "/v1/accounts", x.owner, { label: "  Bán \n hàng " });
  assert.deepEqual(made.body, { id: "ban-hang", label: "Bán hàng" });
  x.accounts.get("").core.setApi(api("111", "Chính")); x.accounts.get("ban-hang").core.setApi(api("222", "Phụ"));
  const a = x.keys.add({ name: "a", levels: ["read"] }).secret, b = x.accounts.get("ban-hang").keys.add({ name: "b", levels: ["read", "owner"] }).secret;
  const uid = async (...r) => (await x.http("GET", "/v1/account", ...r)).body.userId;
  assert.equal(await uid(a), "111"); assert.equal(await uid(b), "222");
  assert.equal(await uid(x.owner), "111"); assert.equal(await uid(x.owner, undefined, as("ban-hang")), "222");
  for (const [k, id] of [[a, "ban-hang"], [b, ""]]) { const r = await x.http("GET", "/v1/account", k, undefined, as(id)); assert.equal(r.status, 403); assert.equal(r.body.error.code, "account_not_allowed"); }
  assert.equal((await x.http("GET", "/v1/account", x.owner, undefined, as("khong-co"))).body.error.code, "account_not_found");
  for (const p of ["/v1/overview", "/v1/session", "/v1/accounts"]) assert.equal((await x.http("GET", p, b)).status, 403); // mức owner ở tài khoản thêm không có giá trị
  for (const p of ["/v1/accounts", "/v1/remotes/tro-ly%40may-kia/check"]) assert.equal((await x.http("POST", p, a, { label: "x" })).status, 403);
  assert.equal((await x.http("POST", "/v1/remotes/tro-ly%40may-kia/check", x.owner)).body.account, "Trợ lý");
  assert.equal((await x.http("POST", "/v1/remotes/la/check", x.owner)).status, 404);
  // quyền đọc của tài khoản này không lan sang tài khoản kia
  const agent = x.accounts.get("ban-hang").keys.list().find((k) => k.name === "agent trên máy này");
  assert.equal((await x.http("PUT", `/v1/keys/${agent.id}/read-threads/2000000001`, x.owner)).status, 404);
  assert.equal((await x.http("PUT", `/v1/keys/${agent.id}/read-threads/2000000001`, x.owner, undefined, as("ban-hang"))).status, 200);
  const o = (await x.http("GET", "/v1/overview", x.owner, undefined, as("ban-hang"))).body;
  assert.equal(o.account, "ban-hang"); assert.deepEqual(o.accounts.map((r) => [r.id, r.places]), [["", 0], ["ban-hang", 1]]);
  assert.ok(!JSON.stringify(o).includes("bimat") && !JSON.stringify(o).includes("bi-mat")); // dòng lệnh của cổng máy khác có khoá
  assert.equal((await x.http("GET", "/v1/functions", a)).body.account.label, "Tài khoản chính");
  x.done();
});

test("tạo khoá trên trang: có hạn, chưa vào được đâu, chỉ thuộc tài khoản đang chọn, thu hồi là chết", async () => {
  const x = await boot("khoa"); await x.http("POST", "/v1/accounts", x.owner, { label: "Phụ" });
  const make = (body, h) => x.http("POST", "/v1/keys", x.owner, body, h);
  for (const bad of [{ name: "", days: 7 }, { name: "a" }, { name: "a", days: 366 }, { name: "a", days: 0 }, { name: "a", days: "7" }, { name: "Agent trên máy này", days: 7 }]) assert.equal((await make(bad)).status, 400);
  const { body: k } = await make({ name: "CDE", days: 30, levels: ["owner"], threads: null }, as("phu"));
  assert.ok(Math.abs(Date.parse(k.expiresAt) - Date.now() - 30 * 864e5) < 60_000);
  const [row] = x.accounts.get("phu").keys.list().filter((r) => r.id === k.id);
  assert.deepEqual([row.levels, row.readThreads], [["read"], []]); assert.ok(!x.keys.list().some((r) => r.id === k.id)); // không nâng mức được từ thân yêu cầu
  x.accounts.get("phu").core.setApi(api("222", "Phụ"));
  assert.equal((await x.http("GET", "/v1/account", k.secret)).body.userId, "222");
  assert.equal((await x.http("GET", "/v1/threads/2000000001/messages", k.secret)).body.error.code, "read_not_allowed");
  assert.equal((await x.http("POST", "/v1/keys", k.secret, { name: "b", days: 7 })).status, 403);
  assert.ok(!JSON.stringify((await x.http("GET", "/v1/overview", x.owner, undefined, as("phu"))).body).includes(k.secret));
  await x.http("DELETE", `/v1/keys/${k.id}`, x.owner, undefined, as("phu")); assert.equal((await x.http("GET", "/v1/account", k.secret)).status, 401);
  x.done();
});

test("thêm: tên trống, trùng, quá số lượng đều bị từ chối; khởi động lại vẫn còn", async () => {
  const x = await boot("them"), add = (label) => x.http("POST", "/v1/accounts", x.owner, { label });
  for (const bad of ["", "   ", 5, undefined]) assert.equal((await add(bad)).status, 400);
  assert.equal((await add("Một")).status, 200); assert.equal((await add("MỘT")).body.error.code, "label_taken");
  for (const n of ["Hai", "Ba", "Bốn"]) assert.equal((await add(n)).status, 200);
  assert.equal((await add("Năm")).body.error.code, "too_many_accounts");
  x.done();
  assert.deepEqual(new Accounts({ home: x.home }).list().map((a) => a.label), ["Tài khoản chính", "Ba", "Bốn", "Hai", "Một"]);
});

test("bỏ: xoá đúng thư mục của tài khoản đó, khoá chết ngay, mục khác trong ứng dụng AI giữ nguyên", async () => {
  const x = await boot("bo");
  await x.http("POST", "/v1/accounts", x.owner, { label: "Phụ" });
  const file = path.join(x.user, ".cursor", "mcp.json"), at = x.accounts.get("phu"), k = at.keys.add({ name: "k", levels: ["read"] }).secret;
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { khac: { command: "x" } } }));
  await x.http("PUT", "/v1/agents/cursor", x.owner); await x.http("PUT", "/v1/agents/cursor", x.owner, undefined, as("phu"));
  const m = JSON.parse(fs.readFileSync(file, "utf8")).mcpServers;
  assert.deepEqual(m["zalo-phu"].args, [CLI, "mcp", "--account", "phu"]); assert.deepEqual(m.zalo.args, [CLI, "mcp"]);
  const names = async (h) => (await x.http("GET", "/v1/overview", x.owner, undefined, h)).body.agents.find((a) => a.id === "cursor").names;
  assert.deepEqual(await names(), ["zalo"]); assert.deepEqual(await names(as("phu")), ["zalo-phu"]);
  fs.writeFileSync(path.join(x.home, "session.enc"), "giu");
  assert.equal((await x.http("DELETE", "/v1/accounts/", x.owner)).status, 404); // không bỏ được tài khoản chính
  assert.equal((await x.http("DELETE", "/v1/accounts/phu", x.owner)).body.done, true);
  assert.equal(fs.existsSync(accountDir(x.home, "phu")), false); assert.equal(fs.readFileSync(path.join(x.home, "session.enc"), "utf8"), "giu");
  assert.equal((await x.http("GET", "/v1/account", k)).status, 401);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, "utf8")).mcpServers), ["khac", "zalo"]);
  new Agents({ home: x.home, account: null, user: x.user, customHome: false }); assert.deepEqual(accountIds(x.home), []);
  x.done();
});

test("bỏ rồi thêm lại cùng tên khi đang xoá: tài khoản mới có chỗ riêng, khoá cũ không sống lại", async () => {
  const x = await boot("lai");
  await x.http("POST", "/v1/accounts", x.owner, { label: "Phụ" });
  const at = x.accounts.get("phu"), old = at.keys.add({ name: "k", levels: ["read"] }).secret, real = at.session.logout.bind(at.session);
  let go; at.session.logout = async (o) => { await new Promise((r) => { go = r; }); return real(o); };
  const gone = x.http("DELETE", "/v1/accounts/phu", x.owner); while (!go) await new Promise((r) => { setTimeout(r, 5); });
  const { body: again } = await x.http("POST", "/v1/accounts", x.owner, { label: "Phụ" });
  assert.equal(again.id, "phu-2"); go(); assert.equal((await gone).body.done, true);
  assert.deepEqual(accountIds(x.home), ["phu-2"]); assert.equal((await x.http("GET", "/v1/functions", old)).status, 401);
  assert.ok(fs.existsSync(path.join(accountDir(x.home, "phu-2"), "read.key")));
  x.done();
});

test("quét xong đúng lúc bỏ tài khoản: không để lại phiên không ai quản", async () => {
  const home = path.join(dir, "muon"); fs.mkdirSync(home);
  const acc = new Accounts({ home, agents: { user: home } }), { id } = acc.create("Phụ"), s = acc.get(id).session, a = api("333", "Muộn");
  let out = 0, started = 0, finish; a.logout = async () => { out++; }; a.listener.start = () => { started++; };
  const { Zalo } = await import("zca-js"), real = Zalo.prototype.loginQR;
  Zalo.prototype.loginQR = (_, cb) => { cb({ type: 4, data: { cookie: [], imei: "i", userAgent: "u" }, actions: null }); return new Promise((r) => { finish = () => r(a); }); };
  try {
    s.startPairing(); await acc.remove(id); finish(); await new Promise((r) => { setTimeout(r, 30); });
    assert.equal(out, 1); assert.equal(started, 0); assert.equal(s.state, "unpaired"); assert.deepEqual(accountIds(home), []);
  } finally { Zalo.prototype.loginQR = real; for (const x of acc.all()) x.core.archive.close(); }
});

test("lệnh không hỗ trợ --account thì từ chối, không đụng nhầm tài khoản chính", async () => {
  for (const args of [["history", "off"], ["uninstall", "--purge"], ["sync"], ["status"]]) {
    const p = spawn(process.execPath, [CLI, ...args, "--account", "phu"], { env: { ...process.env, LP_ZALO_HOME: path.join(dir, "khong-co") } }); let err = "";
    p.stderr.on("data", (c) => { err += c; });
    assert.equal(await new Promise((r) => { p.on("close", r); }), 1); assert.match(err, /không nhận --account/);
  }
});

test("quét QR trùng tài khoản: phiên mới thay phiên cũ ở mục đang giữ, không thành hai phiên", async () => {
  const home = path.join(dir, "trung"); fs.mkdirSync(home);
  let next;
  class Fake extends Session { connect() { return next; } }
  const acc = new Accounts({ home, makeSession: (c) => new Fake(c), agents: { user: home } });
  const { id } = acc.create("Phụ"), main = acc.get("").session, two = acc.get(id).session, creds = { cookie: [], imei: "i", userAgent: "u" };
  const { Zalo } = await import("zca-js"), real = Zalo.prototype.loginQR, first = api("111", "Long"), again = api("111", "Long"), other = api("222", "Khác");
  const pair = async (s, a) => { Zalo.prototype.loginQR = async (_, cb) => { cb({ type: 4, data: creds, actions: null }); return a; }; s.startPairing(); for (let i = 0; i < 200 && s.state === "requesting_qr"; i++) await new Promise((r) => { setTimeout(r, 10); }); };
  try {
    await pair(main, first); assert.equal(main.state, "connected"); assert.equal(main.uid, "111");
    await pair(two, again);
    assert.equal(two.state, "unpaired"); assert.match(two.message, /đã có ở “Tài khoản chính”/); assert.equal(two.uid, null);
    assert.equal(main.state, "connected"); assert.equal(first.listener.stopped, true); assert.equal(acc.get("").core.api, again);
    await pair(two, other);
    assert.equal(two.state, "connected"); assert.equal(two.uid, "222"); assert.equal(main.uid, "111");
  } finally { Zalo.prototype.loginQR = real; for (const a of acc.all()) { a.core.schedules?.stop(); a.core.archive.close(); } }
});

test("ai đang dùng: tên tự khai được làm sạch, hỏi định kỳ không tính là gọi, ngừng hỏi là đã ngắt", () => {
  const c = new Clients(), key = { id: "k1", name: "agent" }, h = `12345678-aa;${encodeURIComponent("Claude Code\u0007")}`;
  c.seen({ header: h, key, account: "", via: "MCP", call: false }, 1000);
  assert.deepEqual(c.list(1000), [{ app: "Claude Code", keyName: "agent", account: "", via: "MCP", used: null, active: true, own: true }]);
  c.seen({ header: h, key, account: "", via: "MCP", call: true }, 2000); c.seen({ header: h, key, account: "", via: "MCP", call: false }, 9000);
  assert.equal(c.list(9000)[0].used, 2000); assert.equal(c.list(40_000)[0].active, false);
  c.seen({ header: "%%%", key, account: "", via: "REST", call: true }, 40_000); assert.equal(c.list(40_000)[0].app, null);
  for (let i = 0; i < 300; i++) c.seen({ header: `aaaaaaaa${i};x`, key, account: "", via: "MCP", call: true }, 50_000);
  assert.ok(c.list(50_000).length <= 101);
});

test("cổng ở máy khác: tìm ra trong cấu hình, không nhận nhầm mục của máy này, thử bằng đúng lệnh đã khai", async () => {
  const user = path.join(dir, "xa"), f = path.join(user, ".cursor", "mcp.json"); fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ mcpServers: { zalo: { command: "boc.exe", args: ["C:\\G\\ssh.exe", "-p", "22", "ai@may-kia", "LP_ZALO_KEY=zmk_x node ~/lp-zalo-mcp/src/cli.js mcp"] }, nha: { command: process.execPath, args: [CLI, "mcp"] }, khac: { command: "x" }, tay: { command: "cmd", args: ["/c", "lp-zalo-mcp", "mcp"] }, hong: null, hong2: { command: "ssh", args: 5 }, hong3: { command: "ssh", args: [null, "lp-zalo-mcp"] } } }));
  fs.mkdirSync(path.join(user, ".codex")); fs.writeFileSync(path.join(user, ".codex", "config.toml"), `[mcp_servers.zalo]\ncommand = "boc.exe"\nargs = [\n  "x]\\"y",\n  "ssh",\n  "ai@may-kia",\n  "node ~/lp-zalo-mcp/src/cli.js mcp",\n]\n[mcp_servers.la]\nurl = "http://x"\n`);
  const found = foreign({ user, vars: {} });
  assert.ok(!found.some((r) => ["nha", "tay", "hong", "hong2", "hong3"].includes(r.name)));
  assert.deepEqual(found.filter((r) => r.host === "may-kia").map( // máy chạy kiểm có thể có sẵn ứng dụng AI thật
({ name, host, apps }) => ({ name, host, apps })), [{ name: "zalo", host: "may-kia", apps: ["Codex", "Cursor"] }]);
  const fake = (body) => ({ command: process.execPath, args: ["-e", body] });
  const talk = `let b="";process.stdin.on("data",c=>{b+=c;const l=b.split("\\n");b=l.pop();for(const x of l){const m=JSON.parse(x);if(!m.id)continue;const r={1:{serverInfo:{version:"0.6.1"}},2:{tools:[{name:"list_groups"}]},3:{content:[{type:"text",text:'{"displayName":"Trợ lý"}'}]}}[m.id];console.log(JSON.stringify({jsonrpc:"2.0",id:m.id,result:r}))}})`;
  const good = await probe(fake(talk)); assert.equal(good.ok, true); assert.equal(good.account, "Trợ lý"); assert.equal(good.sends, false);
  assert.match((await probe(fake("process.exit(0)"))).message, /bị đóng/); assert.match((await probe({ command: "khong-co-lenh-nay" })).message, /Không chạy được/);
  assert.match((await probe(fake("setInterval(()=>{},1e3)"), 400)).message, /Không trả lời/);
});

test("lệnh mcp --account nối đúng tài khoản và hiện tên ứng dụng trên trang quản lý", async () => {
  const x = await boot("lenh");
  await x.http("POST", "/v1/accounts", x.owner, { label: "Phụ" });
  x.accounts.get("").core.setApi(api("111", "Chính")); x.accounts.get("phu").core.setApi(api("222", "Phụ"));
  fs.writeFileSync(path.join(x.home, "owner.key"), x.owner); fs.writeFileSync(path.join(x.home, "config.json"), JSON.stringify({ port: x.port }));
  const run = (...a) => spawn(process.execPath, [CLI, "mcp", ...a], { env: { ...process.env, LP_ZALO_HOME: x.home, LP_ZALO_URL: "", LP_ZALO_KEY: "", LP_ZALO_KEY_FILE: "" }, stdio: ["pipe", "pipe", "pipe"] });
  const p = run("--account", "phu"); let out = "";
  try {
    p.stdout.on("data", (c) => { out += c; });
    const say = (o) => p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...o })}\n`), wait = async (id) => { for (let i = 0; i < 300; i++) { const l = out.split("\n").find((t) => t.includes(`"id":${id}`)); if (l) return JSON.parse(l); await new Promise((r) => { setTimeout(r, 50); }); } throw new Error("không trả lời"); };
    say({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "ung-dung-thu", version: "1" } } }); await wait(1); say({ method: "notifications/initialized" });
    say({ id: 2, method: "tools/call", params: { name: "get_account", arguments: {} } });
    assert.equal(JSON.parse((await wait(2)).result.content[0].text).userId, "222");
    const [c] = (await x.http("GET", "/v1/overview", x.owner)).body.clients.filter((r) => r.app);
    assert.equal(c.app, "ung-dung-thu"); assert.equal(c.account, "phu"); assert.equal(c.active, true); assert.ok(c.used);
  } finally { p.kill(); }
  const bad = run("--account", "../x"); let err = ""; bad.stderr.on("data", (c) => { err += c; });
  assert.equal(await new Promise((r) => { bad.on("exit", r); }), 1); assert.match(err, /Không có tài khoản/);
  x.done();
});
