import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { FILE, render } from "../scripts/chuc-nang.mjs";
import * as zip from "../scripts/skill-zip.mjs";
import { Agents, CLI } from "../src/agents.js";
import { Core } from "../src/core.js";
import { Keys } from "../src/keys.js";
import { nextRun, Schedules } from "../src/schedules.js";
import { createServer } from "../src/server.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lpz-manage-"));
const open = new Set(); // ca hỏng giữa chừng cũng phải đóng máy chủ, không thì tệp kiểm treo
after(() => { for (const done of open) done(); fs.rmSync(dir, { recursive: true, force: true }); });
const G = "2000000001", G2 = "2000000002", U = "1000000002";
const vn = (s) => Date.parse(`${s}+07:00`);

function boot(name, { user = path.join(dir, name, "user") } = {}) {
  const home = path.join(dir, name);
  fs.mkdirSync(user, { recursive: true });
  const sent = [];
  const core = new Core({ dataDir: home, gapMs: [0, 0], perMinute: 1000 });
  core.setApi({ listener: new EventEmitter(), sendMessage: async (c, to, type) => { sent.push({ ...c, to, type }); return { message: { msgId: 9000000001 }, attachment: [] }; }, createReminder: async (o) => o });
  const keys = new Keys(home);
  core.startSchedules(keys);
  const owner = keys.add({ name: "chủ", levels: ["owner", "read"] }), agent = keys.add({ name: "agent", levels: ["read"] });
  const server = createServer({ core, keys, session: { status: () => ({ state: "connected" }) }, agents: new Agents({ home, user, customHome: false }) });
  const done = () => { open.delete(done); core.schedules.stop(); server.closeAllConnections(); server.close(); };
  open.add(done);
  return new Promise((r) => { server.listen(0, "127.0.0.1", () => r({ core, keys, owner, agent, sent, user, done,
    http: async (method, p, key, body) => {
      const x = await fetch(`http://127.0.0.1:${server.address().port}${p}`, { method, headers: { authorization: `Bearer ${key.secret}` }, body: body && JSON.stringify(body) });
      return { status: x.status, body: await x.json() };
    } })); });
}

test("giờ lượt kế: đúng giờ Việt Nam, đúng thứ, qua nửa đêm và Chủ nhật", () => {
  const thu5 = vn("2026-12-24T16:00:00"); // 24/12/2026 là thứ Năm
  assert.equal(nextRun({ time: "16:30", days: [1, 2, 3, 4, 5] }, thu5), vn("2026-12-24T16:30:00"));
  assert.equal(nextRun({ time: "16:00", days: [4] }, thu5), vn("2026-12-31T16:00:00")); // đúng giờ rồi thì sang tuần
  assert.equal(nextRun({ time: "00:10", days: [7] }, vn("2026-12-26T23:59:00")), vn("2026-12-27T00:10:00"));
  assert.equal(nextRun({ time: "06:30", days: [5] }, vn("2026-12-25T00:05:00")), vn("2026-12-25T06:30:00")); // UTC còn là ngày 24
  assert.equal(nextRun({ at: thu5 }, thu5), null);
});

