import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { get as httpGet } from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ZaloApiError } from "zca-js";

import { Core } from "../src/core.js";
import { FUNCTIONS } from "../src/functions.js";
import { Keys } from "../src/keys.js";
import { createServer } from "../src/server.js";

const U = "1000000001", G = "2000000001", G2 = "2000000002", DOC = "3000000001";
const calls = [];
const rec = (name, ret) => async (...a) => { calls.push([name, ...a]); return typeof ret === "function" ? ret(...a) : ret; };
const listener = new EventEmitter();
const SETTING = { blockName: 1, signAdminMsg: 0, setTopicOnly: 0, enableMsgHistory: 1, joinAppr: 0, lockCreatePost: 0, lockCreatePoll: 0, lockSendMsg: 1, lockViewMember: 1 };
const group = (id) => ({ groupId: id, name: `Nhóm ${id}`, totalMember: 2, creatorId: U, adminIds: [], memVerList: [`${U}_1`, "1000000002_3"], setting: id === G ? { ...SETTING } : {} });
const api = {
  listener, getOwnId: () => U, getContext: () => ({ loginInfo: { send2me_id: DOC } }),
  fetchAccountInfo: rec("fetchAccountInfo", { profile: { userId: U, displayName: "Bot", phoneNumber: "0900000000" } }),
  getAllGroups: rec("getAllGroups", { gridVerMap: { [G]: "1", [G2]: "1" } }),
  getGroupInfo: rec("getGroupInfo", (id) => ({ gridInfoMap: Object.fromEntries([id].flat().filter((x) => x.startsWith("2")).map((x) => [x, group(x)])) })),
  getGroupMembersInfo: rec("getGroupMembersInfo", (ids) => ({ profiles: Object.fromEntries(ids.map((i) => [i, { id: i, displayName: `N${i}`, phoneNumber: "0900000000" }])) })),
  // 150 ghi chú đứng trước một bình chọn: bình chọn vẫn phải tìm ra
  getListBoard: rec("getListBoard", (o, id) => ({ items: id !== G ? [] : o.page <= 3 ? Array.from({ length: 50 }, () => ({ boardType: 1, data: { id: "n" } })) : [{ boardType: 3, data: { poll_id: 7, question: "Ngày?", options: [] } }] })),
  updateGroupSettings: rec("updateGroupSettings", ""), addUserToGroup: rec("addUserToGroup", (ids) => ({ errorMembers: ids.slice(1), error_data: {} })),
  reviewPendingMemberRequest: rec("reviewPendingMemberRequest", (p) => ({ [p.members[0]]: 0, [p.members[1]]: 170 })),
  getPollDetail: rec("getPollDetail", { poll_id: 7, question: "Ngày?", options: [{ option_id: 1, content: "A", votes: 1, voters: [U] }] }),
  sendMessage: rec("sendMessage", { message: { msgId: 9000000001 }, attachment: [] }),
  addReaction: rec("addReaction", { msgIds: ["1"] }), undo: rec("undo", { status: 0 }),
  forwardMessage: rec("forwardMessage", { success: [{}], fail: [] }), removeUserFromGroup: rec("removeUserFromGroup", { errorMembers: [] }),
  getGroupLinkDetail: rec("getGroupLinkDetail", { enabled: 1, link: "https://zalo.me/g/BIMAT" }), blockUser: rec("blockUser", ""),
  getListDevice: rec("getListDevice", { devices: { masterId: "BIMAT-1", encIdentity: "BIMAT-2", encSignature: "BIMAT-3", lastUpdateTs: 1, companions: [{ deviceName: "Chrome", imei: "IMEI-BIMAT", encKey: "BIMAT-4" }] } }),
  changeGroupName: rec("changeGroupName", async () => { throw new ZaloApiError("Không đủ quyền", 166); }),
};
const msg = (threadId, type, msgId, content, extra = {}) => listener.emit("message", { threadId, type, isSelf: extra.isSelf === true,
  data: { msgId, cliMsgId: `${msgId}9`, uidFrom: "1000000002", dName: "An", ts: extra.ts ?? "1766500000000", ttl: 0, msgType: extra.msgType ?? "webchat", content } });

