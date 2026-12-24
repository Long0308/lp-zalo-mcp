// Khoá mã hoá, tin lưu trên đĩa, lấy tin từ điện thoại, đăng xuất và xoá sạch.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { Archive } from "../src/archive.js";
import { Core } from "../src/core.js";
import { Keys } from "../src/keys.js";
import { createServer } from "../src/server.js";
import { Session } from "../src/session.js";
import { Vault } from "../src/vault.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lpz-his-"));
const cores = [];
after(() => { for (const c of cores) c.archive.close(); fs.rmSync(root, { recursive: true, force: true }); });
const dirOf = (n) => { const d = path.join(root, n); fs.mkdirSync(d, { recursive: true }); return d; };
const FAKE = { by: "gia", wrap: (k) => `boc:${k}`, unwrap: (w) => w.slice(4) }; // hệ điều hành giả, khỏi gọi PowerShell ở mọi ca
const ME = "1000000001", U = "1000000002", G = "2000000001", G2 = "2000000002", K = { id: "k", levels: ["read", "send"], threads: null };
const allBytes = (dir) => Buffer.concat(fs.readdirSync(dir).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f)));

const live = (threadId, msgId, content, o = {}) => ({ threadId, type: o.type ?? (threadId.startsWith("2") ? 1 : 0), isSelf: !!o.self, data: { msgId, cliMsgId: `${msgId}9`, uidFrom: o.self ? "0" : o.from ?? U, dName: o.name ?? "An", ts: String(o.ts ?? Date.now()), ttl: o.ttl ?? 0, msgType: o.msgType ?? "webchat", content } });
function boot(dir, { uid = ME, sync, store = FAKE, conf = { history: null } } = {}) {
  const vault = new Vault(dir, store);
  const core = new Core({ dataDir: dir, gapMs: [0, 0], perMinute: 1000, vault, archive: new Archive({ dir, vault, load: () => conf.history, save: (h) => { conf.history = h; } }) });
  cores.push(core);
  const listener = Object.assign(new EventEmitter(), { start() { setImmediate(() => this.emit("cipher_key", "x")); }, stop() {}, requestOldMessages() {} });
  const api = { listener, getOwnId: () => uid, logout: async () => ({ status: true }), fetchAccountInfo: async () => ({ profile: { displayName: "An" } }), syncMessages: sync,
    getUserInfo: async (ids) => ({ changed_profiles: Object.fromEntries([ids].flat().map((i) => [`${i}_0`, { userId: i, displayName: `Tên ${i.slice(-1)}` }])) }),
    getGroupInfo: async (ids) => ({ gridInfoMap: Object.fromEntries([ids].flat().map((i) => [i, { groupId: i, name: `Nhóm ${i.slice(-1)}` }])) }) };
  const session = new Session(core);
  session.connect = async () => api;
  return { core, session, api, listener, vault, conf, say: (...a) => listener.emit("message", live(...a)), call: (n, a, k = K) => core.call(n, a, k) };
}
const pair = async (dir, o) => { // có phiên sẵn thì nối lại
  const x = boot(dir, o);
  if (!fs.existsSync(path.join(dir, "session.enc"))) fs.writeFileSync(path.join(dir, "session.json"), JSON.stringify({ cookie: "COOKIE-BI-MAT", uid: ME }));
  await x.session.restore();
  assert.equal(x.session.state, "connected", x.session.message);
  return x;
};
const waitSync = async (s) => { for (let i = 0; i < 200 && s.sync.state === "running"; i++) await new Promise((r) => { setTimeout(r, 10); }); return s.sync; };