test("lịch: gửi một lần mỗi lượt, trễ quá thì bỏ, lỗi không rõ thì không gửi lại, chưa nối thì chờ", async () => {
  const file = path.join(dir, "s.json"), t0 = vn("2026-12-24T16:00:00"), min = 60_000;
  const s = new Schedules(file);
  s.add({ threadId: G, text: "x", time: "16:30", days: [1, 2, 3, 4, 5, 6, 7], keyId: "k" }, t0);
  let n = 0, fail = null;
  const send = async () => { if (fail) throw fail; n++; };
  await s.tick(send, t0 + 29 * min); assert.equal(n, 0);
  fail = Object.assign(new Error(), { status: 503, code: "not_paired" });
  await s.tick(send, t0 + 30 * min); assert.equal(s.list()[0].last.result, "not_paired");
  fail = null;
  await Promise.all([s.tick(send, t0 + 31 * min), s.tick(send, t0 + 31 * min)]);
  await s.tick(send, t0 + 32 * min);
  assert.equal(n, 1);
  assert.equal(s.list()[0].nextAt, "2026-12-25T16:30:00+07:00");
  fail = Object.assign(new Error(), { status: 504, code: "zalo_timeout" });
  await s.tick(send, vn("2026-12-25T16:30:00")); fail = null;
  await s.tick(send, vn("2026-12-25T16:31:00")); assert.equal(n, 1);
  const again = new Schedules(file); // khởi động lại sau khi máy tắt qua giờ
  await again.tick(send, vn("2026-12-26T16:50:00"));
  assert.equal(n, 1);
  assert.equal(again.list()[0].last.result, "missed");
  await again.tick(send, vn("2026-12-29T16:35:00")); // tắt máy hai ngày, hôm nay chỉ trễ 5 phút: vẫn nhắc
  assert.equal(n, 2);
  assert.equal(again.list()[0].last.time, "2026-12-29T16:30:00+07:00");
  assert.equal(again.list()[0].nextAt, "2026-12-30T16:30:00+07:00");
  assert.throws(() => again.add({ threadId: G, text: "x", at: t0 }, t0 + 1), /đã qua/);
});

test("xoá lịch trong lúc lượt trước đang gửi thì lịch đó không gửi nữa", async () => {
  const s = new Schedules(path.join(dir, "d.json")), t = vn("2026-12-24T08:00:00");
  s.add({ threadId: G, text: "A", at: t }, t - 1); const b = s.add({ threadId: G, text: "B", at: t }, t - 1);
  const out = [];
  await s.tick(async (r) => { out.push(r.text); s.remove(b.id); }, t);
  assert.deepEqual(out, ["A"]);
});

test("khoá có mức quản lý: bỏ hội thoại cuối cùng là không ghi được vào đâu, không phải thành tự do; không tuồn chữ ra qua link", async () => {
  const b = await boot("adm");
  const k = b.keys.add({ name: "quản lý", levels: ["read", "admin"] });
  const rename = (g) => b.http("PATCH", `/v1/groups/${g}`, k, { name: "x", confirm: true });
  const grant = (threads) => b.http("PUT", `/v1/keys/${k.id}/send-threads`, b.owner, { threads });
  await grant([G]); assert.equal((await rename(G2)).body.error.code, "thread_not_allowed");
  await grant([]);
  for (const g of [G, G2]) assert.equal((await rename(g)).body.error.code, "thread_not_allowed");
  b.keys.setWriteThreads(b.agent.id, [G]);
  const names = (await b.http("GET", "/v1/functions", b.agent)).body.items.map((f) => f.name);
  assert.ok(!names.includes("preview_link") && !names.includes("check_link_safety"));
  b.done();
});