let dir, server, base, keys, core, K;
const make = (o) => keys.add({ name: "t", ...o }).secret;
async function http(method, p, { key = K.all, body, headers } = {}) {
  const r = await fetch(base + p, { method, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json(), headers: r.headers };
}

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lpz-"));
  keys = new Keys(dir);
  core = new Core({ dataDir: dir, gapMs: [0, 0], perMinute: 1000, recallGapMs: 0 });
  core.setApi(api);
  server = createServer({ core, keys });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
  K = { all: make({ levels: ["read", "send", "admin"] }), read: make({ levels: ["read"] }), one: make({ levels: ["read", "send"], threads: [G] }), old: make({ levels: ["read"], days: -1 }) };
  msg(G, 1, "5000000001", "Xem https://a.vn/x nhé");
  msg(G, 1, "5000000002", { title: "bv.pdf", href: "https://f.zdn.vn/bv.pdf" }, { msgType: "share.file" });
  msg(G2, 1, "5000000003", "bí mật nhóm 2");
  msg(U, 0, "5000000004", "của tôi", { isSelf: true });
  msg(DOC, 0, "5000000005", { title: "hd.docx", href: "https://f.zdn.vn/hd.docx" }, { msgType: "share.file" });
});
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test("sổ hàm: tên và đường dẫn không trùng", () => {
  assert.equal(new Set(FUNCTIONS.map((f) => f.name)).size, FUNCTIONS.length);
  assert.equal(new Set(FUNCTIONS.map((f) => `${f.method} ${f.regex}`)).size, FUNCTIONS.length);
  for (const f of FUNCTIONS) for (const p of f.required) assert.ok(f.params[p], `${f.name}.${p}`);
});

test("khoá: thiếu, sai, hết hạn, thu hồi đều 401; tệp khoá không chứa khoá gốc", async () => {
  for (const key of [null, "zmk_sai", K.old]) assert.equal((await http("GET", "/v1/account", { key })).status, 401);
  const tmp = keys.add({ name: "x", levels: ["read"] });
  assert.equal((await http("GET", "/v1/account", { key: tmp.secret })).status, 200);
  keys.revoke(tmp.id);
  assert.equal((await http("GET", "/v1/account", { key: tmp.secret })).status, 401);
  assert.ok(!fs.readFileSync(path.join(dir, "keys.json"), "utf8").includes(K.all));
});

test("mức quyền: khoá đọc không gửi và không quản lý được", async () => {
  assert.equal((await http("POST", `/v1/threads/${G}/messages`, { key: K.read, body: { text: "x", threadType: "group" } })).status, 403);
  assert.equal((await http("DELETE", `/v1/groups/${G}/members/${U}?confirm=true`, { key: K.read })).status, 403);
});

test("phạm vi: khoá một nhóm không đọc, chuyển tiếp hay dò được nhóm khác", async () => {
  const o = { key: K.one };
  assert.equal((await http("GET", `/v1/threads/${G}/messages`, o)).status, 200);
  assert.equal((await http("GET", `/v1/threads/${G2}/messages`, o)).status, 403);
  assert.equal((await http("GET", "/v1/groups", o)).status, 403);
  assert.equal((await http("GET", "/v1/documents", o)).status, 403);
  assert.equal((await http("POST", `/v1/threads/${G}/messages/5000000001/forward`, { ...o, body: { toThreadIds: [G2], threadType: "group" } })).status, 403);
  assert.deepEqual((await http("GET", "/v1/threads", o)).body.items.map((t) => t.threadId), [G]);
});

test("bình chọn phải thuộc đúng nhóm trong đường dẫn", async () => {
  assert.equal((await http("GET", `/v1/groups/${G}/polls/7`)).body.options[0].voters[0], U);
  assert.equal((await http("GET", `/v1/groups/${G2}/polls/7`)).status, 404);
});

