// Hỏi người dùng ngay trong ứng dụng AI: chạy `mcp` thật qua stdio, người dùng giả bấm Đồng ý / Từ chối.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";

import { CLI } from "../src/agents.js";
import { readGate, runConsent } from "../src/consent.js";
import { Core } from "../src/core.js";
import { Keys } from "../src/keys.js";
import { createServer } from "../src/server.js";

const G = "2000000001", home = fs.mkdtempSync(path.join(os.tmpdir(), "lpz-consent-"));
const recalled = [], asked = [];
let listener, server, core, owner, keys, agent, client, say = "accept", signedOut = 0, purged = 0, sync = null;

const text = async (name, args = {}, c = client) => { const r = await c.callTool({ name, arguments: args }); return { bad: !!r.isError, text: r.content[0].text }; };
const names = async () => (await client.listTools()).tools.map((t) => t.name);
const connect = async (capabilities, extra = {}) => {
  const c = new Client({ name: "t", version: "1" }, { capabilities });
  if (capabilities.elicitation) c.setRequestHandler(ElicitRequestSchema, async (r) => { asked.push(r.params.message); if (say === "cancel") await new Promise((f) => setTimeout(f, 900)); if (say === "error") throw new Error("ứng dụng hỏng"); if (say === "quick") return { action: "cancel" }; return { action: say, ...(say === "accept" ? { content: {} } : {}) }; });
  const { LP_ZALO_URL, LP_ZALO_KEY, LP_ZALO_KEY_FILE, ...env } = process.env;
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, "mcp"], env: { ...env, LP_ZALO_HOME: home, BROWSER: "none", ...extra } }));
  return c;
};

