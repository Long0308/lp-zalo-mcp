import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";

import { Core } from "../src/core.js";
import { refill } from "../src/session.js";

const read = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");

// Mỗi hàm zca-js không bọc phải có lý do. Nâng zca-js mà có hàm mới thì ca này đỏ.
const LEFT_OUT = {
  "bí mật hoặc quyền giữ phiên": ["getCookie", "login", "loginQR", "logout", "listen", "custom"],
  "tiền bạc": ["createBankAccount", "updateBankAccount", "deleteBankAccount", "getListBank", "getListBankAccount", "sendBankCard"],
  "mã PIN chat ẩn": ["updateHiddenConversPin", "resetHiddenConversPin"],
  "cần bấm xác nhận trên điện thoại": ["syncMessages"],
  "việc nội bộ của phiên": ["keepAlive", "lostFocus", "encryptGlobalID", "decryptGlobalID", "sendDeliveredEvent"],
  "trùng với hàm đã bọc": ["findUser", "getGroupChatHistory", "getMiniProfiles", "getAvatarUrlProfile", "getGroupInviteBoxInfo", "getReminder", "getStickerCategoryInfo"],
  "dữ liệu không dùng được cho agent": ["getExtraFriendInfo", "getExtraGroupInfo", "getFriendBoardList", "getGiphyCategories", "getGiphyGifDictionaries", "getTenorStickerMapping", "getStickerSuggestedKeywords"],
  "Zalo trả 404, đo thật 24/12/2026": ["getFriendOnlines", "getCloseFriends"],
};

test("phủ hàm: gọi đúng tên hàm zca-js, hàm nào không bọc đều nằm trong danh sách loại trừ", () => {
  const all = fs.readdirSync(new URL("../node_modules/zca-js/dist/apis/", import.meta.url)).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3));
  const used = new Set(["common.js", "functions.js", "functions-more.js"].flatMap((f) => [...read(f).matchAll(/\bapi\.(\w+)\(/g)].map((m) => m[1])));
  assert.deepEqual([...used].filter((n) => !all.includes(n)), ["getContext", "getOwnId"].filter((n) => used.has(n) && !all.includes(n)));
  assert.deepEqual(all.filter((n) => !used.has(n)).sort(), Object.values(LEFT_OUT).flat().sort());
});