test("tham số: lạ, thiếu, sai dạng, sai phương thức", async () => {
  const p = `/v1/threads/${G}/messages`;
  for (const body of [{}, { text: "" }, { text: "x", la: 1 }, { text: "x", threadType: "kenh" }]) assert.equal((await http("POST", p, { body })).status, 400, JSON.stringify(body));
  assert.equal((await http("GET", "/v1/threads/abc/messages")).status, 400);
  assert.equal((await http("GET", `${p}?limit=9999`)).status, 400);
  const r = await http("PUT", p, { body: {} });
  assert.equal(r.status, 405);
  assert.match(r.headers.get("allow"), /GET/);
  assert.equal((await http("GET", "/v1/khong-co")).status, 404);
});

test("gửi tin: nhắc tên đúng vị trí, trích dẫn đủ khoá, chưa thấy hội thoại thì phải khai loại", async () => {
  calls.length = 0;
  const r = await http("POST", `/v1/threads/${G}/messages`, { body: { text: "👋 chào @An nhé", mentions: [{ userId: "1000000002", name: "An" }], replyToMsgId: "5000000001" } });
  assert.deepEqual(r.body, { msgIds: ["9000000001"] });
  const [, content, thread, type] = calls.find((c) => c[0] === "sendMessage");
  assert.deepEqual([thread, type, content.mentions], [G, 1, [{ pos: 8, uid: "1000000002", len: 3 }]]);
  assert.deepEqual([content.quote.msgId, content.quote.cliMsgId], ["5000000001", "50000000019"]);
  assert.equal((await http("POST", "/v1/threads/7777777777/messages", { body: { text: "x" } })).status, 400);
});

test("cảm xúc và thu hồi", async () => {
  calls.length = 0;
  assert.equal((await http("PUT", `/v1/threads/${G}/messages/5000000001/reaction`, { body: { icon: "HEART" } })).status, 200);
  assert.equal(calls[0][1], "/-heart");
  assert.equal((await http("DELETE", `/v1/threads/${G}/messages/5000000001/reaction`)).status, 200);
  assert.equal((await http("DELETE", `/v1/threads/${G}/messages/5000000001?confirm=true`)).status, 403);
  assert.equal((await http("DELETE", `/v1/threads/${U}/messages/5000000004`)).status, 400); // thiếu xác nhận
  assert.equal((await http("DELETE", `/v1/threads/${U}/messages/5000000004?confirm=true`)).status, 200);
  assert.equal((await http("PUT", `/v1/threads/${G}/messages/5999999999/reaction`, { body: { icon: "HEART" } })).status, 404);
});

test("thu hồi theo khoảng thời gian: đúng ngày, chỉ tin mình, phải khớp số đã xem", async () => {
  const at = (s) => String(Date.parse(`${s}+07:00`));
  const today = new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10), yest = new Date(Date.now() + 7 * 36e5 - 864e5).toISOString().slice(0, 10);
  const self = (id, t, text) => msg(G, 1, id, text, { isSelf: true, ts: at(t) });
  self("6000000001", `${yest}T15:50:00`, "hôm qua cùng giờ");
  self("6000000002", `${today}T15:39:59`, "sớm một giây");
  self("6000000003", `${today}T15:40:00`, "báo cáo A");
  self("6000000004", `${today}T16:00:30`, "báo cáo B");
  self("6000000005", `${today}T16:01:00`, "trễ");
  msg(G, 1, "6000000006", "của người khác", { ts: at(`${today}T15:45:00`) });
  const p = `/v1/threads/${G}`, r = { from: `${today}T15:40`, to: `${today}T16:00` };
  const seen = (await http("GET", `${p}/sent-messages?${new URLSearchParams(r)}`)).body;
  assert.deepEqual(seen.items.map((x) => x.msgId), ["6000000003", "6000000004"]);
  calls.length = 0;
  assert.equal((await http("POST", `${p}/recalls`, { body: { ...r, expectedCount: 2 } })).status, 400);
  assert.equal((await http("POST", `${p}/recalls`, { body: { ...r, expectedCount: 3, confirm: true } })).status, 409);
  assert.equal((await http("POST", `${p}/recalls`, { key: K.read, body: { ...r, expectedCount: 2, confirm: true } })).status, 403);
  assert.ok(!calls.some((c) => c[0] === "undo"));
  assert.deepEqual((await http("POST", `${p}/recalls`, { body: { ...r, expectedCount: 2, confirm: true } })).body, { done: ["6000000003", "6000000004"], failed: [] });
  assert.deepEqual(calls.filter((c) => c[0] === "undo").map((c) => c[1].cliMsgId), ["60000000039", "60000000049"]);
  assert.equal((await http("POST", `${p}/recalls`, { body: { ...r, expectedCount: 2, confirm: true } })).status, 404);
  // khởi động lại vẫn còn khoá, và sổ không chứa nội dung tin
  const again = new Core({ dataDir: dir });
  assert.ok(again.sent.get(G, "6000000002") && !again.sent.get(G, "6000000003"));
  assert.ok(!fs.readFileSync(path.join(dir, "sent.jsonl"), "utf8").includes("báo cáo"));
});