test("quyền đọc theo hội thoại: cổng tự chặn mọi đường đọc nội dung, tên và số lượng thì không", async () => {
  const b = await boot("doc"), id = b.agent.id;
  b.core.setApi({ listener: new EventEmitter(), getContext: () => ({ loginInfo: { send2me_id: "3000000001" } }), getUserInfo: async () => ({}), getGroupInfo: async () => ({ gridInfoMap: {} }), getAllFriends: async () => [], sendMessage: async () => ({ message: { msgId: 1 }, attachment: [] }) });
  for (const [t, msgId] of [[G, "5000000001"], [G2, "5000000002"]]) b.core.api.listener.emit("message", { type: 1, threadId: t, isSelf: false, data: { msgId, cliMsgId: "1", uidFrom: U, idTo: t, dName: "An", ts: String(Date.now()), msgType: "webchat", content: "họp giao ban" } });
  const get = async (p, k = b.agent) => { const r = await b.http("GET", p, k); return r.body.error?.code ?? r.body; };
  assert.equal((await get(`/v1/threads/${G}/messages`)).items.length, 1); // khoá tạo tay: vẫn đọc mọi nơi
  assert.ok(!("note" in await get("/v1/messages?q=hop")));
  b.keys.limitRead(id);

  const { FUNCTIONS } = await import("../src/functions.js");
  const reads = FUNCTIONS.filter((f) => f.level === "read" && f.method === "GET" && (f.params.threadId || f.params.groupId) && f.name !== "search_messages" && f.name !== "list_schedules");
  assert.ok(reads.length >= 15);
  for (const f of reads) assert.equal(await get(f.path.replace(/\{\w+\}/g, G)), "read_not_allowed", f.name);
  assert.equal(await get(`/v1/messages?q=hop&threadId=${G}`), "read_not_allowed");
  assert.equal(await get(`/v1/schedules?threadId=${G}`), "read_not_allowed");
  assert.equal(await get("/v1/documents"), "read_not_allowed");
  assert.deepEqual((await get("/v1/messages?q=hop")).items, []);
  assert.equal((await get("/v1/threads")).items.length, 2); // có những hội thoại nào thì thấy

  const put = (t, k = b.owner, m = "PUT") => b.http(m, `/v1/keys/${id}/read-threads/${t}`, k);
  assert.equal((await put(G, b.agent)).status, 403); // agent không tự cấp cho mình
  assert.deepEqual([(await put("..%2Fx")).status, (await put("")).status, (await b.http("PUT", `/v1/keys/${b.owner.id}/read-threads/${G}`, b.owner)).status], [400, 400, 404]);
  assert.equal((await put(G)).status, 200); await put(G);
  assert.deepEqual(b.keys.get(id).readThreads, [G]);
  assert.equal((await get(`/v1/threads/${G}/messages`)).items.length, 1);
  assert.equal(await get(`/v1/threads/${G2}/messages`), "read_not_allowed"); // nhóm khác thì vẫn phải hỏi
  const found = await get("/v1/messages?q=hop");
  assert.deepEqual(found.items.map((m) => m.threadId), [G]); assert.match(found.note, /1 nơi/);

  b.keys.setWriteThreads(id, [G2]); // cho gửi thì đọc được
  assert.equal((await get(`/v1/threads/${G2}/messages`)).items.length, 1);
  b.keys.setWriteThreads(id, []); assert.deepEqual(b.keys.get(id).readThreads, [G, G2]); // thôi gửi vẫn đọc
  b.keys.setWriteThreads(id, [G, G2]); await put(G2, b.owner, "DELETE");
  assert.deepEqual([b.keys.get(id).readThreads, b.keys.get(id).writeThreads, b.keys.get(id).levels], [[G], [G], ["read", "send"]]);
  await put(G, b.owner, "DELETE");
  assert.deepEqual([b.keys.get(id).readThreads, b.keys.get(id).writeThreads, b.keys.get(id).levels], [[], [], ["read"]]);
  await put(G); b.keys.clearThreads(); assert.deepEqual(b.keys.get(id).readThreads, []);

  const tay = b.keys.add({ name: "tay", levels: ["read"], threads: [G] });
  b.keys.limitRead(tay.id); assert.ok(!b.keys.get(tay.id).readThreads); assert.equal((await get(`/v1/threads/${G}/messages`, tay)).items.length, 1); // chủ đã tự giới hạn bằng --threads
  b.done();
});