test("khoá: hệ điều hành thật giữ được, mở lại được; bản mã đổi chỗ hay bị sửa thì không mở", () => {
  const dir = dirOf("v1"), a = new Vault(dir), x = a.seal("bí mật", "session"); // không truyền kho giả: chạy DPAPI hoặc Keychain của máy đang kiểm
  const b = new Vault(dir);
  assert.equal(b.open(x, "session"), "bí mật");
  assert.equal(b.by, { win32: "dpapi", darwin: "keychain" }[process.platform] ?? "file");
  assert.throws(() => b.open(x, "khác"));
  x[x.length - 1] ^= 1;
  assert.throws(() => b.open(x, "session"));
  assert.notDeepEqual(a.seal("x", "s"), a.seal("x", "s"));
  b.drop();
  assert.throws(() => new Vault(dir).open(a.seal("x", "s"), "s")); // khoá mới không mở được bản mã cũ
});

test("khoá: máy không có kho thì để trong tệp; kho có mà không mở được thì báo, không tự tạo khoá mới", () => {
  const dir = dirOf("v2");
  const v = new Vault(dir, { by: "hong", wrap: () => { throw new Error("chặn"); }, unwrap: () => "" });
  v.unlock();
  assert.equal(v.by, "file");
  const d2 = dirOf("v3"); new Vault(d2, FAKE).unlock();
  const before = fs.readFileSync(path.join(d2, "vault.json"), "utf8");
  assert.throws(() => new Vault(d2, { ...FAKE, unwrap: () => { throw new Error("từ chối"); } }).unlock(), { code: "vault_locked" });
  assert.equal(fs.readFileSync(path.join(d2, "vault.json"), "utf8"), before);
});

test("phiên: tệp cũ chưa mã hoá được mã hoá lại rồi xoá, lần sau nối bằng tệp mới", async () => {
  const dir = dirOf("s1");
  await pair(dir);
  assert.ok(!fs.existsSync(path.join(dir, "session.json")));
  assert.ok(!allBytes(dir).includes("COOKIE-BI-MAT"));
  let creds; const x = boot(dir); x.session.connect = async (c) => { creds = c; return x.api; };
  await x.session.restore();
  assert.equal(creds.cookie, "COOKIE-BI-MAT");
});

test("phiên: chưa mở được khoá thì chờ thử lại, không xoá và không bắt quét QR", async () => {
  const dir = dirOf("s2"); await pair(dir);
  const x = boot(dir, { store: { ...FAKE, unwrap: () => { throw new Error("chưa sẵn"); } } });
  await x.session.restore();
  assert.equal(x.session.state, "disconnected");
  assert.match(x.session.message, /khoá mã hoá/);
  assert.ok(fs.existsSync(path.join(dir, "session.enc")));
  assert.throws(() => x.session.startPairing(), { code: "vault_locked" });
});

test("tin lưu lại sau khi khởi động lại, trên đĩa không đọc được gì", async () => {
  const dir = dirOf("h1"), a = await pair(dir);
  a.say(G, "5000000001", "Họp TIẾN-ĐỘ-MẬT lúc 9 giờ", { name: "TÊN-NGƯỜI-GỬI" });
  a.say(U, "5000000002", { title: "TỆP-MẬT.pdf", href: "https://f.zdn.vn/a" }, { msgType: "share.file" });
  a.say(G, "5000000003", "tự xoá sau 1 ngày", { ttl: 86400000 });
  const seen = allBytes(dir);
  for (const s of ["TIẾN-ĐỘ-MẬT", "TÊN-NGƯỜI-GỬI", "TỆP-MẬT", "tự xoá sau"]) assert.ok(!seen.includes(s), s);
  for (const f of fs.readdirSync(dir).filter((x) => /^history-/.test(x))) assert.ok(!fs.readFileSync(path.join(dir, f)).includes("5000000001") && !fs.readFileSync(path.join(dir, f)).includes(G), f);
  a.core.archive.close();
  const b = await pair(dir);
  assert.deepEqual((await b.call("list_messages", { threadId: G })).items.map((m) => [m.text, m.senderName]), [["Họp TIẾN-ĐỘ-MẬT lúc 9 giờ", "TÊN-NGƯỜI-GỬI"]]); // tin tự xoá không xuống đĩa
  assert.equal((await b.call("list_attachments", { threadId: U })).items[0].name, "TỆP-MẬT.pdf");
  assert.deepEqual((await b.call("list_threads", {})).items.map((t) => [t.threadId, t.threadType, t.messages]).sort(), [[U, "user", 1], [G, "group", 1]]);
  assert.equal(b.core.store.get(G, "5000000001").raw.cliMsgId, "50000000019"); // vẫn trích dẫn được
});