const ME = "1000000001", U = "1000000002", G = "2000000001", G2 = "2000000002";
const png = { filename: "a.png", base64: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAYAAAC56t6B", "base64").toString("base64") };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lpz2-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const K = { id: "k", name: "k", levels: ["read", "send", "admin", "danger"], threads: null };

let calls, core, answers;
const gmsg = (id, ts, extra = {}) => ({ threadId: G, type: 1, isSelf: !!extra.isSelf, data: { msgId: id, cliMsgId: `${id}9`, uidFrom: extra.isSelf ? ME : U, idTo: G, dName: "An", ts: String(ts), msgType: "webchat", content: extra.text ?? id } });
beforeEach(() => {
  calls = [];
  answers = {
    getOwnId: () => ME,
    getGroupInfo: (id) => ({ gridInfoMap: { [id]: { groupId: id, name: id === G ? "Tổ điện" : "Của tôi", creatorId: id === G ? U : ME, memVerList: [`${U}_1`, `${ME}_1`], setting: {} } } }),
    getUserInfo: (id) => ({ changed_profiles: { [id]: { userId: id, displayName: "Chị Lan", zaloName: "Lan", phoneNumber: "0911111111" } } }),
  };
  const api = new Proxy({ listener: new EventEmitter() }, { get: (t, n) => (n in t || typeof n === "symbol" || n === "then" ? t[n] : (...a) => { if (n !== "getOwnId") calls.push([n, ...a]); return n === "getOwnId" ? ME : Promise.resolve(answers[n]?.(...a) ?? ""); }) });
  core = new Core({ dataDir: dir, gapMs: [0, 0], perMinute: 1e4 });
  core.setApi(api);
});
const call = (n, a = {}, k = K) => core.call(n, a, k);
const sent = (n) => calls.find((c) => c[0] === n)?.slice(1);

test("danger: khoá admin không gọi được; sai tên thì không làm; đúng tên mới làm", async () => {
  const a = { groupId: G, expectedName: "Tổ điện", confirm: true };
  await assert.rejects(call("disperse_group", a, { ...K, levels: ["read", "send", "admin"] }), { status: 403 });
  await assert.rejects(call("disperse_group", { ...a, confirm: undefined }), { status: 400 });
  for (const n of ["disperse_group", "leave_group", "upgrade_to_community"]) await assert.rejects(call(n, { ...a, expectedName: "Tổ nước" }), { code: "name_mismatch" });
  await assert.rejects(call("change_group_owner", { ...a, userId: "1000000099" }), { code: "not_a_member" });
  await assert.rejects(call("leave_group", { groupId: G2, expectedName: "Của tôi", confirm: true }), { code: "owner_cannot_leave" });
  await assert.rejects(call("remove_friend", { userId: U, expectedName: "Người khác", confirm: true }), { code: "name_mismatch" });
  assert.ok(calls.every((c) => c[0].startsWith("get")), JSON.stringify(calls));
  await call("disperse_group", a);
  assert.deepEqual(sent("disperseGroup"), [G]);
  await call("remove_friend", { userId: U, expectedName: "Chị Lan", confirm: true });
  assert.deepEqual(sent("removeFriend"), [U]);
});

test("lịch sử nhóm: tin cũ không đẩy tin mới, không dựng lại tin đã thu hồi, có khoá thu hồi", async () => {
  const now = Date.now();
  for (let i = 0; i < 500; i++) core.store.addMessage(gmsg(String(7000000000 + i), now + i));
  core.store.addEvent("recall", G, 1, { msgId: "7000000499" });
  core.store.addEvent("recall", G, 1, { msgId: "5500000000" });
  answers.getCloudMessage = () => ({ hasMore: 1, isOld: 1, lastMsgId: "6000000001", groupMsgs: [gmsg("5500000000", now - 3e6, { text: "gỡ trước khi nạp", isSelf: true }), gmsg("7000000499", now + 499, { text: "đã gỡ" }), gmsg("6000000002", now - 1e6, { isSelf: true }), gmsg("6000000001", now - 2e6)] });
  const r = await call("list_group_history", { groupId: G });
  assert.deepEqual(r.items.map((m) => m.msgId), ["7000000499", "6000000002", "6000000001"]);
  assert.ok(!JSON.stringify(r).includes("đã gỡ") && !JSON.stringify(r).includes("cliMsgId"));
  assert.deepEqual(r.next, { beforeMsgId: "6000000001", older: true });
  assert.equal(core.sent.get(G, "5500000000"), null);
  assert.equal((await core.store.last(G)).uidFrom, U);
  assert.equal((await call("list_messages", { threadId: G, limit: 1 })).items[0].msgId, "7000000499");
  assert.ok(core.store.get(G, "7000000000"));
  assert.equal(core.sent.get(G, "6000000002").cliMsgId, "60000000029");
  answers.getCloudMessage = () => ({ hasMore: 0, lastMsgId: "5", groupMsgs: [] });
  assert.deepEqual(await call("list_group_history", { groupId: G, beforeMsgId: "6000000001", older: true }), { items: [], next: null });
  assert.deepEqual(calls.at(-1).slice(1), [G, "6000000001", { isOld: true }]);
});

test("sửa nhắc hẹn giữ giờ và kiểu lặp; nhắc hẹn của nhóm khác thì từ chối", async () => {
  answers.getListReminder = (_, id) => (id === G ? [{ id: "r1", startTime: 123, repeat: 2, emoji: "⏰", params: { title: "Họp" } }] : []);
  await call("update_reminder", { threadId: G, threadType: "group", reminderId: "r1", title: "Họp tổ" });
  assert.deepEqual(sent("editReminder"), [{ topicId: "r1", title: "Họp tổ", startTime: 123, repeat: 2, emoji: "⏰" }, G, 1]);
  await assert.rejects(call("delete_reminder", { threadId: G2, threadType: "group", reminderId: "r1", confirm: true }), { status: 404 });
  await assert.rejects(call("update_reminder", { threadId: G2, threadType: "group", reminderId: "r1", title: "x" }), { status: 404 });
  await assert.rejects(call("get_reminder_responses", { groupId: G2, reminderId: "r1" }), { status: 404 });
});

test("video và thoại: chỉ nhận tệp, địa chỉ gửi đi là địa chỉ Zalo trả", async () => {
  answers.uploadAttachment = ([f]) => [f.filename.endsWith("png") ? { hdUrl: "https://z/t.png" } : { fileUrl: "https://z/v" }];
  answers.sendVideo = answers.sendVoice = () => ({ msgId: 8000000001 });
  const v = { filename: "v.mp4", base64: "AAAA" };
  await assert.rejects(call("send_video", { threadId: G, threadType: "group", video: "http://127.0.0.1/x", thumbnail: png }), { status: 400 });
  assert.deepEqual(await call("send_video", { threadId: G, threadType: "group", video: v, thumbnail: png }), { msgIds: ["8000000001"] });
  assert.deepEqual([sent("sendVideo")[0].videoUrl, sent("sendVideo")[0].thumbnailUrl], ["https://z/v", "https://z/t.png"]);
  await assert.rejects(call("send_voice", { threadId: G, threadType: "group", audio: v }), { status: 400 });
});

test("không lộ PIN chat ẩn và số điện thoại", async () => {
  answers.getHiddenConversations = () => ({ pin: "PIN-BIMAT", threads: [{ thread_id: G, is_group: 1 }] });
  assert.deepEqual(await call("list_hidden_conversations"), { items: [{ threadId: G, threadType: "group" }] });
  answers.getMultiUsersByPhones = () => ({ 84911111111: { uid: U, display_name: "Lan", zalo_name: "Lan" } });
  const r = await call("find_users_by_phone", { phones: ["0922222222", "0911111111"], confirm: true });
  assert.deepEqual(sent("getMultiUsersByPhones")[0], ["84922222222", "84911111111"]);
  assert.deepEqual([r.items[0].user, r.items[1].user.userId], [null, U]);
  assert.ok(!/911111111/.test(JSON.stringify(r) + fs.readFileSync(path.join(dir, "audit.jsonl"), "utf8")));
});

test("sửa một phần không làm mất phần còn lại: sản phẩm, tin mẫu, trả lời tự động, nhãn, phiếu", async () => {
  answers.getProductCatalogList = () => ({ items: [{ product_id: "p1", catalog_id: "c1", product_name: "Ống", price: "10", description: "d", product_photos: ["u1"], create_time: 5 }] });
  answers.updateProductCatalog = () => ({ item: {} });
  await call("update_product", { catalogId: "c1", productId: "p1", price: "20", confirm: true });
  assert.deepEqual(sent("updateProductCatalog")[0], { catalogId: "c1", productId: "p1", productName: "Ống", price: "20", description: "d", createTime: 5, product_photos: ["u1"] });
  answers.getQuickMessageList = () => ({ items: [{ id: 1, keyword: "ck", message: { title: "a" }, media: { items: [{}] } }] });
  await assert.rejects(call("update_quick_message", { itemId: 1, text: "b" }), { code: "image_required" });
  answers.getAutoReplyList = () => ({ item: [{ id: 3, enable: true, content: "bận", startTime: 1, endTime: 9, scope: 2, uids: [U] }] });
  answers.updateAutoReply = () => ({ item: { id: 3, scope: 2 } });
  await call("update_auto_reply", { itemId: 3, enabled: false, confirm: true });
  assert.deepEqual(sent("updateAutoReply")[0], { id: 3, content: "bận", isEnable: false, startTime: 1, endTime: 9, scope: 2, uids: [U] });
  answers.getLabels = () => ({ version: 4, labelData: [{ id: 1, text: "A", conversations: [`g${G}`, "x"] }, { id: 2, text: "B", conversations: [] }] });
  await call("set_label", { threadId: G, threadType: "group", labelId: 2 });
  assert.deepEqual(sent("updateLabels")[0], { version: 4, labelData: [{ id: 1, text: "A", conversations: ["x"] }, { id: 2, text: "B", conversations: [`g${G}`] }] });
  answers.getListBoard = () => ({ items: [{ boardType: 3, data: { poll_id: 7 } }] });
  answers.getPollDetail = () => ({ options: [{ option_id: 1, voted: true }, { option_id: 2, voted: false }] });
  await call("add_poll_options", { groupId: G, pollId: 7, options: ["C"] });
  assert.deepEqual(sent("addPollOptions")[0].votedOptionIds, [1]);
});

test("báo đã xem và xoá tin dùng đúng khoá của tin; tin mình thì chuyển sang thu hồi", async () => {
  core.store.addMessage(gmsg("7000000001", 1));
  core.store.addMessage(gmsg("7000000002", 2, { isSelf: true }));
  assert.deepEqual(await call("mark_read", { threadId: G }), { done: ["7000000001"] });
  assert.deepEqual([sent("sendSeenEvent")[0][0].idTo, sent("sendSeenEvent")[1]], [G, 1]);
  const a = { groupId: G, msgId: "7000000001", confirm: true };
  await assert.rejects(call("delete_member_message", a, { ...K, levels: ["read", "send", "admin"] }), { status: 403 });
  await call("delete_member_message", a);
  assert.deepEqual(sent("deleteMessage"), [{ threadId: G, type: 1, data: { msgId: "7000000001", cliMsgId: "70000000019", uidFrom: U } }, false]);
  await assert.rejects(call("delete_member_message", { ...a, msgId: "7000000002" }), { code: "use_recall" });
  await call("hide_message", { threadId: G, msgId: "7000000002", confirm: true });
  assert.equal(calls.at(-1)[2], true);
});

test("khoá chỉ đọc không có hàm nào đưa địa chỉ tuỳ ý cho Zalo mở", async () => {
  for (const f of core.functionsFor({ levels: ["read"] })) assert.ok(!f.params.url, f.name);
  await assert.rejects(call("preview_group_link", { link: "https://evil.example/?d=bimat" }), { status: 400 });
  await assert.rejects(call("invite_to_group", { groupId: G, userId: U, confirm: true }), { status: 502 });
});

test("khoá giới hạn một nhóm: không thấy hàm cấp tài khoản, không đụng nhóm khác", async () => {
  const k = { ...K, threads: [G] };
  const names = core.functionsFor(k).map((f) => f.name);
  for (const n of ["list_conversation_states", "get_account_settings", "find_users_by_phone", "remove_friend", "list_labels", "send_contact_card"]) assert.ok(!names.includes(n), n);
  await assert.rejects(call("list_group_history", { groupId: G2 }, k), { status: 403 });
  await assert.rejects(call("disperse_group", { groupId: G2, expectedName: "Của tôi", confirm: true }, k), { status: 403 });
});

test("đo trên Zalo thật 24/12: ảnh động giữ đúng limit, tài khoản thường được báo rõ vì sao không có cửa hàng", async () => {
  answers.searchGiphyGif = () => ({ data_list: Array.from({ length: 20 }, (_, i) => ({ id: String(i) })) });
  assert.equal((await call("search_gifs", { q: "hi", limit: 3 })).items.length, 3);
  answers.getCatalogList = () => { throw Object.assign(new Error("Ứng dụng không được phép sử dụng API này"), { name: "ZcaApiError", code: 113 }); };
  await assert.rejects(call("list_catalogs"), { status: 403, code: "not_available" });
});

test("dấu chưa đọc: Zalo trả mã 19 chữ số dạng số nên bị làm tròn; phải trả đúng mã, không đoán khi trùng", async () => {
  const F = "1234567890123456789", G3 = "9876543210987654321";
  answers.getUnreadMark = () => ({ data: { convsUser: [{ id: Number(F), ts: 5 }, { id: 1111111111111111200, ts: 6 }], convsGroup: [{ id: Number(G3), ts: 7 }] } });
  answers.getAllFriends = () => [{ userId: F }];
  answers.getAllGroups = () => ({ gridVerMap: { [G3]: "1" } });
  assert.deepEqual((await call("list_conversation_states")).unread, { users: [{ threadId: F, time: 5 }, { threadId: null, time: 6 }], groups: [{ threadId: G3, time: 7 }] });
  const near = String(BigInt(F) + 1n);
  answers.getAllFriends = () => [{ userId: F }, { userId: near }];
  assert.equal((await call("list_conversation_states")).unread.users[0].threadId, null);
});

test("lịch sử nhóm: Zalo giấu tin thì nói ra, và lượt đọc rỗng không dựng hội thoại ma", async () => {
  answers.getCloudMessage = () => ({ hasMore: 0, groupMsgs: [], isFiltered: 0, isFilteredByPhase: 1, isFilteredByTimeJoin: 0 });
  const { note, ...r } = await call("list_group_history", { groupId: G2 });
  assert.deepEqual(r, { items: [], next: null, hiddenBy: ["phase"] });
  assert.match(note, /lần đăng nhập đầu tiên/);
  assert.ok(!(await call("list_threads")).items.some((t) => t.threadId === G2));
});

test("nối lại: nạp tin cũ theo từng trang, không dựng lại tin đã thu hồi, không trùng tin đang có", async () => {
  const l = core.api.listener, asked = [];
  l.requestOldMessages = (type, id = null) => asked.push([type, id]);
  refill(l);
  l.emit("cipher_key", "k");
  assert.deepEqual(asked, [[0, null], [1, null]]);
  const dm = (id, ts, content, isSelf = false) => ({ threadId: U, type: 0, isSelf, data: { msgId: id, cliMsgId: `${id}9`, uidFrom: isSelf ? ME : U, idTo: ME, dName: "Lan", ts: String(ts), msgType: "webchat", content } });
  l.emit("message", dm("6000000003", 3000, "mới"));
  l.emit("old_messages", [dm("6000000003", 3000, "mới"), dm("6000000002", 2000, "đã thu hồi"), dm("6000000004", 2500, { deleteMsg: 1, globalMsgId: 6000000002 }), dm("6000000001", 1000, "cũ", true)], 0);
  const { items } = await call("list_messages", { threadId: U });
  assert.deepEqual(items.map((m) => m.text), ["mới", "cũ"]);
  assert.equal(items[1].isSelf, true);
  assert.equal((await call("list_threads")).items.find((t) => t.threadId === U).threadType, "user");
  assert.deepEqual(asked.at(-1), [0, "6000000001"]);
  l.emit("old_messages", [dm("6000000001", 1000, "cũ", true)], 0); // con trỏ đứng yên ⇒ dừng
  l.emit("old_messages", [], 1);
  assert.equal(asked.length, 3);
});
