// Đồng bộ một lần chạm lúc ghép QR, thôi chờ, khoảng có thể thiếu tin, giữ ảnh trên máy.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { Archive } from "../src/archive.js";
import { Core } from "../src/core.js";
import { Keys } from "../src/keys.js";
import { phoneOffer } from "../src/phone-offer.js";
import { createServer } from "../src/server.js";
import { refill, Session } from "../src/session.js";
import { Vault } from "../src/vault.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lpz-loi-")), cores = [];
after(() => { for (const c of cores) c.archive.close(); fs.rmSync(root, { recursive: true, force: true }); });
const ME = "1000000001", U = "1000000002", G = "2000000001", K = { id: "k", levels: ["read", "send"], threads: null }, MIN = 60_000, DAY = 864e5;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAYAAAC56t6B", "base64"), at = (x) => `https://photo-stal-1.zdn.vn/${x}`;
const wait = async (ok, what) => { for (let i = 0; i < 300; i++) { if (ok()) return; await new Promise((r) => { setTimeout(r, 10); }); } assert.fail(`chờ mãi không thấy: ${what}`); };
const row = (threadId, msgId, ts, o = {}) => ({ threadId, type: threadId === G ? 1 : 0, isSelf: false, data: { msgId, cliMsgId: `${msgId}9`, uidFrom: U, dName: "An", ts: String(ts), ttl: o.ttl ?? 0, msgType: o.msgType ?? "webchat", content: o.content ?? "chào" } });

// Socket giả trả lời kênh điều khiển như Zalo: từng trang, theo mã yêu cầu.
function socket(pages = {}) {
  const l = Object.assign(new EventEmitter(), { pendingRequests: new Map(), sent: [], asked: [], start() { setImmediate(() => this.emit("cipher_key", "x")); }, stop() {}, requestOldMessages(type, last = null) { this.asked.push([type, last]); },
    sendWs(p) { this.sent.push(p); const d = p.data, list = pages[p.subCmd] ?? [], i = d.lastId === null ? 0 : Number(d.lastId); if (list[i]) setImmediate(() => this.pendingRequests.get(d.reqId)?.resolve({ data: { controls: list[i], more: list[i + 1] ? 1 : 0, lastActionId: list[i + 1] ? String(i + 1) : "0" } })); } });
  Object.setPrototypeOf(l, Object.assign(Object.create(EventEmitter.prototype), { async sendRequest(cmd, sub, data) { l.wire = [...(l.wire ?? []), { cmd, data }]; return { code: 0 }; } }));
  return l;
}
const offer = (key, o = {}) => ({ content: { act_type: "transfer_sync2", act: o.act ?? "transfer_after_login", ts: String(Date.now() - (o.age ?? 5000)), data: JSON.stringify({ temp_key: key, pc: o.pc ?? 0 }) } });

function boot(name, { pages, sync, fetch, conf = { history: null } } = {}) {
  const dir = path.join(root, name); fs.mkdirSync(dir, { recursive: true });
  const vault = new Vault(dir, { by: "gia", wrap: (k) => k, unwrap: (k) => k });
  const core = new Core({ dataDir: dir, vault, fetch, archive: new Archive({ dir, vault, load: () => conf.history, save: (h) => { conf.history = h; } }) });
  cores.push(core);
  const listener = socket(pages), session = new Session(core);
  const api = { listener, getOwnId: () => ME, logout: async () => ({ status: true }), fetchAccountInfo: async () => null, getUserInfo: async () => ({}), getGroupInfo: async () => ({}), syncMessages: (o) => sync(o, listener) };
  session.connect = async () => api;
  if (!fs.existsSync(path.join(dir, "session.enc"))) fs.writeFileSync(path.join(dir, "session.json"), JSON.stringify({ cookie: "x", uid: ME }));
  return { dir, core, session, listener, conf, call: (n, a) => core.call(n, a, K) };
}