test("quyền gửi theo hội thoại: chủ cấp thì gửi và @nhắc được đúng chỗ đó, bỏ thì lịch cũng ngừng", async () => {
  const b = await boot("q");
  const text = "@An nộp báo cáo nhé", body = { text, threadType: "group", mentions: [{ userId: U, name: "An" }] };
  const post = (g, x = body) => b.http("POST", `/v1/threads/${g}/messages`, b.agent, x);
  assert.equal((await post(G)).status, 403);
  assert.equal((await b.http("PUT", `/v1/keys/${b.agent.id}/send-threads`, b.agent, { threads: [G] })).status, 403); // agent không tự cấp cho mình
  assert.equal((await b.http("PUT", `/v1/keys/${b.agent.id}/send-threads`, b.owner, { threads: ["../x"] })).status, 400);
  assert.equal((await b.http("PUT", `/v1/keys/${b.owner.id}/send-threads`, b.owner, { threads: [G] })).status, 404);
  assert.equal((await b.http("PUT", `/v1/keys/${b.agent.id}/send-threads`, b.owner, { threads: [G] })).status, 200);
  assert.equal((await post(G)).status, 200);
  assert.deepEqual(b.sent[0].mentions, [{ pos: 0, uid: U, len: 3 }]);
  assert.equal((await post(G2)).body.error.code, "thread_not_allowed");
  assert.equal((await b.http("GET", `/v1/threads/${G2}/messages`, b.agent)).status, 200); // đọc thì vẫn mọi nơi
  const names = (await b.http("GET", "/v1/functions", b.agent)).body.items.map((f) => f.name);
  assert.ok(names.includes("list_friends") && names.includes("create_schedule") && !names.includes("add_document_note"));

  const plan = (g, x) => b.http("POST", `/v1/threads/${g}/schedules`, b.agent, { ...body, ...x });
  assert.equal((await plan(G2, { time: "16:30" })).status, 403);
  assert.equal((await plan(G, { time: "25:00" })).status, 400);
  assert.equal((await plan(G, { time: "16:30", at: "2099-01-01T08:00" })).status, 400);
  assert.equal((await plan(G, { time: "16:30", mentions: [{ userId: U, name: "Bình" }] })).body.error.code, "mention_not_in_text");
  const made = (await plan(G, { time: "16:30", weekdays: [5, 1, 1] })).body;
  assert.deepEqual(made.days, [1, 5]);
  assert.ok(!("keyId" in made));
  const row = { threadId: G, threadType: "group", text, mentions: body.mentions, keyId: b.agent.id };
  await b.core.sendScheduled(row, b.keys);
  assert.equal(b.sent.length, 2);
  assert.equal(b.sent[1].mentions[0].uid, U);
  await b.http("PUT", `/v1/keys/${b.agent.id}/send-threads`, b.owner, { threads: [] });
  await assert.rejects(b.core.sendScheduled(row, b.keys), { code: "level_not_allowed" });
  b.keys.revoke(b.agent.id);
  await assert.rejects(b.core.sendScheduled(row, b.keys), { code: "key_revoked" });
  assert.equal(b.sent.length, 2);
  assert.equal((await b.http("DELETE", `/v1/schedules/${made.id}`, b.owner)).status, 200);
  b.core.forget(); // đăng xuất: lịch của tài khoản cũ không được sống tiếp
  assert.ok(!fs.existsSync(path.join(dir, "q", "schedules.json")));
  b.done();
});

test("trang quản lý: chỉ khoá chủ đọc được, không lộ mã băm khoá; bản nhúng không có đường này", async () => {
  const b = await boot("o");
  assert.equal((await b.http("GET", "/v1/overview", b.agent)).status, 403);
  const r = await b.http("GET", "/v1/overview", b.owner);
  assert.equal(r.status, 200);
  assert.ok(!/hash|zmk_/.test(JSON.stringify(r.body)));
  assert.equal((await b.http("DELETE", `/v1/keys/${b.owner.id}`, b.owner)).status, 409);
  assert.equal((await b.http("DELETE", `/v1/keys/${b.agent.id}`, b.owner)).status, 200);
  assert.equal((await b.http("GET", "/v1/account", b.agent)).status, 401);
  b.done();
  const core = new Core({ dataDir: path.join(dir, "n") }), keys = new Keys(path.join(dir, "n")), k = keys.add({ name: "x", levels: ["owner", "read", "send"] });
  const s = createServer({ core, keys }); await new Promise((ok) => s.listen(0, "127.0.0.1", ok));
  const get = async (p) => (await fetch(`http://127.0.0.1:${s.address().port}${p}`, { headers: { authorization: `Bearer ${k.secret}` } }));
  assert.equal((await get("/v1/overview")).status, 404);
  assert.ok(!(await (await get("/v1/functions")).text()).includes("_schedule"));
  s.closeAllConnections(); s.close();
});