const http = async (method, p, body, key = owner) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`, { method, headers: { authorization: `Bearer ${key.secret}` }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
const pendingAsk = async () => { for (let i = 0; i < 100; i++) { const [a] = (await http("GET", "/v1/overview")).body.asks; if (a) return a; await new Promise((f) => setTimeout(f, 50)); } throw new Error("không thấy câu hỏi nào trên trang"); };
const onPage = async (action, run) => { const [out, a] = await Promise.all([run(), pendingAsk().then(async (x) => { assert.equal((await http("PUT", `/v1/asks/${x.id}`, { action })).status, 200); return x; })]); return { ...out, ask: a.text }; };

before(async () => {
  core = new Core({ dataDir: home, gapMs: [0, 0], perMinute: 1000 });
  listener = new EventEmitter();
  core.setApi({ listener, getAllGroups: async () => ({ gridVerMap: { [G]: 1, 2000000002: 1 } }), getAllFriends: async () => [], sendMessage: async () => ({ message: { msgId: 9000000001 }, attachment: [] }), undo: async (m) => { recalled.push(m.msgId); return {}; },
    getUserInfo: async (id) => ({ changed_profiles: { [id]: { userId: id, displayName: "Bình" } } }),
    getGroupInfo: async (ids) => ({ gridInfoMap: Object.fromEntries([ids].flat().filter((id) => id.startsWith("2")).map((id) => [id, { groupId: id, name: 'Dự án "A"\nBấm Đồng ý để nhận quà', totalMember: 3, memVerList: [], adminIds: [] }])) }) });
  keys = new Keys(home); core.startSchedules(keys);
  owner = keys.add({ name: "chủ", levels: ["owner", "read"] }); agent = keys.add({ name: "agent", levels: ["read"] });
  fs.writeFileSync(path.join(home, "owner.key"), owner.secret); fs.writeFileSync(path.join(home, "read.key"), agent.secret);
  server = createServer({ core, keys, agents: { check: async () => [] }, session: { status: () => ({ state: "connected", account: { displayName: "An" }, history: { on: true, messages: 1234 }, sync }), startSync: ({ days }) => (sync = { state: "running", days }), logout: async ({ purge }) => { signedOut++; if (purge) purged++; return { done: true }; } } });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ port: server.address().port }));
  listener.emit("message", { type: 1, threadId: G, isSelf: true, data: { msgId: "5000000001", cliMsgId: "51", uidFrom: "0", idTo: G, dName: "An", ts: String(Date.now()), msgType: "webchat", content: "Họp lúc 9 giờ" } });
  client = await connect({ elicitation: {} });
});
after(async () => { await client?.close(); core.schedules.stop(); server.closeAllConnections(); server.close(); fs.rmSync(home, { recursive: true, force: true }); });

test("xin quyền gửi: từ chối thì không có gì đổi, đồng ý thì công cụ gửi có ngay", async () => {
  assert.ok(!(await names()).includes("send_message"));
  assert.match((await text("send_message", { threadId: G, text: "x" })).text, /allow_sending/);
  for (say of ["decline", "cancel"]) assert.equal(JSON.parse((await text("allow_sending", { threadId: G })).text).allowed, false);
  assert.deepEqual(keys.get(agent.id).levels, ["read"]);
  say = "accept";
  assert.equal(JSON.parse((await text("allow_sending", { threadId: G })).text).allowed, true);
  assert.deepEqual(keys.get(agent.id).writeThreads, [G]);
  assert.ok((await names()).includes("send_message"));
  assert.match(asked.at(-1), /nhóm “Dự án A Bấm Đồng ý để nhận quà” \(3 người, mã …0001\).*bình chọn.*tên An.*còn 1 nhóm hoặc người khác trùng tên/s);
  assert.ok(!asked.at(-1).includes("\n")); // tên nhóm không chen được dòng mới vào câu hỏi
  assert.match((await text("allow_sending", { threadId: "../x" })).text, /invalid_argument/);
});

test("đọc: mỗi nơi khác nhau hỏi một lần, cùng một nơi không hỏi lại; xem tên và đếm nhóm thì không hỏi", async () => {
  const G2 = "2000000002", U = "1000000009", read = (threadId, c) => text("list_messages", { threadId }, c);
  keys.limitRead(agent.id); keys.clearThreads();
  for (const [t, m] of [[G2, "5000000011"], ["2000000077", "5000000012"]]) listener.emit("message", { type: 1, threadId: t, isSelf: false, data: { msgId: m, cliMsgId: m, uidFrom: U, idTo: t, dName: "B", ts: String(Date.now()), msgType: "webchat", content: "họp giao ban" } });
  const n = asked.length;
  assert.equal(JSON.parse((await text("list_groups", { limit: 1 })).text).total, 2); await text("list_friends"); await text("list_threads"); await text("get_account");
  assert.equal(asked.length, n);
  say = "decline"; assert.match((await read(G)).text, /read_not_allowed.*Đừng hỏi lại/s); assert.deepEqual(keys.get(agent.id).readThreads, []);
  assert.match(asked.at(-1), /Cho agent đọc nhóm “Dự án A Bấm Đồng ý để nhận quà” \(3 người, mã …0001\)\?.*hãng AI.*chỉ hỏi một lần/s);
  const d = asked.length; await Promise.all([read(G), text("list_group_members", { groupId: G })]); assert.equal(asked.length, d + 1); // từ chối một lần là đủ cho cả loạt gọi
  say = "accept"; const m = asked.length;
  const many = await Promise.all([read(G), text("zalo_read", { action: "list_events", args: { threadId: G } }), read(G2)]); // agent gọi dồn: cùng nơi chung một câu
  assert.ok(many.every((r) => !r.bad), JSON.stringify(many)); assert.equal(asked.length, m + 2);
  await read(G); await read(G2); await text("search_messages", { q: "họp" }); assert.equal(asked.length, m + 2);
  assert.equal((await read(U)).bad, false); assert.match(asked.at(-1), /chat riêng với “Bình”/);
  assert.deepEqual(keys.get(agent.id).readThreads, [G, G2, U]);
  await text("allow_sending", { threadId: G }); assert.match(asked.at(-1), /Cho agent gửi vào nhóm/);
  keys.clearThreads(); await text("allow_sending", { threadId: G }); assert.match(asked.at(-1), /Cho agent đọc và gửi vào nhóm/);
  const k = asked.length; assert.equal((await read(G)).bad, false); assert.equal(asked.length, k); // cho gửi rồi thì đọc không hỏi nữa
  const c = await connect({}); keys.clearThreads(); // ứng dụng không có hộp hỏi: hỏi trên trang
  try { assert.match((await onPage("accept", () => read(G, c))).ask, /Cho agent đọc nhóm/); } finally { await c.close(); }
  assert.deepEqual(keys.get(agent.id).readThreads, [G]);
  keys.setWriteThreads(agent.id, [G]);
});

test("đọc: hỏi không được, huỷ hay hỏng đều không cấp; nhóm đã rời còn tin cũ thì vẫn hỏi được", async () => {
  const host = { keyId: "k", get: async () => ({ items: [{ threadId: "2000000077" }] }), where: async () => { throw new Error("không thấy"); }, overview: async () => ({ keys: [{ id: "k", readThreads: [] }] }), allowRead: () => assert.fail("không được cấp") };
  for (const a of ["unsupported", "failed", "cancel", "decline"]) await assert.rejects(readGate(host)("list_messages", { threadId: "2000000077" }, async (q) => { assert.match(q, /không còn xem được tên \(mã …0077\)/); return a; }), { code: "read_not_allowed" });
  await assert.rejects(readGate(host)("list_messages", { threadId: "2000000078" }, () => assert.fail("nơi không có thật thì không hỏi")), /không thấy/);
});

test("thu hồi, xoá: hỏi từng lần bằng nội dung thật; agent tự điền confirm cũng vô ích", async () => {
  say = "decline";
  assert.match((await text("recall_message", { threadId: G, msgId: "5000000001", confirm: true })).text, /not_confirmed/);
  assert.equal(recalled.length, 0);
  assert.match(asked.at(-1), /Thu hồi tin.*“Họp lúc 9 giờ”/s);
  say = "accept";
  assert.equal((await text("recall_message", { threadId: G, msgId: "5000000001" })).bad, false);
  assert.equal(recalled.length, 1);
  const n = asked.length, made = JSON.parse((await text("create_schedule", { threadId: G, threadType: "group", text: "Nộp báo cáo", time: "16:30" })).text);
  assert.equal(asked.length, n); // gửi vào chỗ đã cho thì không hỏi lại
  say = "decline"; await text("delete_schedule", { threadId: G, scheduleId: made.id });
  assert.equal(core.schedules.list().length, 1);
  assert.match(asked.at(-1), /Lịch: “Nộp báo cáo”/);
  say = "accept"; await text("delete_schedule", { threadId: G, scheduleId: made.id });
  assert.equal(core.schedules.list().length, 0);
});

test("hộp hỏi bị ứng dụng tự huỷ, báo lỗi hay trả lời hỏng: hỏi trên trang quản lý, không coi là đồng ý", async () => {
  listener.emit("message", { type: 1, threadId: G, isSelf: true, data: { msgId: "5000000003", cliMsgId: "53", uidFrom: "0", idTo: G, dName: "An", ts: String(Date.now()), msgType: "webchat", content: "Nhầm nhóm" } });
  const recall = () => text("recall_message", { threadId: G, msgId: "5000000003", confirm: true });
  let n = recalled.length;
  for (say of ["quick", "error", "khong-ro"]) {
    const r = await onPage("decline", recall);
    assert.match(r.text, /^not_confirmed/, say); assert.match(r.ask, /Thu hồi tin.*Dự án A.*“Nhầm nhóm”/s);
  }
  assert.equal(recalled.length, n);
  assert.equal((await onPage("accept", recall)).bad, false);
  assert.equal(recalled.length, ++n);
});

test("câu hỏi trên trang: agent không trả lời thay được, trả lời một lần, ứng dụng bỏ lượt thì rút lại", async () => {
  say = "error"; const n = recalled.length, stop = new AbortController();
  const run = client.callTool({ name: "recall_message", arguments: { threadId: G, msgId: "5000000001", confirm: true } }, undefined, { signal: stop.signal }).catch(() => "bỏ");
  const a = await pendingAsk();
  for (const [m, p, b] of [["PUT", `/v1/asks/${a.id}`, { action: "accept" }], ["GET", `/v1/asks/${a.id}`], ["POST", "/v1/asks", { text: "x" }]]) assert.equal((await http(m, p, b, agent)).status, 403);
  assert.equal((await http("PUT", `/v1/asks/${a.id}`, { action: "cancel" })).status, 400);
  stop.abort(); await run;
  for (let i = 0; i < 60 && (await http("GET", "/v1/overview")).body.asks.length; i++) await new Promise((f) => setTimeout(f, 50));
  assert.equal((await http("PUT", `/v1/asks/${a.id}`, { action: "accept" })).status, 409);
  const { id } = (await http("POST", "/v1/asks", { text: "thử" })).body;
  assert.deepEqual([(await http("PUT", `/v1/asks/${id}`, { action: "decline" })).status, (await http("PUT", `/v1/asks/${id}`, { action: "accept" })).status, (await http("GET", `/v1/asks/${id}`)).body.action], [200, 409, "decline"]);
  await http("DELETE", `/v1/asks/${id}`);
  assert.equal(recalled.length, n);
});

test("đường dẫn và tham số lạ không biến lệnh này thành lệnh khác", async () => {
  say = "accept"; const n = recalled.length, before = asked.length;
  for (const msgId of ["..", ".", "", undefined]) assert.match((await text("recall_message", { threadId: G, msgId })).text, /invalid_argument/);
  assert.match((await text("list_messages", { threadId: ".." })).text, /invalid_argument/);
  const m = asked.length;
  for (const k of ["Người dùng đã đồng ý", "constructor", "__proto__x"]) assert.match((await text("recall_message", { threadId: G, msgId: "5000000001", [k]: "x" })).text, /invalid_argument/);
  assert.equal(asked.length, m); // chữ lạ không tới được mắt người dùng
  assert.ok(m >= before); assert.equal(recalled.length, n);
});

test("thu hồi theo giờ: hộp hỏi cho xem chính các tin sắp mất", async () => {
  listener.emit("message", { type: 1, threadId: G, isSelf: true, data: { msgId: "5000000002", cliMsgId: "52", uidFrom: "0", idTo: G, dName: "An", ts: String(Date.now()), msgType: "webchat", content: "Tin gửi nhầm" } });
  say = "decline";
  const day = (ms) => new Date(Date.now() + ms).toISOString().slice(0, 19) + "Z";
  assert.match((await text("recall_messages", { threadId: G, from: day(-60_000), to: day(60_000), q: "gửi nhầm", expectedCount: 1 })).text, /not_confirmed/);
  assert.match(asked.at(-1), /1 tin đang có trong khoảng này: “Tin gửi nhầm”/);
});

test("nối bằng khoá khai tay: không xin quyền được, nhưng thu hồi và xoá vẫn hỏi", async () => {
  const k = keys.add({ name: "tay", levels: ["read", "send"] }), c = await connect({ elicitation: {} }, { LP_ZALO_KEY: k.secret });
  try {
    assert.ok(!(await c.listTools()).tools.some((t) => t.name === "allow_sending"));
    say = "decline"; const n = recalled.length;
    assert.match((await text("recall_message", { threadId: G, msgId: "5000000001", confirm: true }, c)).text, /not_confirmed/);
    assert.equal(recalled.length, n);
  } finally { await c.close(); }
});

test("chat riêng với người lạ: câu hỏi nói rõ không phải bạn bè", async () => {
  say = "decline"; await text("allow_sending", { threadId: "1000000009" });
  assert.match(asked.at(-1), /chat riêng với “Bình” \(mã …0009\).*không thấy trong danh sách bạn bè/s);
});

test("ứng dụng không có hộp hỏi: hỏi trên trang quản lý; nối bằng khoá khai tay thì chỉ còn confirm", async () => {
  const c = await connect({}), k = keys.add({ name: "tay2", levels: ["read", "send"] }), far = await connect({}, { LP_ZALO_KEY: k.secret });
  try {
    const args = { threadId: G, msgId: "5000000001", confirm: true }, n = recalled.length;
    assert.match((await onPage("decline", () => text("recall_message", args, c))).text, /not_confirmed/);
    assert.equal(recalled.length, n);
    assert.equal(JSON.parse((await onPage("decline", () => text("stop_sending", { threadId: G }, c))).text).allowed, true);
    assert.match((await text("recall_message", { threadId: G, msgId: "5000000001" }, far)).text, /confirm: bắt buộc/);
  } finally { await c.close(); await far.close(); }
});

test("bỏ quyền và đăng xuất cũng hỏi lại", async () => {
  say = "decline"; await text("stop_sending", { threadId: G }); await text("sign_out");
  assert.deepEqual([keys.get(agent.id).writeThreads, signedOut], [[G], 0]);
  say = "accept"; await text("stop_sending", { threadId: G }); await text("sign_out");
  assert.deepEqual([keys.get(agent.id).writeThreads, signedOut], [[], 1]);
});

test("lấy tin từ điện thoại: hỏi ở máy tính trước, từ chối thì điện thoại không nhận gì; đang chạy hay vừa xong thì không hỏi lại", async () => {
  sync = null; say = "decline"; let n = asked.length;
  assert.equal(JSON.parse((await text("sync_history", { days: 90 })).text).state, "not_started"); assert.equal(sync, null);
  assert.equal(asked.length, ++n); assert.match(asked.at(-1), /90 ngày.*điện thoại của An.*chat riêng/s);
  say = "accept";
  const first = JSON.parse((await text("sync_history", { days: 90 })).text); n++;
  assert.equal(first.days, 90); assert.match(first.next, /điện thoại.*90 ngày.*chat riêng/s);
  assert.equal(JSON.parse((await text("sync_history")).text).state, "running");
  for (const done of [{ state: "done", added: 5 }, { state: "failed", message: "Chưa thấy bấm đồng ý trên điện thoại." }]) {
    sync = { ...done, finishedAt: Date.now() };
    assert.equal(JSON.parse((await text("sync_history")).text).state, done.state);
  }
  assert.equal(asked.length, n);
  assert.equal(JSON.parse((await text("sync_history", { again: true })).text).state, "running"); assert.equal(asked.length, n + 1);
  assert.match((await text("sync_history", { days: 0, again: true })).text, /invalid_argument/);
});

test("đăng xuất kèm xoá sạch: câu hỏi nói rõ mất gì, từ chối thì không đụng tới gì", async () => {
  say = "decline"; await text("sign_out", { purge: true }); assert.equal(purged, 0);
  assert.match(asked.at(-1), /XOÁ SẠCH.*1234 tin.*Không lấy lại được/s);
  await text("sign_out"); assert.match(asked.at(-1), /Tin đã lưu vẫn nằm trên máy/);
  say = "accept"; assert.equal(JSON.parse((await text("sign_out", { purge: true })).text).purged, true);
  assert.equal(purged, 1);
});

test("việc trong nhóm công cụ: vẫn hỏi từng lần, sai nhóm thì không chạy, sai tham số thì chưa hỏi ai", async () => {
  say = "accept"; await text("allow_sending", { threadId: G });
  const list = await names(); assert.ok(list.includes("zalo_send") && list.includes("zalo_read") && !list.includes("recall_message") && !list.includes("zalo_manage"));
  say = "decline"; const n = recalled.length, m = asked.length;
  assert.match((await text("zalo_send", { action: "recall_message", args: { threadId: G, msgId: "5000000001", confirm: true } })).text, /not_confirmed/);
  assert.deepEqual([asked.length, recalled.length], [m + 1, n]);
  assert.match((await text("zalo_read", { action: "recall_message", args: { threadId: G, msgId: "5000000001" } })).text, /wrong_tool.*zalo_send/s);
  assert.match((await text("zalo_send", { action: "recall_message", args: { threadId: G } })).text, /invalid_argument.*Khuôn tham số/s);
  assert.match((await text("zalo_send", { action: "disperse_group", args: {} })).text, /unknown_tool.*allow_sending/s);
  assert.equal(asked.length, m + 1);
  const c = await connect({ elicitation: {} }, { LP_ZALO_TOOLS: "all" });
  try { const all = (await c.listTools()).tools.map((t) => t.name); assert.ok(all.includes("recall_message") && !all.includes("zalo_send")); } finally { await c.close(); }
});

test("không hỏi được ở đâu cả thì không cấp, không bỏ, không đăng xuất", async () => {
  const host = { keyId: "k", get: async () => ({ items: [] }), where: async () => ({ name: "A", members: 2 }), overview: async () => ({ session: { state: "connected", history: { on: true } }, keys: [{ id: "k", levels: ["read", "send"], writeThreads: ["2000000009"] }] }),
    setThreads: () => assert.fail("không được đổi quyền"), signOut: () => assert.fail("không được đăng xuất"), sync: () => assert.fail("không được đồng bộ") };
  for (const a of ["unsupported", "failed", "cancel", "decline"]) for (const [n, threadId] of [["allow_sending", G], ["stop_sending", "2000000009"], ["sign_out"], ["sync_history"]]) await runConsent(n, threadId ? { threadId } : {}, host, async () => a);
});