test("khoá điện thoại gửi lúc quét QR: lấy cái mới nhất dành cho web, qua nhiều trang; cũ, của Zalo PC, sai kiểu thì bỏ", async () => {
  const l = socket({ 1: [[offer("cu", { age: 60_000 }), offer("pc", { pc: 1, age: 0 }), offer("khac", { act: "upload_batch" })], [offer("moi", { age: 3000 }), { content: { act: "transfer_after_login", ts: "x", data: "{" } }, null]] });
  assert.equal(await phoneOffer(l), "moi");
  assert.deepEqual(l.sent.map((p) => [p.cmd, p.subCmd, p.data.first, p.data.lastId]), [[603, 1, true, null], [603, 1, false, "1"]]);
  assert.equal(await phoneOffer(socket({ 1: [[]], 0: [[offer("kenh-0")]] })), "kenh-0");
  assert.equal(await phoneOffer(socket({ 1: [[offer("het-han", { age: 130_000 })]], 0: [[]] })), null);
  const quiet = socket(); assert.equal(await phoneOffer(quiet, { pageMs: 20 }), null); assert.equal(quiet.pendingRequests.size, 0);
  assert.equal(await phoneOffer(new EventEmitter()), null);
});

// Giống zca-js: hai lệnh 590 đều mang khoá rỗng.
const ask = async (l) => { for (const type of ["conversation", "message"]) await l.sendRequest(590, 0, { syncId: `s-${type}`, tempKey: "", req: { type } }); return { errors: [], conversations: [] }; };

test("vừa quét QR: khoá vào đúng lệnh đầu, không lộ ra trạng thái; bấm lấy tin về sau thì không dùng", async () => {
  const x = boot("mot-cham", { pages: { 1: [[offer("KHOA-MOT-LAN")]] }, sync: (_, l) => ask(l) });
  await x.session.restore();
  x.session.startSync({ days: 7 }, true); await wait(() => x.session.sync.state === "done", "đồng bộ");
  assert.deepEqual(x.listener.wire.map((w) => w.data.tempKey), ["KHOA-MOT-LAN", ""]);
  assert.ok(!JSON.stringify(x.session.status()).includes("KHOA-MOT-LAN"));
  assert.ok(!Object.hasOwn(x.listener, "sendRequest")); // trả lại hàm của thư viện
  x.listener.wire = []; x.session.startSync({ days: 7 }); await wait(() => x.session.sync.state === "done", "đồng bộ lần hai");
  assert.deepEqual(x.listener.wire.map((w) => w.data.tempKey), ["", ""]);
});

test("chờ điện thoại 10 phút, thôi chờ được ngay; đang nhận tin thì không ngắt", async () => {
  let opt, step = 3;
  const hang = (o, l) => { opt = o; return l.sendRequest(590, 0, { syncId: "luot-1", req: { type: "conversation" } }).then(() => new Promise((_, no) => { o.onProgress({ type: "device_status", status: step }); l.on("sync_event", (e) => { if (e.data.syncId === "luot-1" && e.data.status === 7) no(Object.assign(new Error("x"), { name: "ZcaApiError", code: 7 })); }); })); };
  const x = boot("thoi-cho", { sync: hang });
  await x.session.restore();
  x.session.startSync(); assert.equal(x.session.sync.step, "asking"); await wait(() => x.session.sync.step === "confirm", "điện thoại hỏi");
  assert.equal(opt.confirmTimeout, 10 * MIN);
  x.session.cancelSync(); await wait(() => x.session.sync.state === "failed", "thôi chờ"); assert.equal(x.session.sync.message, "Đã thôi chờ điện thoại.");
  step = 4; x.session.startSync(); await wait(() => x.session.sync.step === "receiving", "đang nhận");
  x.session.cancelSync(); await new Promise((r) => { setTimeout(r, 30); }); assert.equal(x.session.sync.state, "running");
  await x.session.logout();
});