test("nối ứng dụng: thêm đúng mục, giữ mục khác, không đè tên người khác, không đụng tệp có ghi chú", async () => {
  const user = path.join(dir, "a b Người Dùng"), at = (...p) => path.join(user, ...p);
  const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
  const cursor = at(".cursor", "mcp.json"), gem = at(".gemini", "settings.json"), open = at(".config", "opencode", "opencode.json"), wind = at(".codeium", "windsurf", "mcp_config.json");
  put(cursor, '{\n    "mcpServers": { "khac": { "command": "a", "env": { "K": "giữ" } } },\n    "z": 1\n}');
  put(gem, '{"mcpServers":{"zalo":{"command":"ssh"}}}');
  put(open, "{}");
  put(wind, '{\n // ghi chú\n "mcpServers": {} }');
  const a = new Agents({ home: "/h", user, customHome: false });
  assert.ok((await a.connect("cursor")).ok);
  const j = JSON.parse(fs.readFileSync(cursor, "utf8"));
  assert.deepEqual(j.mcpServers.khac, { command: "a", env: { K: "giữ" } });
  assert.deepEqual(j.mcpServers.zalo, { command: process.execPath, args: [CLI, "mcp"] });
  assert.equal(j.z, 1);
  assert.ok(fs.existsSync(`${cursor}.bak-lp-zalo-mcp`) && fs.existsSync(at(".cursor", "skills", "lp-zalo-mcp", "SKILL.md")));
  assert.equal((await a.connect("gemini")).ok, false);
  assert.equal(fs.readFileSync(gem, "utf8"), '{"mcpServers":{"zalo":{"command":"ssh"}}}');
  assert.equal((await a.connect("windsurf")).ok, false);
  assert.match(fs.readFileSync(wind, "utf8"), /ghi chú/);
  await a.connect("opencode");
  assert.deepEqual(JSON.parse(fs.readFileSync(open, "utf8")).mcp.zalo.command, [process.execPath, CLI, "mcp"]);
  const st = Object.fromEntries(a.list().map((x) => [x.id, [x.state, x.skill]]));
  assert.deepEqual([st.cursor, st.gemini[0], st.windsurf[0], st.opencode[0]], [["connected", "current"], "name_taken", "unreadable", "connected"]);
  await a.disconnect("cursor"); await a.disconnect("gemini");
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(cursor, "utf8")).mcpServers), ["khac"]);
  assert.match(fs.readFileSync(gem, "utf8"), /ssh/);
});

test("nhận ra mục của mình trong cấu hình Codex, cả khi đường dẫn viết hai gạch chéo", () => {
  const user = path.join(dir, "cx"); fs.mkdirSync(path.join(user, ".codex"), { recursive: true });
  fs.writeFileSync(path.join(user, ".codex", "config.toml"), `[mcp_servers.zalo]\ncommand = "ssh"\n\n[mcp_servers.zalo-long]\ncommand = "node"\nargs = [${JSON.stringify(CLI)}, "mcp"]\n\n[mcp_servers.zalo-long.env]\nA = "1"\n`);
  const x = new Agents({ home: "/h", user, customHome: false }).list().find((a) => a.id === "codex");
  assert.deepEqual([x.state, x.names], ["connected", ["zalo-long"]]);
});