test("tìm: không dấu ra có dấu, có dấu thì đúng dấu, lọc người, giờ, phạm vi khoá; tên lấy từ Zalo", async () => {
  const x = await pair(dirOf("h2")), t = Date.parse("2026-12-20T09:00:00+07:00");
  x.core.archive.options.days = 3650;
  x.say(G, "5100000001", "Báo cáo tuần của Đội điện", { ts: t }); x.say(G2, "5100000002", "bao cao thang", { ts: t + 1000, from: "1000000003" }); x.say(U, "5100000003", "báo giá", { ts: t + 2000 });
  const ids = async (a, k) => (await x.call("search_messages", a, k)).items.map((m) => m.msgId);
  assert.deepEqual(await ids({ q: "bao cao" }), ["5100000002", "5100000001"]);
  assert.deepEqual(await ids({ q: "báo cáo" }), ["5100000001"]);
  assert.deepEqual(await ids({ q: "dien doi" }), ["5100000001"]);
  assert.deepEqual(await ids({ q: "bao", senderId: "1000000003" }), ["5100000002"]);
  assert.deepEqual(await ids({ q: "bao", to: "2026-12-20T09:00:00" }), ["5100000001"]);
  assert.deepEqual(await ids({ q: "bao" }, { ...K, threads: [G2] }), ["5100000002"]);
  await assert.rejects(ids({ q: "bao", threadId: G }, { ...K, threads: [G2] }), { status: 403 });
  const r = await x.call("search_messages", { q: "bao", limit: 2 });
  assert.equal(r.more, true);
  assert.deepEqual(r.items.map((m) => m.threadName), ["Tên 2", "Nhóm 2"]);
});

test("thu hồi: nội dung biến khỏi đĩa, lấy lại tin cũ không dựng dậy, kể cả tin chưa từng thấy", async () => {
  const dir = dirOf("h3"), x = await pair(dir), undo = (id) => x.listener.emit("undo", { threadId: G, isGroup: true, data: { uidFrom: U, content: { globalMsgId: id } } });
  x.say(G, "5200000001", "lỡ gửi"); undo("5200000001"); undo("5200000002");
  x.core.archive.close();
  const y = await pair(dir);
  y.listener.emit("old_messages", [live(G, "5200000001", "lỡ gửi"), live(G, "5200000002", "chưa thấy")]);
  assert.deepEqual((await y.call("list_messages", { threadId: G })).items.map((m) => [m.recalled, m.text]), [[true, ""]]);
  assert.deepEqual(y.core.store.addHistory(G, [live(G, "5200000002", "chưa thấy")]), []);
});

test("kết nối cũ còn sót: tin của nó không rơi vào kho của tài khoản mới", async () => {
  const x = await pair(dirOf("h5"));
  x.core.forget(); x.core.openHistory("1000000009"); x.core.setApi({ ...x.api, listener: new EventEmitter() });
  x.say(G, "5600000001", "của tài khoản trước");
  assert.deepEqual(x.core.store.threads(10), []);
});