test("cổng tắt một lúc: Zalo gửi bù đủ thì không báo; không đủ thì báo đúng khoảng, lấy từ điện thoại xong thì hết báo", async () => {
  const now = Date.now(), conf = { history: null };
  let x = boot("thieu", { conf }); await x.session.restore();
  assert.deepEqual(x.core.archive.gaps(), []); // lần đầu chưa có gì để so
  x.listener.emit("message", row(G, "5000000001", now - 10 * 60 * MIN)); x.listener.emit("message", row(U, "5000000002", now - 9 * 60 * MIN)); x.core.archive.close();

  x = boot("thieu", { conf, sync: async () => ({ errors: errs, conversations: [] }) }); await x.session.restore(); await wait(() => x.listener.asked.length === 2, "xin tin cũ");
  x.listener.emit("old_messages", [row(U, "5000000003", now - MIN), row(U, "5000000002", now - 9 * 60 * MIN)], 0); // chạm tin cuối đã lưu
  x.listener.emit("old_messages", [row(G, "5000000004", now - 2 * 60 * MIN)], 1);
  assert.deepEqual(x.listener.asked.at(-1), [1, "5000000004"]); // chưa chạm: xin tiếp
  assert.deepEqual(x.core.archive.gaps(), []);
  x.listener.emit("old_messages", [], 1);
  assert.deepEqual(x.core.archive.gaps(), [{ threadType: "group", from: now - 10 * 60 * MIN, to: now - 2 * 60 * MIN }]);

  const list = await x.call("list_messages", { threadId: G }); assert.equal(list.gaps.length, 1); assert.match(list.gaps[0].from, /\+07:00$/); assert.match(list.gapNote, /Có thể thiếu/);
  assert.equal((await x.call("list_messages", { threadId: U })).gaps, undefined);
  assert.equal((await x.call("list_messages", { threadId: G, limit: 1 })).gaps, undefined); // chỉ xem tin mới nhất, không chạm khoảng thiếu
  assert.equal((await x.call("search_messages", { q: "khong co" })).gaps.length, 1);

  let errs = [{ partition: "g", code: 1 }];
  x.session.startSync({ days: 7 }); await wait(() => x.session.sync.state === "done", "đồng bộ"); assert.equal(x.core.archive.gaps().length, 1); // điện thoại gửi thiếu: chưa chắc đã bù
  errs = []; x.session.startSync({ days: 7 }); await wait(() => x.session.sync.state === "done", "đồng bộ"); assert.deepEqual(x.core.archive.gaps(), []);
});

test("khoảng thiếu: Zalo im lặng thì vẫn ghi, kết nối cũ không ghi vào sổ của tài khoản khác", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const got = [], l = socket(), book = { since: () => 1000, covered: (...a) => got.push(a) };
  let live = true; refill(l, book, () => live);
  l.emit("cipher_key"); t.mock.timers.tick(31_000); assert.deepEqual(got.map((a) => [a[0], a[2]]), [[0, 1000], [1, 1000]]);
  l.emit("cipher_key"); live = false; t.mock.timers.tick(31_000); assert.equal(got.length, 2);
});

test("lấy bù lâu hơn 30 giây: mỗi trang chờ riêng, trang tới muộn vẫn xoá được báo thiếu; ổ đĩa lỗi không làm sập cổng", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const now = Date.now(), got = [], l = socket(); refill(l, { since: () => now - 9000, covered: (type, from) => { if (type === 1) got.push(from); } });
  l.emit("cipher_key");
  for (const [i, ago] of [[1, 1000], [2, 2000]]) { t.mock.timers.tick(20_000); l.emit("old_messages", [row(G, `500000010${i}`, now - ago)], 1); }
  assert.deepEqual(got, []); t.mock.timers.tick(31_000); assert.deepEqual(got, [now - 2000]); // im hẳn 30 giây mới kết luận
  l.emit("old_messages", [row(G, "5000000109", now - 9500)], 1); assert.equal(got.at(-1), now - 9500);
  const bad = socket(); refill(bad, { since: () => { throw new Error("đầy đĩa"); }, covered: () => { throw new Error("đầy đĩa"); } });
  bad.emit("cipher_key"); t.mock.timers.tick(31_000);
});

test("đứt giữa lúc lấy bù: khoảng thiếu không mất dấu; kết nối vẫn sống thì nhóm vắng tin không bị báo oan", async () => {
  const now = Date.now(), H = 60 * MIN, x = boot("dut-bu"); await x.session.restore(); await wait(() => x.listener.asked.length === 2, "xin tin cũ");
  x.listener.emit("message", row(G, "5000000201", now - 10 * H));
  x.listener.emit("cipher_key"); x.listener.emit("old_messages", [row(G, "5000000202", now - H)], 1); // mới được trang đầu thì đứt
  x.listener.emit("cipher_key"); x.listener.emit("old_messages", [row(G, "5000000202", now - H)], 1); x.listener.emit("old_messages", [], 1);
  assert.deepEqual(x.core.archive.gaps(), [{ threadType: "group", from: now - 10 * H, to: now - H }]);
  x.core.archive.covered(1, 0); x.listener.ws = new EventEmitter(); x.listener.emit("cipher_key"); x.listener.emit("old_messages", [], 1); x.core.archive.covered(1, 0);
  x.listener.ws.emit("message"); // Zalo vừa trả lời: tới giờ vẫn sống
  x.listener.emit("cipher_key"); x.listener.emit("old_messages", [], 1);
  assert.deepEqual(x.core.archive.gaps(), []);
});