test("người gửi thu hồi thì cổng xoá nội dung khỏi sổ", async () => {
  msg(G2, 1, "5000000009", "lỡ gửi");
  listener.emit("undo", { threadId: G2, isGroup: true, data: { uidFrom: "1000000002", content: { globalMsgId: 5000000009 } } });
  assert.ok(!JSON.stringify((await http("GET", `/v1/threads/${G2}/messages`)).body).includes("lỡ gửi"));
});

test("tệp và link; My Documents", async () => {
  assert.deepEqual((await http("GET", `/v1/threads/${G}/attachments`)).body.items.map((x) => [x.kind, x.url]), [["file", "https://f.zdn.vn/bv.pdf"], ["link", "https://a.vn/x"]]);
  assert.equal((await http("GET", "/v1/documents?kind=file")).body.items[0].name, "hd.docx");
});

test("gửi tệp: base64 được, ra ngoài thư mục gửi thì không", async () => {
  calls.length = 0;
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAYAAAC56t6BAAAAAXNSR0IArs4c6QAAAABJRU5ErkJggg==", "base64");
  assert.equal((await http("POST", `/v1/threads/${G}/files`, { body: { files: [{ filename: "a.png", base64: png.toString("base64") }] } })).status, 200);
  assert.deepEqual(calls[0][1].attachments[0].metadata, { totalSize: png.length, width: 2, height: 3 });
  assert.equal((await http("POST", `/v1/threads/${G}/files`, { body: { files: [{ filename: "../keys.json" }] } })).status, 400);
  assert.equal((await http("POST", `/v1/threads/${G}/files`, { body: { files: [{ filename: "keys.json" }] } })).status, 404);
});

test("quản lý: thiếu confirm bị chặn, lỗi Zalo ra 502 kèm mã", async () => {
  assert.equal((await http("DELETE", `/v1/groups/${G}/members/1000000002`)).status, 400);
  assert.equal((await http("DELETE", `/v1/groups/${G}/members/1000000002?confirm=true`)).status, 200);
  const r = await http("PATCH", `/v1/groups/${G}`, { body: { name: "Mới", confirm: true } });
  assert.deepEqual([r.status, /166/.test(r.body.error.message)], [502, true]);
});

test("không lộ số điện thoại; sổ kiểm không ghi nội dung tin", async () => {
  assert.ok(!JSON.stringify([(await http("GET", "/v1/account")).body, (await http("GET", `/v1/groups/${G}/members`)).body]).includes("0900000000"));
  await http("POST", `/v1/threads/${G}/messages`, { body: { text: "NOI-DUNG-RIENG" } });
  await new Promise((r) => { setTimeout(r, 50); });
  const log = fs.readFileSync(path.join(dir, "audit.jsonl"), "utf8");
  assert.ok(log.includes("send_message") && !log.includes("NOI-DUNG-RIENG"));
});

test("chạm trần nhịp gửi thì 429; chưa ghép thì 503", async () => {
  const c = new Core({ dataDir: dir, gapMs: [0, 0], perMinute: 1 });
  const k = { id: "x", levels: ["send"], threads: null };
  const a = { threadId: G, threadType: "group", text: "x" };
  await assert.rejects(c.call("send_message", a, k), { status: 503 });
  c.setApi(api);
  await c.call("send_message", a, k);
  await assert.rejects(c.call("send_message", a, k), { status: 429 });
});