test("giữ theo số ngày; đổi tài khoản không thấy tin của nhau; tắt lưu là xoá", async () => {
  const dir = dirOf("h4"), x = await pair(dir), day = 864e5;
  x.say(G, "5300000001", "mới", { ts: Date.now() - 20 * day }); x.say(G, "5300000002", "quá cũ", { ts: Date.now() - 400 * day });
  assert.equal(x.core.archive.status().messages, 1);
  x.core.setHistory({ days: 10 });
  assert.equal(x.core.archive.status().messages, 0);
  x.say(G, "5300000003", "của An");
  x.core.forget(); x.core.openHistory("1000000009"); x.core.setApi(x.api);
  assert.deepEqual(x.core.store.threads(10), []);
  x.core.openHistory(ME);
  assert.equal(x.core.store.threads(10).length, 1);
  assert.equal(x.core.setHistory({ on: false }).on, false);
  assert.ok(!fs.readdirSync(dir).some((f) => f.startsWith("history-")));
  x.say(G, "5300000004", "chỉ trong bộ nhớ");
  assert.equal((await x.call("search_messages", { q: "bộ nhớ" })).items.length, 1);
  assert.equal(x.core.setHistory({ on: true }).messages, 0);
  assert.deepEqual(x.conf.history, { on: true, days: 10, images: false });
});

const phone = (o = {}) => ({ msgId: "5400000001", cliMsgId: "77", uidFrom: U, ts: Date.now() - 5000, msgType: 1, status: 4, content: "tin cũ trên điện thoại", ...o });
const conv = (threadId, messages, type = 0) => ({ threadId, type, lastTs: Date.now(), messages });

test("lấy tin từ điện thoại: có cả chat riêng, đọc được tệp, không trùng, bỏ tin tự xoá và tin gửi hỏng", async () => {
  let asked;
  const x = await pair(dirOf("p1"), { sync: async (o) => { asked = o; o.onProgress({ type: "device_status", status: 3 }); o.onProgress({ type: "conversations", total: 3 }); return { errors: [], conversations: [
    conv(U, [phone(), phone({ msgId: "5400000002", msgType: 46, content: "", meta: { attachs: [{ title: "ban-ve.dwg", href: "https://f.zdn.vn/b" }], mentions: [] } }), phone({ msgId: "0", cliMsgId: "88", uidFrom: ME, content: "tôi trả lời" }),
      phone({ msgId: "5400000004", meta: { attachs: [], mentions: [], ttl: 1000 } }), phone({ msgId: "5400000005", status: 1 })]),
    conv(G, [phone({ msgId: "5400000006", content: "đã có" })], 1), conv(null, [phone()])] }; } });
  x.say(G, "5400000006", "đã có");
  x.session.startSync({ days: 14 });
  assert.equal(x.session.startSync().days, 14); // đang chạy thì không mở lượt hai
  const s = await waitSync(x.session);
  assert.deepEqual([s.state, s.added], ["done", 3]);
  assert.ok(Math.abs(Date.now() - 14 * 864e5 - asked.from) < 60_000);
  const rows = (await x.call("list_messages", { threadId: U })).items;
  assert.deepEqual(rows.map((m) => [m.text, m.attachment?.name ?? null, m.isSelf, m.senderName]).sort(), [["", "ban-ve.dwg", false, "Tên 2"], ["tin cũ trên điện thoại", null, false, "Tên 2"], ["tôi trả lời", null, true, "Tên 1"]].sort());
  assert.equal((await x.core.store.last(U)).msgType !== undefined, true);
});

test("lấy tin từ điện thoại: từ chối, không trả lời, đang tắt lưu, đăng xuất giữa chừng", async () => {
  const no = (code, m) => Object.assign(new Error(m), { name: "ZcaApiError", code });
  let fail = no(6, "rejected"), go;
  const x = await pair(dirOf("p2"), { sync: async () => { if (fail) throw fail; await new Promise((r) => { go = r; }); return { errors: [], conversations: [conv(U, [phone()])] }; } });
  x.session.startSync(); assert.match((await waitSync(x.session)).message, /từ chối trên điện thoại/);
  fail = no(null, "The phone did not answer the sync request, make sure it is online"); x.session.startSync(); assert.match((await waitSync(x.session)).message, /Mở Zalo trên điện thoại/);
  assert.throws(() => x.session.startSync({ days: 0 }), { status: 400 });
  x.core.setHistory({ on: false }); assert.throws(() => x.session.startSync(), { code: "history_off" });
  x.core.setHistory({ on: true }); fail = null; x.session.startSync();
  while (!go) await new Promise((r) => { setTimeout(r, 5); });
  await x.session.logout({ purge: true }); go(); await new Promise((r) => { setTimeout(r, 50); });
  assert.ok(!fs.readdirSync(x.core.dataDir).some((f) => /^(history|session|vault)/.test(f)), fs.readdirSync(x.core.dataDir).join());
});