test("thôi chờ trước khi lệnh kịp đi thì điện thoại không bị hỏi; mất kết nối thì dừng ngay, không treo 10 phút", async () => {
  let load; const x = boot("som", { sync: (o, l) => new Promise((r) => { load = r; }).then(() => ask(l)) });
  await x.session.restore();
  x.session.startSync(); await wait(() => load, "đang nạp"); x.session.cancelSync(); load();
  await wait(() => x.session.sync.state === "failed", "thôi chờ"); assert.equal(x.session.sync.message, "Đã thôi chờ điện thoại."); assert.equal(x.listener.wire, undefined);
  const y = boot("mat-mang", { sync: (o, l) => l.sendRequest(590, 0, { syncId: "a", req: {} }).then(() => new Promise((_, no) => { o.onProgress({ type: "device_status", status: 4 }); l.on("sync_event", () => no(new Error("huỷ"))); })) });
  await y.session.restore(); y.session.startSync(); await wait(() => y.session.sync.step === "receiving", "đang nhận");
  y.listener.emit("closed", 1006); await wait(() => y.session.sync.state === "failed", "mất kết nối"); assert.match(y.session.sync.message, /Mất kết nối/);
});

test("tắt giữ ảnh lúc đã đăng xuất: ảnh của mọi tài khoản từng đăng nhập đều bị xoá khỏi đĩa", async () => {
  const conf = { history: { on: true, days: 365, images: true } }, x = boot("anh3", { conf, fetch: async () => new Response(PNG) }), a = x.core.archive;
  for (const uid of ["1000000008", "1000000009"]) { a.use(uid); x.core.store.addMessage(row(G, "5000000030", Date.now(), { msgType: "chat.photo", content: { href: at("x") } })); await wait(() => a.status().savedImages === 1, uid); }
  await x.session.logout(); x.core.setHistory({ images: false }); conf.history.images = true; a.options.images = true; // bật lại để chắc là đã xoá thật, không phải chỉ giấu
  for (const uid of ["1000000008", "1000000009"]) { a.use(uid); assert.equal(a.status().savedImages, 0, uid); assert.equal(a.image(G, "5000000030"), null); assert.equal(a.status().messages, 1); }
});

test("lỡ mất một lượt tải ảnh đầy đủ thì thử lại, không giữ mãi bản thu nhỏ", async () => {
  let n = 0; const x = boot("anh4", { conf: { history: { on: true, days: 365, images: true } }, fetch: async (u) => (u === at("to") && n++ === 0 ? new Response("", { status: 503 }) : new Response(PNG)) });
  await x.session.restore(); x.listener.emit("message", row(G, "5000000040", Date.now(), { msgType: "chat.photo", content: { href: at("to"), thumb: at("nho") } }));
  await wait(() => x.core.archive.status().savedImages === 1, "đã giữ"); assert.equal(x.core.archive.image(G, "5000000040").note, undefined);
});