test("Claude Code và Codex đặt thư mục riêng: đọc đúng tệp ở đó, không ghi đè mục trùng tên, chép skill vào đó", async () => {
  const user = path.join(dir, "vars"), CLAUDE_CONFIG_DIR = path.join(user, "c rieng"), CODEX_HOME = path.join(user, "x rieng");
  for (const d of [CLAUDE_CONFIG_DIR, CODEX_HOME, path.join(user, ".codex")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(user, ".claude.json"), "{}"); fs.writeFileSync(path.join(user, ".codex", "config.toml"), "");
  fs.writeFileSync(path.join(CLAUDE_CONFIG_DIR, ".claude.json"), '{"mcpServers":{"zalo":{"command":"ssh"}}}');
  fs.writeFileSync(path.join(CODEX_HOME, "config.toml"), '[mcp_servers.zalo]\ncommand = "ssh"\n');
  const a = new Agents({ home: "/h", user, customHome: false, vars: { CLAUDE_CONFIG_DIR, CODEX_HOME } });
  assert.deepEqual(a.list().slice(0, 2).map((x) => [x.id, x.state]), [["claude", "name_taken"], ["codex", "name_taken"]]);
  for (const [id, d] of [["claude", CLAUDE_CONFIG_DIR], ["codex", CODEX_HOME]]) {
    assert.equal((await a.connect(id)).ok, false);
    assert.ok(fs.existsSync(path.join(d, "skills", "lp-zalo-mcp", "SKILL.md")));
  }
  assert.ok(!fs.existsSync(path.join(user, ".codex", "skills")));
});

test("không có lệnh claude, codex trong PATH: sửa thẳng tệp, giữ mục khác, gỡ sạch", async () => {
  const user = path.join(dir, "khong-lenh"), cj = path.join(user, ".claude.json"), ct = path.join(user, ".codex", "config.toml");
  fs.mkdirSync(path.dirname(ct), { recursive: true });
  const toml = 'model = "x"\n\n[mcp_servers.khac]\ncommand = "a"\n\n[mcp_servers.khac.env]\nK = "giữ"\n';
  fs.writeFileSync(cj, '{\n  "oauth": "giữ",\n  "mcpServers": { "khac": { "command": "a" } }\n}\n'); fs.writeFileSync(ct, toml);
  const a = new Agents({ home: 'C:\\Người "Dùng"', user, customHome: true, path: { PATH: dir } });
  const state = () => a.list().slice(0, 2).map((x) => [x.state, ...x.names]);
  for (const id of ["claude", "codex"]) assert.ok((await a.connect(id)).ok);
  assert.deepEqual(state(), [["connected", "zalo"], ["connected", "zalo"]]);
  const j = JSON.parse(fs.readFileSync(cj, "utf8"));
  assert.deepEqual([j.oauth, j.mcpServers.khac, j.mcpServers.zalo.args], ["giữ", { command: "a" }, [CLI, "mcp"]]);
  assert.ok(fs.readFileSync(ct, "utf8").startsWith(toml));
  if (process.env.LPZ_KEEP_TOML) fs.copyFileSync(ct, process.env.LPZ_KEEP_TOML);
  fs.appendFileSync(ct, '\n[mcp_servers.zalo.env]\nA = "1"\n\n[mcp_servers.zalo-khac]\ncommand = "b"\n');
  for (const id of ["claude", "codex"]) assert.ok((await a.disconnect(id)).ok);
  assert.deepEqual(state(), [["none"], ["none"]]);
  assert.equal(fs.readFileSync(ct, "utf8").replace(/\n+/g, "\n"), `${toml}[mcp_servers.zalo-khac]\ncommand = "b"\n`.replace(/\n+/g, "\n"));
});

test("Hermes: sửa đúng khối mcp_servers trong YAML, giữ ghi chú và mục khác, gỡ sạch; kiểu viết lạ thì không đụng", async () => {
  const HERMES_HOME = path.join(dir, "hermes"), f = path.join(HERMES_HOME, "config.yaml");
  fs.mkdirSync(HERMES_HOME, { recursive: true });
  const a = new Agents({ home: 'C:\\Người "Dùng"', user: path.join(dir, "h-user"), customHome: true, vars: { HERMES_HOME } });
  const me = () => a.list().find((x) => x.id === "hermes");
  const other = "  # ghi chú\n  khac:\n    command: npx\n    args:\n    - -y\n\n    env: {K: giữ}\n";
  for (const [name, before, after] of [
    ["có mục khác", `model: x\nmcp_servers:\n${other}\n# sau\ndisplay:\n  zalo: 1\n`],
    ["thụt 4, CRLF", "mcp_servers:   # chú thích\r\n    khac:\r\n        url: http://a\r\nz: 1\r\n"],
    ["chưa có khối", "model: x\n", "model: x\nmcp_servers: {}\n"],
    ["khối rỗng", "mcp_servers: {}\nz: 1\n"],
    ["tệp trống", "", "mcp_servers: {}\n"],
  ]) {
    fs.writeFileSync(f, before);
    assert.deepEqual([me().state, me().byHand], ["none", true], name);
    assert.ok((await a.connect("hermes")).ok, name);
    if (process.env.LPZ_KEEP) fs.copyFileSync(f, path.join(process.env.LPZ_KEEP, `${name}.yaml`));
    assert.deepEqual([me().state, me().names, me().skill], ["connected", ["zalo"], "current"], name);
    assert.ok((await a.disconnect("hermes")).ok, name);
    assert.equal(fs.readFileSync(f, "utf8"), after ?? before, name);
  }
  // Hermes tự ghi lại tệp theo kiểu của nó: danh sách xuống dòng, chuỗi dài bị ngắt
  fs.writeFileSync(f, `mcp_servers:\n  khac:\n    url: http://a\n  zalo-2:\n    args:\n    - ${CLI}\n    - mcp\n    command: node\nz: 1\n`);
  assert.deepEqual(me().names, ["zalo-2"]);
  await a.disconnect("hermes");
  assert.equal(fs.readFileSync(f, "utf8"), "mcp_servers:\n  khac:\n    url: http://a\nz: 1\n");
  for (const [text, state] of [["mcp_servers:\n  zalo:\n    command: ssh\n", "name_taken"], ["mcp_servers: {a: {url: b}}\n", "unreadable"], ["mcp_servers:\n- a\n", "none"]]) {
    fs.writeFileSync(f, text);
    if (state !== "none") { assert.equal(me().state, state); assert.equal((await a.connect("hermes")).ok, false); }
    if (state !== "none") assert.equal(fs.readFileSync(f, "utf8"), text);
  }
});

test("nhắc hẹn của Zalo lặp được; CHUC-NANG.md khớp sổ hàm", async () => {
  const b = await boot("r");
  b.keys.setWriteThreads(b.agent.id, [G]);
  const r = await b.http("POST", `/v1/threads/${G}/reminders`, b.agent, { threadType: "group", title: "Họp", startTime: 1798100000000, repeat: "weekly" });
  assert.equal(r.body.repeat, 2);
  b.done();
  assert.ok(fs.readFileSync(FILE, "utf8").replace(/\r\n/g, "\n") === render(), "chạy: node scripts/chuc-nang.mjs");
  assert.ok(fs.readFileSync(zip.FILE).equals(zip.render()), "chạy: node scripts/skill-zip.mjs");
});

test("mở trang quản lý bằng mã dùng một lần: khoá chủ không nằm trong địa chỉ", async () => {
  const b = await boot("ma-mo-trang");
  assert.equal((await b.http("POST", "/v1/page-codes", b.agent)).status, 403);
  const swap = (code) => b.http("POST", "/v1/page-tokens", { secret: "khong" }, { code });
  const { code } = (await b.http("POST", "/v1/page-codes", b.owner)).body;
  assert.equal((await b.http("GET", "/v1/overview", { secret: code })).status, 401); // mã chưa phải là phiên
  const page = { secret: (await swap(code)).body.token };
  assert.equal((await b.http("GET", "/v1/overview", page)).status, 200);
  for (const bad of [code, page.secret, b.owner.secret, "zmc_x", null, {}]) assert.equal((await swap(bad)).status, 401); // dùng lại hay đoán đều hỏng
  const late = (await b.http("POST", "/v1/page-codes", b.owner)).body.code, now = Date.now;
  try { Date.now = () => now() + 61_000; assert.equal((await swap(late)).status, 401); Date.now = () => now() + 13 * 3600_000; assert.equal((await b.http("GET", "/v1/overview", page)).status, 401); } finally { Date.now = now; }
  assert.equal((await b.http("GET", "/v1/overview", page)).status, 200);
  b.keys.revoke(b.owner.id);
  assert.equal((await b.http("GET", "/v1/overview", page)).status, 401); // thu hồi khoá chủ thì trang mất quyền theo
  b.done();
});