test("đăng xuất giữ tin đã mã hoá; xoá sạch thì không còn gì, khoá truy cập và tệp người dùng vẫn nguyên", async () => {
  const dir = dirOf("o1"), x = await pair(dir), keys = new Keys(dir), owner = keys.add({ name: "chủ", levels: ["owner", "read"] }), agent = keys.add({ name: "a", levels: ["read"] });
  keys.setWriteThreads(agent.id, [G]);
  fs.writeFileSync(path.join(dir, "outbox", "cua-toi.txt"), "x"); fs.writeFileSync(path.join(dir, "gateway.log"), "x"); fs.writeFileSync(path.join(dir, "audit.jsonl"), "{}\n"); fs.writeFileSync(path.join(dir, "config.json"), "{}");
  const server = createServer({ core: x.core, keys, session: x.session });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  const http = async (m, p, k = owner, body) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`, { method: m, headers: { authorization: `Bearer ${k.secret}` }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  try {
    x.say(G, "5500000001", "còn lại sau đăng xuất");
    for (const [m, p] of [["PUT", "/v1/history"], ["GET", "/v1/history"], ["POST", "/v1/session/sync"], ["DELETE", "/v1/session?purge=true"]]) assert.equal((await http(m, p, agent, m === "PUT" ? { on: false } : undefined)).status, 403, p);
    assert.equal((await http("PUT", "/v1/history", owner, { days: 0 })).status, 400);
    await http("DELETE", "/v1/session");
    assert.ok(fs.readdirSync(dir).some((f) => f.startsWith("history-")) && !fs.existsSync(path.join(dir, "session.enc")));
    assert.deepEqual((await x.core.store.search({ q: "còn lại", limit: 5 })).items, []); // chưa đăng nhập thì không mở ra
    fs.writeFileSync(path.join(dir, "session.json"), JSON.stringify({ uid: ME })); await x.session.restore();
    assert.equal((await x.core.store.search({ q: "còn lại", limit: 5 })).items.length, 1);
    assert.equal((await http("DELETE", "/v1/session?purge=true")).body.purged, true);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["config.json", "keys.json", "outbox"]);
    assert.ok(fs.existsSync(path.join(dir, "outbox", "cua-toi.txt")));
    assert.deepEqual(keys.get(agent.id).writeThreads, []);
    fs.writeFileSync(path.join(dir, "session.json"), JSON.stringify({ uid: ME })); await x.session.restore();
    assert.equal(x.core.archive.status().messages, 0); // ghép lại sau khi xoá: khoá mới, sổ mới, chạy bình thường
  } finally { server.closeAllConnections(); server.close(); }
});

test("tin tự xoá: không xuống đĩa nhưng vẫn đọc được khi cổng đang chạy, xếp đúng thứ tự", async () => {
  const dir = dirOf("ttl"), x = await pair(dir), t = Date.now() - 10_000;
  x.say(U, "801", "tin thường một", { ts: t });
  x.say(U, "802", "TIN-TU-XOA", { ts: t + 1000, ttl: 60_000 });
  x.say(U, "803", "tin thường hai", { ts: t + 2000 });
  x.say(G, "804", "chỉ có tin tự xoá", { ts: t + 3000, ttl: 60_000 });
  assert.deepEqual((await x.call("list_messages", { threadId: U })).items.map((m) => m.msgId), ["803", "802", "801"]);
  const threads = (await x.call("list_threads", {})).items;
  assert.deepEqual(threads.map((r) => [r.threadId, r.messages]), [[G, 1], [U, 3]]);
  assert.equal((await x.call("search_messages", { q: "tu xoa" })).items.length, 2);
  assert.deepEqual((await x.core.store.unseen(U, 9)).map((r) => r.msgId), ["801", "802", "803"]);
  assert.equal(x.core.archive.get(U, "802"), undefined);
});

test("xoá nội dung là xoá cả trong tệp -wal; xoá tin phía mình thì không tìm ra nữa", async () => {
  const dir = dirOf("wal"), x = await pair(dir);
  const wal = () => { const f = fs.readdirSync(dir).find((n) => n.endsWith(".db-wal")); return f ? fs.statSync(path.join(dir, f)).size : 0; };
  x.say(U, "7000000000811", "sẽ thu hồi"); x.say(U, "7000000000812", "sẽ xoá phía mình");
  assert.ok(wal() > 0);
  x.core.store.recalled(U, "7000000000811");
  assert.equal(wal(), 0);
  x.api.deleteMessage = async () => ({ status: 0 });
  await x.call("hide_message", { threadId: U, msgId: "7000000000812", confirm: true }, { ...K, levels: ["read", "send", "admin"] });
  assert.equal(wal(), 0);
  assert.equal((await x.call("search_messages", { q: "xoá phía" })).items.length, 0);
  x.core.store.addOld([live(U, "7000000000812", "sẽ xoá phía mình")]); // Zalo gửi lại cũng không dựng dậy
  assert.equal((await x.call("search_messages", { q: "xoá phía" })).items.length, 0);
});

test("lấy tin mà mất kết nối lúc đang lưu thì báo hỏng, không báo xong", async () => {
  const x = await pair(dirOf("dut"), { sync: async () => ({ errors: [], conversations: [{ threadId: U, type: 0, messages: [{ msgId: "821", cliMsgId: "1", uidFrom: U, ts: Date.now(), msgType: 1, content: "a", status: 0 }] }] }) });
  const add = x.core.store.addSynced.bind(x.core.store);
  x.core.store.addSynced = async (...a) => { x.listener.emit("closed", 1006); return add(...a); };
  x.session.startSync({ days: 5 });
  const s = await waitSync(x.session);
  assert.equal(s.state, "failed"); assert.match(s.message, /Mất kết nối/);
});

test("lùi về bản cũ rồi ghép lại: phiên mới hơn được dùng và được mã hoá", async () => {
  const dir = dirOf("lui"), a = await pair(dir);
  a.core.archive.close();
  const plain = path.join(dir, "session.json");
  fs.writeFileSync(plain, JSON.stringify({ cookie: "MOI-HON", uid: ME })); fs.writeFileSync(`${plain}.tmp`, "MOI-HON");
  const later = new Date(Date.now() + 5000); fs.utimesSync(plain, later, later);
  const b = boot(dir); let used;
  b.session.connect = async (c) => { used = c.cookie; return b.api; };
  await b.session.restore();
  assert.equal(used, "MOI-HON");
  assert.ok(!allBytes(dir).includes("MOI-HON"));
});

test("xoá sạch khi cổng đang tắt: quyền gửi cũng mất", async () => {
  const { logout } = await import("../src/setup.js");
  const dir = dirOf("tat"), keys = new Keys(dir), k = keys.add({ name: "agent", levels: ["read"] });
  keys.setWriteThreads(k.id, [G]);
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({ port: 1 })); fs.writeFileSync(path.join(dir, "vault.json.tmp"), "KHOA");
  await logout({ home: dir, purge: true });
  const now = new Keys(dir).list().find((r) => r.id === k.id);
  assert.deepEqual([now.levels, now.writeThreads], [["read"], []]);
  assert.ok(!fs.existsSync(path.join(dir, "vault.json.tmp")));
});