test("giữ ảnh: tự tải, đọc lại được khi Zalo đã xoá, trên đĩa không thấy ảnh; tin tự xoá thì không giữ", async () => {
  let web = { [at("a")]: PNG, [at("b")]: PNG, [at("c")]: PNG }, calls = 0;
  const fetch = async (u) => { calls++; return web[u] ? new Response(web[u]) : new Response("", { status: 404 }); }, conf = { history: null };
  const x = boot("anh", { fetch, conf }), pic = (id, name, o = {}) => row(G, id, o.ts ?? Date.now(), { msgType: "chat.photo", content: { href: at(name) }, ...o }), saved = () => x.core.archive.status().savedImages;
  await x.session.restore();
  x.listener.emit("message", pic("5000000010", "a")); await new Promise((r) => { setTimeout(r, 50); }); assert.equal(calls, 0); // chưa bật thì không tải gì
  x.core.setHistory({ images: true }); await wait(() => saved() === 1, "ảnh đã có trong sổ");
  x.listener.emit("message", pic("5000000011", "b")); x.listener.emit("message", pic("5000000012", "c", { ttl: 1000 })); x.listener.emit("message", pic("5000000013", "mat"));
  await wait(() => saved() === 2 && !x.core.images.waiting, "ảnh mới");
  web = {}; calls = 0;
  const v = await x.call("view_image", { threadId: G, msgId: "5000000010" }); assert.deepEqual([v.mimeType, v.width, v.height, v.base64, calls], ["image/png", 2, 3, PNG.toString("base64"), 0]);
  await assert.rejects(x.call("view_image", { threadId: G, msgId: "5000000013" }), { code: "image_unavailable" });
  const disk = () => Buffer.concat(fs.readdirSync(x.dir).filter((f) => /\.db/.test(f)).map((f) => fs.readFileSync(path.join(x.dir, f))));
  assert.ok(!disk().includes(PNG));
  x.listener.emit("undo", { threadId: G, isGroup: true, data: { uidFrom: U, content: { globalMsgId: "5000000010" } } });
  assert.equal(saved(), 1); assert.equal(x.core.archive.image(G, "5000000010"), null); // thu hồi thì ảnh mất theo
  assert.equal(x.core.setHistory({ images: false }).savedImages, 0); assert.equal(x.core.archive.image(G, "5000000011"), null); assert.equal(conf.history.images, false);
  assert.equal((await x.call("list_messages", { threadId: G })).items.length, 4); // chỉ xoá ảnh, tin còn nguyên
});

test("giữ ảnh: thu hồi hay đăng xuất trong lúc đang tải thì không lưu; quá hạn thì xoá", async () => {
  let go; const x = boot("anh2", { fetch: () => new Promise((r) => { go = () => r(new Response(PNG)); }), conf: { history: { on: true, days: 365, images: true } } });
  await x.session.restore();
  const pic = (id, ts = Date.now()) => row(G, id, ts, { msgType: "chat.photo", content: { href: at(id) } });
  x.listener.emit("message", pic("5000000020")); await wait(() => go, "đang tải");
  x.listener.emit("undo", { threadId: G, isGroup: true, data: { uidFrom: U, content: { globalMsgId: "5000000020" } } }); go(); go = null;
  await wait(() => !x.core.images.waiting, "tải xong"); assert.equal(x.core.archive.status().savedImages, 0);
  x.listener.emit("message", pic("5000000021", Date.now() - 2 * DAY)); await wait(() => go, "đang tải"); go(); go = null; await wait(() => x.core.archive.status().savedImages === 1, "đã giữ");
  x.core.setHistory({ days: 1 }); assert.equal(x.core.archive.status().savedImages, 0);
  x.listener.emit("message", pic("5000000022")); await wait(() => go, "đang tải"); await x.session.logout(); go(); await new Promise((r) => { setTimeout(r, 40); }); assert.equal(x.core.archive.ready, false);
});

test("chỉ chủ mới bật giữ ảnh và thôi chờ được", async () => {
  const x = boot("quyen"), keys = new Keys(x.dir); await x.session.restore();
  const owner = keys.add({ name: "chu", levels: ["read", "owner"] }), agent = keys.add({ name: "a", levels: ["read"] });
  const server = createServer({ core: x.core, keys, session: x.session }); await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  const go = async (m, p, k, body) => (await fetch(`http://127.0.0.1:${server.address().port}${p}`, { method: m, headers: { authorization: `Bearer ${k.secret}`, "content-type": "application/json" }, body: body && JSON.stringify(body) })).status;
  try {
    assert.deepEqual([await go("PUT", "/v1/history", agent, { images: true }), await go("DELETE", "/v1/session/sync", agent), await go("PUT", "/v1/history", owner, { images: "co" })], [403, 403, 400]);
    assert.equal(x.conf.history?.images ?? false, false);
    assert.deepEqual([await go("PUT", "/v1/history", owner, { images: true }), await go("DELETE", "/v1/session/sync", owner)], [200, 200]); assert.equal(x.conf.history.images, true);
  } finally { server.close(); }
});