test("trang web lạ bị chặn; ghép QR bị khoá ở chế độ nhúng", async () => {
  assert.equal((await http("GET", "/v1/account", { headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await http("POST", "/v1/session/pairing")).status, 409);
});

test("bảo mật: soi nhóm không lộ link, thiết bị không lộ imei, sổ kiểm đọc được", async () => {
  const r = (await http("GET", `/v1/groups/${G}/security-check`, { key: K.read })).body;
  assert.equal(r.findings[0].code, "open_link_no_approval");
  assert.ok(!JSON.stringify(r).includes("BIMAT"));
  assert.equal((await http("GET", "/v1/security/devices", { key: K.read })).status, 403);
  const d = (await http("GET", "/v1/security/devices")).body;
  assert.deepEqual(d.items, [{ deviceName: "Chrome" }]);
  assert.ok(!JSON.stringify(d).includes("BIMAT"));
  assert.equal((await http("PUT", `/v1/security/blocked-users/${U}`, { body: {} })).status, 400);
  assert.equal((await http("PUT", `/v1/security/blocked-users/${U}`, { body: { confirm: true } })).status, 200);
  await new Promise((x) => { setTimeout(x, 50); });
  assert.equal((await http("GET", "/v1/security/audit-log?limit=1")).body.items[0].function, "block_user");
});

test("đổi một cài đặt nhóm không tắt các cài đặt khác; không đọc được thì không ghi", async () => {
  calls.length = 0;
  assert.equal((await http("PATCH", `/v1/groups/${G}/settings`, { body: { joinAppr: true, confirm: true } })).status, 200);
  assert.deepEqual(calls.find((c) => c[0] === "updateGroupSettings")[1], { ...Object.fromEntries(Object.entries(SETTING).map(([k, v]) => [k, !!v])), joinAppr: true });
  calls.length = 0;
  assert.equal((await http("PATCH", `/v1/groups/${G2}/settings`, { body: { joinAppr: true, confirm: true } })).status, 409);
  assert.ok(!calls.some((c) => c[0] === "updateGroupSettings"));
});

test("thêm và duyệt người: nói rõ ai không được", async () => {
  const ids = ["1000000005", "1000000006"];
  assert.deepEqual((await http("POST", `/v1/groups/${G}/members`, { body: { memberIds: ids, confirm: true } })).body, { done: [ids[0]], failed: [ids[1]] });
  assert.equal((await http("GET", "/v1/security/audit-log?limit=1")).body.items[0].result, "partial");
  const r = (await http("POST", `/v1/groups/${G}/pending-members`, { body: { memberIds: ids, approve: true, confirm: true } })).body;
  assert.deepEqual([r.done, r.failed[0].code], [[ids[0]], 170]);
});

test("danh thiếp chia sẻ không lộ số điện thoại", async () => {
  msg(G2, 1, "5000000020", { title: "Chị Bình", description: JSON.stringify({ phone: "0911111111" }), href: "" }, { msgType: "chat.recommended" });
  const s = JSON.stringify((await http("GET", `/v1/threads/${G2}/messages`)).body);
  assert.ok(s.includes("[Danh thiếp] Chị Bình") && !s.includes("0911111111"));
});

test("khoá đọc bị từ chối trước khi cổng nhận thân lớn; tên máy lạ bị chặn", async () => {
  const big = { text: "x".repeat(300 * 1024) };
  assert.equal((await http("POST", `/v1/threads/${G}/messages`, { key: K.read, body: big })).status, 403);
  assert.equal((await http("POST", `/v1/threads/${G}/messages`, { body: big })).status, 413);
  const status = (host) => new Promise((ok, no) => { httpGet({ host: "127.0.0.1", port: server.address().port, path: "/healthz", headers: { host } }, (r) => { r.resume(); ok(r.statusCode); }).on("error", no); });
  assert.deepEqual([await status("evil.example"), await status("localhost:1"), await status("127.0.0.1")], [403, 200, 200]);
});

test("hàng đợi ghi có trần; bên gọi bỏ đi thì lệnh chờ không chạy", async () => {
  const c = new Core({ dataDir: dir, gapMs: [30, 30], perMinute: 100, maxQueue: 2 });
  c.setApi(api);
  const k = { id: "x", levels: ["send"], threads: null };
  const a = { threadId: G, threadType: "group", text: "hang-doi" };
  calls.length = 0;
  const gone = new AbortController();
  const p1 = c.call("send_message", a, k), p2 = c.call("send_message", a, k, gone.signal);
  gone.abort();
  await assert.rejects(c.call("send_message", a, k), { status: 429, code: "queue_full" });
  await p1;
  await assert.rejects(p2, { code: "client_closed" });
  assert.equal(calls.filter((x) => x[0] === "sendMessage").length, 1);
});

test("gõ sai khoá nhiều lần không chặn lây khoá đúng; --days sai thì báo lỗi", async () => {
  for (let i = 0; i < 12; i++) await http("GET", "/v1/account", { key: "zmk_sai" });
  assert.equal((await http("GET", "/v1/account", { key: "zmk_sai" })).status, 429);
  assert.equal((await http("GET", "/v1/account")).status, 200);
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("../src/cli.js", import.meta.url)), "key", "add", "--name", "x", "--level", "read", "--days", "7d"], { env: { ...process.env, LP_ZALO_HOME: dir }, encoding: "utf8" });
  assert.ok(r.status === 1 && !r.stdout.includes("zmk_"));
});

test("sổ kiểm có dòng ghi dở vẫn đọc được", async () => {
  fs.appendFileSync(path.join(dir, "audit.jsonl"), '{"time":"20');
  assert.equal((await http("GET", "/v1/security/audit-log?limit=5")).status, 200);
});

test("danh sách nhóm: gọn, có tổng số thật dù chỉ xin một dòng", async () => {
  assert.deepEqual((await http("GET", "/v1/groups?limit=1")).body, { total: 2, items: [{ groupId: G, name: `Nhóm ${G}`, totalMember: 2 }] });
  assert.ok((await http("GET", `/v1/groups/${G}`)).body.setting);
});

test("OpenAPI phủ đủ hàm", async () => {
  const d = (await http("GET", "/v1/openapi.json")).body;
  assert.equal(Object.values(d.paths).flatMap((p) => Object.keys(p)).length, FUNCTIONS.length);
});

async function mcpFlow(transport, n) {
  const c = new Client({ name: "t", version: "1" });
  await c.connect(transport);
  try {
  const { tools } = await c.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), n);
  assert.ok(tools.every((t) => t.annotations.readOnlyHint));
  const r = await c.callTool({ name: "list_messages", arguments: { threadId: G, limit: 1 } });
  assert.equal(JSON.parse(r.content[0].text).items.length, 1);
  const say = async (name, args) => { const x = await c.callTool({ name, arguments: args }); return `${!!x.isError} ${x.content[0].text}`; };
  assert.match(await say("send_message", { threadId: G, text: "x" }), /^true/);
  assert.match(await say("zalo_read", { action: "get_group", args: { groupId: G } }), /^false .*Nhóm/);
  assert.match(await say("zalo_read", { action: "get_group", args: JSON.stringify({ groupId: G }) }), /^false/); // ứng dụng gửi object dưới dạng chữ
  assert.match(await say("get_group", { groupId: G }), /^false/); // tên cũ vẫn gọi được
  assert.match(await say("zalo_read", { action: "get_group" }), /^true invalid_argument.*Khuôn tham số của get_group: \{/);
  assert.match(await say("zalo_read", { action: "send_message", args: { threadId: G, text: "x" } }), /^true unknown_tool/);
  } finally { await c.close(); }
}
const reads = ["get_account", "list_friends", "list_group_history", "list_group_members", "list_groups", "list_messages", "list_threads", "search_messages", "view_image", "zalo_read"];

test("MCP qua HTTP: khoá đọc chỉ thấy và chỉ gọi được hàm đọc", async () => {
  await mcpFlow(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${K.read}` } } }), reads);
  await assert.rejects(new Client({ name: "t", version: "1" }).connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`))));
});

test("MCP qua stdio nối tới cổng", async () => {
  await mcpFlow(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("../src/cli.js", import.meta.url)), "mcp"], env: { ...process.env, LP_ZALO_URL: base, LP_ZALO_KEY: K.read } }), reads);
});
