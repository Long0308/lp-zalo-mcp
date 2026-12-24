// SỔ HÀM — nguồn duy nhất. REST, OpenAPI và MCP đều sinh ra từ danh sách này.
//
// level:  read  = chỉ đọc
//         send  = gửi/sửa nội dung của chính tài khoản
//         admin = đụng tới thành viên, cài đặt nhóm, bạn bè, hồ sơ (bắt buộc confirm: true)
//         danger = không hoàn tác được: giải tán, rời, chuyển nhóm, huỷ bạn, xoá hội thoại (confirm + đúng tên)
//
// CỐ Ý KHÔNG KHAI: cookie, đăng nhập/đăng xuất, tài khoản ngân hàng và thẻ ngân hàng, mã PIN chat ẩn.
// Muốn thêm hàm: thêm MỘT mục ở đây hoặc functions-more.js + một ca trong test/.
import { Reactions, ReminderRepeatMode, ThreadType } from "zca-js";

import {
  str, int, bool, list, ID, threadId, groupId, userId, msgId, threadType, limit, text, kindOf, splitIds,
  groupInfo, shortGroup, shortPoll, shortUser, board, pollInGroup, reminderIn, mentionsOf, keyOf, sendText, sendFiles, documentsId,
  file, messageBody, fileBody, query, ok, filterRows,
} from "./common.js";
import { HttpError } from "./errors.js";
import { loadImage } from "./images.js";
import { MORE } from "./functions-more.js";
import { vnTime } from "./schedules.js";

// Giờ không ghi múi giờ được hiểu là giờ Việt Nam. Mốc cuối ghi tới phút thì tính hết phút đó.
const isoTime = (desc) => str(desc, { pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,3})?)?(Z|[+-]\\d{2}:\\d{2})?$" });
function toMs(name, v, end = false) {
  const [, day, hm, sec, zone] = v.match(/^(.{10})T(.{5})(:\d{2}(?:\.\d+)?)?(.*)$/);
  const t = Date.parse(`${day}T${hm}${sec ?? (end ? ":59.999" : ":00")}${zone || "+07:00"}`);
  if (Number.isNaN(t)) throw new HttpError(400, "invalid_argument", `${name}: ngày giờ không có thật`);
  return t;
}

// Tin của chính tài khoản này trong khoảng thời gian. Lọc theo chữ chỉ được với tin sổ còn giữ nội dung.
function sentInRange(ctx, a) {
  const from = toMs("from", a.from), to = toMs("to", a.to, true);
  if (from > to) throw new HttpError(400, "invalid_argument", "from phải trước to");
  const q = a.q?.toLowerCase();
  return ctx.sent.range(a.threadId, from, to)
    .map((r) => ({ ...r, text: ctx.store.get(a.threadId, r.msgId)?.text ?? null }))
    .filter((r) => !q || r.text?.toLowerCase().includes(q));
}
// Trong khoảng đang xem có lúc cổng không nhận được tin thì nói ra, để "không thấy" không bị hiểu là "không có".
function mayMiss(ctx, a, items, type) {
  const { from, to } = between(a), full = items.length >= a.limit;
  const gaps = ctx.store.gaps({ type, from: Math.max(from || 0, full ? items.at(-1).time : 0), to: to || Infinity });
  return gaps.length ? { gaps: gaps.slice(0, 5).map((g) => ({ ...g, from: vnTime(g.from), to: vnTime(g.to) })), gapNote: "Có thể thiếu tin trong các khoảng này vì lúc đó cổng không chạy. Tin nhóm lấy thêm bằng list_group_history, chat riêng phải lấy từ điện thoại (sync_history, nếu có). Nói cho người dùng biết nếu ảnh hưởng tới câu trả lời." } : {};
}
const MAX_RECALL = 20;
const between = (a) => ({ from: a.from && toMs("from", a.from), to: a.to && toMs("to", a.to, true) });
const range = { from: isoTime("Từ lúc, vd 2026-12-24T15:40 (giờ Việt Nam)"), to: isoTime("Đến hết lúc, vd 2026-12-24T16:00"), q: str("Chỉ lấy tin có chữ này") };

// zca-js gửi ĐỦ các cờ này mỗi lần, cờ nào thiếu thành 0 (tắt) ⇒ phải đọc cài đặt hiện tại rồi ghép thay đổi lên.
const SETTING_FLAGS = ["blockName", "signAdminMsg", "setTopicOnly", "enableMsgHistory", "joinAppr", "lockCreatePost", "lockCreatePoll", "lockSendMsg", "lockViewMember"];

// Zalo trả 200 cả khi có người không thêm/mời ra được ⇒ nói rõ ai xong, ai không.
const byMember = (ids, errorIds) => {
  const bad = new Set((errorIds ?? []).map(String));
  return { done: ids.filter((i) => !bad.has(i)), failed: ids.filter((i) => bad.has(i)) };
};
const REVIEW_REASON = { 166: "không đủ quyền", 170: "không còn trong danh sách chờ", 178: "đã ở trong nhóm" };

const REPEAT = { none: ReminderRepeatMode.None, daily: ReminderRepeatMode.Daily, weekly: ReminderRepeatMode.Weekly, monthly: ReminderRepeatMode.Monthly };

export const FUNCTIONS = [
  // ── Tài khoản, danh bạ ────────────────────────────────────────────────
  { name: "get_account", level: "read", method: "GET", path: "/v1/account", summary: "Tài khoản Zalo đang ghép với cổng",
    run: async (ctx) => {
      const p = (await ctx.api.fetchAccountInfo())?.profile ?? {};
      return { ...shortUser(p), documentsThreadId: ctx.api.getContext()?.loginInfo?.send2me_id ?? null };
    } },
  { name: "list_friends", level: "read", method: "GET", path: "/v1/friends", summary: "Danh sách bạn bè", params: query,
    run: async (ctx, a) => filterRows((await ctx.api.getAllFriends()).map(shortUser), a, (u) => `${u.displayName} ${u.zaloName}`) },
  { name: "get_user", level: "read", method: "GET", path: "/v1/users/{userId}", summary: "Hồ sơ công khai của một người", params: { userId },
    run: async (ctx, a) => {
      const u = Object.values((await ctx.api.getUserInfo(a.userId))?.changed_profiles ?? {})[0];
      if (!u) throw new HttpError(404, "user_not_found", "Không thấy người này.");
      return shortUser(u);
    } },
  { name: "send_friend_request", level: "admin", method: "POST", path: "/v1/friend-requests", summary: "Gửi lời mời kết bạn",
    params: { userId, message: str("Lời nhắn", { maxLength: 150 }) }, required: ["message"],
    run: async (ctx, a) => ok(await ctx.api.sendFriendRequest(a.message, a.userId)) },
  { name: "accept_friend_request", level: "admin", method: "PUT", path: "/v1/friend-requests/{userId}", summary: "Chấp nhận lời mời kết bạn",
    params: { userId }, run: async (ctx, a) => ok(await ctx.api.acceptFriendRequest(a.userId)) },

  // ── Tin nhắn ──────────────────────────────────────────────────────────
  { name: "list_threads", level: "read", method: "GET", path: "/v1/threads", summary: "Các hội thoại đã có tin, mới nhất trước", params: { limit },
    run: async (ctx, a) => ({ items: ctx.store.threads(a.limit, ctx.namedThreads) }) },
  { name: "list_messages", level: "read", method: "GET", path: "/v1/threads/{threadId}/messages",
    summary: "Tin của một nhóm hoặc chat riêng, mới nhất trước. Lọc theo chữ và khoảng thời gian", params: { threadId, ...query, from: range.from, to: range.to },
    run: async (ctx, a) => {
      const items = await ctx.addNames(await ctx.store.messages(a.threadId, { ...a, ...between(a) }));
      return { items, ...mayMiss(ctx, a, items, ctx.store.typeOf(a.threadId)) };
    } },
  { name: "search_messages", level: "read", method: "GET", path: "/v1/messages",
    summary: "Tìm tin trong mọi hội thoại được đọc, mới nhất trước. Gõ không dấu cũng ra tin có dấu",
    params: { q: str("Các chữ cần có trong tin"), threadId: { ...threadId, description: "Chỉ tìm trong hội thoại này" }, senderId: { ...userId, description: "Chỉ tin của người này" }, from: range.from, to: range.to, limit }, required: ["q"],
    run: async (ctx, a) => {
      const r = await ctx.store.search({ ...a, ...between(a), threads: a.threadId ? [a.threadId] : ctx.allowedThreads });
      return { items: await ctx.addNames(r.items), more: r.more, ...mayMiss(ctx, a, r.items, a.threadId && ctx.store.typeOf(a.threadId)),
        ...(!a.threadId && ctx.readPlaces !== undefined && { note: `Mới tìm trong ${ctx.readPlaces} nơi người dùng đã cho đọc. Muốn tìm ở nơi khác thì gọi lại với threadId của nơi đó, người dùng sẽ được hỏi.` }) };
    } },
  { name: "list_attachments", level: "read", method: "GET", path: "/v1/threads/{threadId}/attachments",
    summary: "Tệp, ảnh và link trong một hội thoại",
    params: { threadId, kind: { type: "string", enum: ["file", "image", "link"], description: "Chỉ lấy một loại" }, ...query },
    run: async (ctx, a) => ({ items: await ctx.store.attachments(a.threadId, a) }) },
  { name: "view_image", level: "read", method: "GET", path: "/v1/threads/{threadId}/messages/{msgId}/image",
    summary: "Xem ảnh trong một tin. Dùng khi tin có attachment.kind là image và cần biết ảnh có gì",
    params: { threadId, msgId: { ...msgId, pattern: "^c?[0-9]{5,25}$" } }, run: async (ctx, a) => {
      const m = keyOf(ctx, a), saved = ctx.store.image(a.threadId, a.msgId);
      if (saved) return saved;
      const got = await loadImage(m, ctx.fetch);
      ctx.store.keepImage(a.threadId, m, got);
      return got;
    } },
  { name: "send_message", level: "send", method: "POST", path: "/v1/threads/{threadId}/messages",
    summary: "Gửi tin chữ, có thể nhắc tên và trích dẫn", params: { threadId, threadType, ...messageBody }, required: ["text"],
    run: (ctx, a) => sendText(ctx, a.threadId, kindOf(a.threadType), a) },
  { name: "send_files", level: "send", method: "POST", path: "/v1/threads/{threadId}/files", summary: "Gửi ảnh hoặc tệp",
    params: { threadId, threadType, ...fileBody }, required: ["files"],
    run: (ctx, a) => sendFiles(ctx, a.threadId, kindOf(a.threadType), a) },
  { name: "send_link", level: "send", method: "POST", path: "/v1/threads/{threadId}/links", summary: "Gửi link kèm khung xem trước",
    params: { threadId, threadType, url: str("Địa chỉ http(s)", { pattern: "^https?://", maxLength: 2000 }), text: text("Lời kèm") }, required: ["url"],
    run: async (ctx, a) => ({ msgIds: [String((await ctx.api.sendLink({ link: a.url, msg: a.text }, a.threadId, kindOf(a.threadType))).msgId)] }) },
  { name: "send_sticker", level: "send", method: "POST", path: "/v1/threads/{threadId}/stickers", summary: "Gửi sticker theo từ khoá, hoặc đúng stickerId lấy từ search_stickers",
    params: { threadId, threadType, keyword: str("Từ khoá, vd: chào, cảm ơn"), stickerId: int("ID sticker", { minimum: 1 }) },
    run: async (ctx, a) => {
      if (!a.keyword === !a.stickerId) throw new HttpError(400, "invalid_argument", "Khai đúng một trong hai: keyword hoặc stickerId.");
      const id = a.stickerId ?? (await ctx.api.getStickers(a.keyword))?.[0];
      const [s] = id ? (await ctx.api.getStickersDetail(id)) ?? [] : [];
      if (!s) throw new HttpError(404, "sticker_not_found", `Không có sticker cho "${a.keyword ?? a.stickerId}".`);
      return { msgIds: [String((await ctx.api.sendSticker({ id: s.id, cateId: s.cateId, type: s.type }, a.threadId, kindOf(a.threadType))).msgId)] };
    } },
  { name: "set_reaction", level: "send", method: "PUT", path: "/v1/threads/{threadId}/messages/{msgId}/reaction", summary: "Thả cảm xúc vào một tin",
    params: { threadId, msgId, icon: { type: "string", enum: Object.keys(Reactions).filter((k) => k !== "NONE"), description: "Tên cảm xúc" } }, required: ["icon"],
    run: (ctx, a) => react(ctx, a, Reactions[a.icon]) },
  { name: "remove_reaction", level: "send", method: "DELETE", path: "/v1/threads/{threadId}/messages/{msgId}/reaction", summary: "Gỡ cảm xúc đã thả",
    params: { threadId, msgId }, run: (ctx, a) => react(ctx, a, Reactions.NONE) },
  { name: "forward_message", level: "send", method: "POST", path: "/v1/threads/{threadId}/messages/{msgId}/forward",
    summary: "Chuyển tiếp nội dung chữ của một tin sang hội thoại khác", targets: "toThreadIds",
    params: { threadId, msgId, toThreadIds: list(threadId, "Hội thoại nhận", { maxItems: 5 }), threadType }, required: ["toThreadIds"],
    run: async (ctx, a) => {
      const m = keyOf(ctx, a);
      if (!m.text) throw new HttpError(422, "not_text", "Chỉ chuyển tiếp được tin chữ.");
      const r = await ctx.api.forwardMessage({ message: m.text }, a.toThreadIds, kindOf(a.threadType));
      return { sent: r?.success?.length ?? 0, failed: r?.fail ?? [] };
    } },
  { name: "recall_message", level: "send", confirm: true, method: "DELETE", path: "/v1/threads/{threadId}/messages/{msgId}", summary: "Thu hồi tin do chính tài khoản này gửi",
    params: { threadId, msgId },
    run: async (ctx, a) => {
      const own = ctx.sent.get(a.threadId, a.msgId);
      if (!own && !keyOf(ctx, a).isSelf) throw new HttpError(403, "not_own_message", "Chỉ thu hồi được tin của chính tài khoản này.");
      if (!own) throw new HttpError(409, "recall_key_missing", "Tin này thiếu khoá thu hồi.");
      const r = await ctx.api.undo({ msgId: own.msgId, cliMsgId: own.cliMsgId }, a.threadId, own.type);
      ctx.sent.remove(own.msgId);
      ctx.store.recalled(a.threadId, own.msgId);
      return ok(r);
    } },
  { name: "list_sent_messages", level: "read", method: "GET", path: "/v1/threads/{threadId}/sent-messages",
    summary: "Tin do tài khoản này gửi trong một khoảng thời gian, còn khoá thu hồi. Gọi trước recall_messages để xem trước",
    params: { threadId, ...range }, required: ["from", "to"],
    run: async (ctx, a) => {
      const rows = sentInRange(ctx, a);
      return { total: rows.length, items: rows.slice(0, 200).map((r) => ({ msgId: r.msgId, time: vnTime(r.time), msgType: r.msgType, text: r.text })) };
    } },
  { name: "recall_messages", level: "send", method: "POST", path: "/v1/threads/{threadId}/recalls", confirm: true,
    summary: `Thu hồi các tin của chính tài khoản này trong một khoảng thời gian, tối đa ${MAX_RECALL} tin mỗi lần`,
    params: { threadId, ...range, expectedCount: int("Số tin người dùng đã thấy ở list_sent_messages. Khác số thật thì không thu hồi tin nào", { minimum: 1, maximum: MAX_RECALL }) },
    required: ["from", "to", "expectedCount"],
    run: async (ctx, a) => {
      const rows = sentInRange(ctx, a);
      if (!rows.length) throw new HttpError(404, "no_messages", "Không có tin nào của tài khoản này trong khoảng thời gian đó.");
      if (rows.length !== a.expectedCount) throw new HttpError(409, "count_mismatch", `Khoảng này có ${rows.length} tin, không phải ${a.expectedCount}. Chưa thu hồi tin nào, hãy xem lại danh sách.`);
      const done = [], failed = [];
      for (const [i, r] of rows.entries()) {
        if (i) await ctx.pause();
        try {
          await ctx.api.undo({ msgId: r.msgId, cliMsgId: r.cliMsgId }, a.threadId, r.type);
          ctx.sent.remove(r.msgId);
          ctx.store.recalled(a.threadId, r.msgId);
          done.push(r.msgId);
        } catch (e) { failed.push({ msgId: r.msgId, code: e?.code ?? null, message: e?.message ?? "lỗi" }); }
      }
      return { done, failed };
    } },
  { name: "list_events", level: "read", method: "GET", path: "/v1/threads/{threadId}/events",
    summary: "Cảm xúc, thu hồi và thay đổi nhóm vừa xảy ra", params: { threadId, limit },
    run: async (ctx, a) => ({ items: ctx.store.events(a.threadId, a.limit) }) },

  // ── My Documents (của tài khoản đang ghép) ────────────────────────────
  { name: "list_documents", level: "read", method: "GET", path: "/v1/documents", summary: "Tệp, ảnh, link trong My Documents", wide: true,
    params: { kind: { type: "string", enum: ["file", "image", "link"], description: "Chỉ lấy một loại" }, ...query },
    run: async (ctx, a) => ({ items: await ctx.store.attachments(documentsId(ctx), a) }) },
  { name: "add_document_note", level: "send", method: "POST", path: "/v1/documents/messages", summary: "Lưu chữ hoặc link vào My Documents", wide: true,
    params: { text: messageBody.text }, required: ["text"], run: (ctx, a) => sendText(ctx, documentsId(ctx), ThreadType.User, a) },
  { name: "add_document_files", level: "send", method: "POST", path: "/v1/documents/files", summary: "Lưu tệp vào My Documents", wide: true,
    params: fileBody, required: ["files"], run: (ctx, a) => sendFiles(ctx, documentsId(ctx), ThreadType.User, a) },

  // ── Nhắc hẹn ──────────────────────────────────────────────────────────
  { name: "list_reminders", level: "read", method: "GET", path: "/v1/threads/{threadId}/reminders", summary: "Nhắc hẹn trong hội thoại",
    params: { threadId, threadType, limit },
    run: async (ctx, a) => ({ items: await ctx.api.getListReminder({ page: 1, count: a.limit }, a.threadId, kindOf(a.threadType)) }) },
  { name: "create_reminder", level: "send", method: "POST", path: "/v1/threads/{threadId}/reminders", summary: "Tạo nhắc hẹn của Zalo: Zalo tự báo tới mọi người trong hội thoại, máy tắt vẫn chạy, không gắn tên ai được",
    params: { threadId, threadType, title: str("Nội dung nhắc"), startTime: int("Thời điểm nhắc, epoch mili giây", { minimum: 1 }), repeat: { type: "string", enum: Object.keys(REPEAT), description: "Lặp lại, bỏ trống là một lần" } }, required: ["title", "startTime"],
    run: (ctx, a) => ctx.api.createReminder({ title: a.title, startTime: a.startTime, repeat: REPEAT[a.repeat ?? "none"] }, a.threadId, kindOf(a.threadType)) },
  { name: "delete_reminder", level: "send", confirm: true, method: "DELETE", path: "/v1/threads/{threadId}/reminders/{reminderId}", summary: "Xoá nhắc hẹn",
    params: { threadId, reminderId: str("ID nhắc hẹn"), threadType },
    run: async (ctx, a) => {
      await reminderIn(ctx, a.threadId, kindOf(a.threadType), a.reminderId);
      return ok(await ctx.api.removeReminder(a.reminderId, a.threadId, kindOf(a.threadType)));
    } },

  // ── Lịch gửi tin (cổng tự gửi, gắn tên được) ──────────────────────────
  { name: "list_schedules", level: "read", method: "GET", path: "/v1/schedules", summary: "Các lịch gửi tin của cổng: gửi gì, vào đâu, lượt kế, kết quả lượt trước", needsSchedules: true,
    params: { threadId }, run: async (ctx, a) => ({ items: ctx.schedules.list(ctx.allowedThreads).filter((r) => !a.threadId || r.threadId === a.threadId) }) },
  { name: "create_schedule", level: "send", method: "POST", path: "/v1/threads/{threadId}/schedules", needsSchedules: true,
    summary: "Đặt lịch để cổng tự gửi một tin chữ, gắn tên được. Một lần thì khai at; lặp lại thì khai time, kèm weekdays nếu không phải ngày nào cũng gửi. Máy phải bật lúc đó, trễ quá 15 phút thì bỏ lượt",
    params: { threadId, threadType, text: messageBody.text, mentions: messageBody.mentions, at: isoTime("Gửi một lần lúc, vd 2026-12-24T16:30 (giờ Việt Nam)"),
      time: str("Giờ gửi lặp lại, vd 16:30 (giờ Việt Nam)", { pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" }), weekdays: list(int("Thứ", { minimum: 1, maximum: 7 }), "1 = thứ Hai … 7 = Chủ nhật. Bỏ trống là mọi ngày", { maxItems: 7 }) },
    required: ["text"],
    run: async (ctx, a) => {
      if (!a.at === !a.time || (a.at && a.weekdays)) throw new HttpError(400, "invalid_argument", "Khai đúng một trong hai: at (một lần) hoặc time (lặp lại, kèm weekdays nếu cần).");
      mentionsOf(a.mentions, a.text); // sai tên thì báo ngay, đừng để tới giờ mới hỏng
      const when = a.at ? { at: toMs("at", a.at) } : { time: a.time, days: [...new Set(a.weekdays ?? [1, 2, 3, 4, 5, 6, 7])].sort() };
      return ctx.schedules.add({ threadId: a.threadId, threadType: a.threadType, text: a.text, ...(a.mentions && { mentions: a.mentions }), ...when, keyId: ctx.keyId });
    } },
  { name: "delete_schedule", level: "send", confirm: true, method: "DELETE", path: "/v1/threads/{threadId}/schedules/{scheduleId}", summary: "Xoá một lịch gửi tin", needsSchedules: true,
    params: { threadId, scheduleId: str("ID lịch, lấy từ list_schedules") }, run: async (ctx, a) => ctx.schedules.remove(a.scheduleId, a.threadId) },

  // ── Nhóm: đọc ─────────────────────────────────────────────────────────
  { name: "list_groups", level: "read", method: "GET", path: "/v1/groups", summary: "Các nhóm tài khoản đang ở: tên, mã, số người. total là tổng số nhóm; chỉ cần đếm thì đặt limit 1. Chi tiết: get_group", params: query,
    run: async (ctx, a) => {
      const ids = Object.keys((await ctx.api.getAllGroups())?.gridVerMap ?? {});
      const rows = [];
      for (const part of splitIds(ids)) rows.push(...Object.values((await ctx.api.getGroupInfo(part))?.gridInfoMap ?? {}).map((g) => ({ groupId: g.groupId, name: g.name, totalMember: g.totalMember })));
      return filterRows(rows, a, (g) => g.name);
    } },
  { name: "get_group", level: "read", method: "GET", path: "/v1/groups/{groupId}", summary: "Thông tin và cài đặt một nhóm", params: { groupId },
    run: async (ctx, a) => shortGroup(await groupInfo(ctx.api, a.groupId)) },
  { name: "list_group_members", level: "read", method: "GET", path: "/v1/groups/{groupId}/members", summary: "Thành viên nhóm kèm vai trò",
    params: { groupId, q: query.q, limit: { ...limit, maximum: 1000, default: 200 } },
    run: async (ctx, a) => {
      const g = await groupInfo(ctx.api, a.groupId);
      const ids = (g.memVerList ?? []).map((x) => String(x).split("_")[0]);
      const rows = [];
      for (const part of splitIds(ids, 100)) rows.push(...Object.values((await ctx.api.getGroupMembersInfo(part))?.profiles ?? {}));
      const role = (id) => (id === g.creatorId ? "owner" : (g.adminIds ?? []).includes(id) ? "deputy" : "member");
      return filterRows(rows.map((u) => ({ ...shortUser(u), role: role(u.id) })), a, (u) => `${u.displayName} ${u.zaloName}`);
    } },
  { name: "list_pending_members", level: "read", method: "GET", path: "/v1/groups/{groupId}/pending-members", summary: "Người đang chờ duyệt vào nhóm",
    params: { groupId }, run: async (ctx, a) => ({ items: ((await ctx.api.getPendingGroupMembers(a.groupId))?.users ?? []).map((u) => ({ userId: u.uid, displayName: u.dpn })) }) },
  { name: "list_polls", level: "read", method: "GET", path: "/v1/groups/{groupId}/polls", summary: "Bình chọn trong nhóm", params: { groupId, limit },
    run: async (ctx, a) => ({ items: (await board(ctx.api, a.groupId, 3, a.limit)).map(shortPoll) }) },
  { name: "get_poll", level: "read", method: "GET", path: "/v1/groups/{groupId}/polls/{pollId}", summary: "Chi tiết bình chọn, ai chọn gì",
    params: { groupId, pollId: int("ID bình chọn", { minimum: 1 }) },
    run: async (ctx, a) => { await pollInGroup(ctx.api, a); return shortPoll(await ctx.api.getPollDetail(a.pollId)); } },
  { name: "list_notes", level: "read", method: "GET", path: "/v1/groups/{groupId}/notes", summary: "Ghi chú trong nhóm", params: { groupId, limit },
    run: async (ctx, a) => ({ items: await board(ctx.api, a.groupId, 1, a.limit) }) },
  { name: "list_pinned_messages", level: "read", method: "GET", path: "/v1/groups/{groupId}/pinned-messages", summary: "Tin đã ghim trong nhóm", params: { groupId, limit },
    run: async (ctx, a) => ({ items: await board(ctx.api, a.groupId, 2, a.limit) }) },

  // ── Nhóm: tạo nội dung ────────────────────────────────────────────────
  { name: "create_poll", level: "send", method: "POST", path: "/v1/groups/{groupId}/polls", summary: "Tạo bình chọn",
    params: { groupId, question: str("Câu hỏi"), options: list(str("Phương án"), "Các phương án", { minItems: 2, maxItems: 30 }),
      multiChoice: bool("Cho chọn nhiều"), allowAddOption: bool("Cho thành viên thêm phương án"), anonymous: bool("Ẩn danh"),
      expiredTime: int("Hết hạn, epoch mili giây", { minimum: 0 }) }, required: ["question", "options"],
    run: async (ctx, a) => shortPoll(await ctx.api.createPoll({ question: a.question, options: a.options, allowMultiChoices: a.multiChoice,
      allowAddNewOption: a.allowAddOption, isAnonymous: a.anonymous, expiredTime: a.expiredTime }, a.groupId)) },
  { name: "vote_poll", level: "send", method: "PUT", path: "/v1/groups/{groupId}/polls/{pollId}/vote", summary: "Bỏ phiếu bằng tài khoản này",
    params: { groupId, pollId: int("ID bình chọn", { minimum: 1 }), optionIds: list(int("ID phương án"), "Phương án chọn") }, required: ["optionIds"],
    run: async (ctx, a) => { await pollInGroup(ctx.api, a); return ok(await ctx.api.votePoll(a.pollId, a.optionIds)); } },
  { name: "close_poll", level: "admin", method: "PUT", path: "/v1/groups/{groupId}/polls/{pollId}/closed", summary: "Khoá bình chọn, không mở lại được",
    params: { groupId, pollId: int("ID bình chọn", { minimum: 1 }) },
    run: async (ctx, a) => { await pollInGroup(ctx.api, a); return ok(await ctx.api.lockPoll(a.pollId)); } },
  { name: "create_note", level: "send", method: "POST", path: "/v1/groups/{groupId}/notes", summary: "Tạo ghi chú nhóm",
    params: { groupId, title: text("Nội dung ghi chú"), pin: bool("Ghim lên đầu") }, required: ["title"],
    run: (ctx, a) => ctx.api.createNote({ title: a.title, pinAct: a.pin }, a.groupId) },
  { name: "update_note", level: "send", method: "PATCH", path: "/v1/groups/{groupId}/notes/{noteId}", summary: "Sửa ghi chú nhóm",
    params: { groupId, noteId: str("ID ghi chú (topicId)"), title: text("Nội dung mới"), pin: bool("Ghim lên đầu") }, required: ["title"],
    run: async (ctx, a) => {
      if (!(await board(ctx.api, a.groupId, 1)).some((n) => String(n.id) === a.noteId)) throw new HttpError(404, "note_not_found", `Nhóm ${a.groupId} không có ghi chú ${a.noteId}.`);
      return ctx.api.editNote({ topicId: a.noteId, title: a.title, pinAct: a.pin }, a.groupId);
    } },

  // ── Nhóm: quản lý (cần vai trưởng/phó nhóm và confirm) ────────────────
  { name: "create_group", level: "admin", method: "POST", path: "/v1/groups", summary: "Tạo nhóm mới",
    params: { name: str("Tên nhóm"), memberIds: list(userId, "Thành viên đầu tiên") }, required: ["name", "memberIds"],
    run: async (ctx, a) => {
      const r = await ctx.api.createGroup({ name: a.name, members: a.memberIds });
      return { groupId: r.groupId, ...byMember(a.memberIds, r.errorMembers) };
    } },
  { name: "rename_group", level: "admin", method: "PATCH", path: "/v1/groups/{groupId}", summary: "Đổi tên nhóm", params: { groupId, name: str("Tên mới") }, required: ["name"],
    run: async (ctx, a) => ok(await ctx.api.changeGroupName(a.name, a.groupId)) },
  { name: "update_group_settings", level: "admin", method: "PATCH", path: "/v1/groups/{groupId}/settings", summary: "Đổi cài đặt nhóm, cài đặt không nêu được giữ nguyên",
    params: { groupId, joinAppr: bool("Duyệt thành viên mới"), lockSendMsg: bool("Chỉ trưởng/phó nhóm được nhắn"), lockCreatePost: bool("Chỉ trưởng/phó tạo ghi chú"),
      lockCreatePoll: bool("Chỉ trưởng/phó tạo bình chọn"), lockViewMember: bool("Ẩn danh sách thành viên"), enableMsgHistory: bool("Thành viên mới đọc tin cũ") },
    run: async (ctx, a) => {
      const { groupId: id, ...options } = a;
      if (!Object.keys(options).length) throw new HttpError(400, "nothing_to_change", "Chưa có cài đặt nào để đổi.");
      const now = (await groupInfo(ctx.api, id)).setting;
      const missing = SETTING_FLAGS.filter((k) => now?.[k] === undefined);
      if (missing.length) throw new HttpError(409, "settings_unknown", `Không đọc được cài đặt hiện tại (${missing.join(", ")}) nên không đổi, tránh tắt nhầm.`);
      return ok(await ctx.api.updateGroupSettings({ ...Object.fromEntries(SETTING_FLAGS.map((k) => [k, !!now[k]])), ...options }, id));
    } },
  { name: "add_group_members", level: "admin", method: "POST", path: "/v1/groups/{groupId}/members", summary: "Thêm thành viên",
    params: { groupId, memberIds: list(userId, "Người cần thêm") }, required: ["memberIds"], run: async (ctx, a) => byMember(a.memberIds, (await ctx.api.addUserToGroup(a.memberIds, a.groupId))?.errorMembers) },
  { name: "remove_group_member", level: "admin", method: "DELETE", path: "/v1/groups/{groupId}/members/{userId}", summary: "Mời một người ra khỏi nhóm",
    params: { groupId, userId }, run: async (ctx, a) => byMember([a.userId], (await ctx.api.removeUserFromGroup(a.userId, a.groupId))?.errorMembers) },
  { name: "review_pending_members", level: "admin", method: "POST", path: "/v1/groups/{groupId}/pending-members", summary: "Duyệt hoặc từ chối người chờ vào nhóm",
    params: { groupId, memberIds: list(userId, "Người cần duyệt"), approve: bool("true = duyệt, false = từ chối") }, required: ["memberIds", "approve"],
    run: async (ctx, a) => {
      const r = (await ctx.api.reviewPendingMemberRequest({ members: a.memberIds, isApprove: a.approve }, a.groupId)) ?? {};
      return { done: a.memberIds.filter((i) => r[i] === 0),
        failed: a.memberIds.filter((i) => r[i] !== 0).map((i) => ({ userId: i, code: r[i] ?? null, reason: REVIEW_REASON[r[i]] ?? "Zalo không nêu lý do" })) };
    } },
  { name: "add_deputy", level: "admin", method: "PUT", path: "/v1/groups/{groupId}/deputies/{userId}", summary: "Đặt phó nhóm", params: { groupId, userId },
    run: async (ctx, a) => ok(await ctx.api.addGroupDeputy(a.userId, a.groupId)) },
  { name: "remove_deputy", level: "admin", method: "DELETE", path: "/v1/groups/{groupId}/deputies/{userId}", summary: "Gỡ phó nhóm", params: { groupId, userId },
    run: async (ctx, a) => ok(await ctx.api.removeGroupDeputy(a.userId, a.groupId)) },
  { name: "get_group_link", level: "admin", method: "GET", path: "/v1/groups/{groupId}/invite-link", summary: "Xem link mời của nhóm", params: { groupId },
    run: (ctx, a) => ctx.api.getGroupLinkDetail(a.groupId) },
  { name: "enable_group_link", level: "admin", method: "PUT", path: "/v1/groups/{groupId}/invite-link", summary: "Bật link mời", params: { groupId },
    run: (ctx, a) => ctx.api.enableGroupLink(a.groupId) },
  { name: "disable_group_link", level: "admin", method: "DELETE", path: "/v1/groups/{groupId}/invite-link", summary: "Tắt link mời", params: { groupId },
    run: async (ctx, a) => ok(await ctx.api.disableGroupLink(a.groupId)) },

  // ── Bảo mật ───────────────────────────────────────────────────────────
  { name: "list_devices", level: "admin", method: "GET", path: "/v1/security/devices", summary: "Thiết bị đang đăng nhập tài khoản này, để phát hiện máy lạ",
    run: async (ctx) => {
      // Zalo trả { devices: { masterId, encIdentity, encSignature, companions } }: chỉ lấy phần không phải bí mật.
      const d = (await ctx.api.getListDevice())?.devices ?? {};
      const companions = (d.companions ?? []).map((c) => (c && typeof c === "object" ? Object.fromEntries(Object.entries(c).filter(([k, v]) => /name|type|platform|os|time|ts|last/i.test(k) && !/enc|sign|key|ip/i.test(k) && ["string", "number", "boolean"].includes(typeof v))) : {}));
      return { count: companions.length, lastUpdateTs: d.lastUpdateTs ?? null, items: companions };
    } },
  { name: "check_group_security", level: "read", method: "GET", path: "/v1/groups/{groupId}/security-check", summary: "Soi điểm yếu trong cài đặt nhóm, không thay đổi gì",
    params: { groupId },
    run: async (ctx, a) => {
      const g = await groupInfo(ctx.api, a.groupId);
      const link = await ctx.api.getGroupLinkDetail(a.groupId).catch(() => null); // không đủ vai thì Zalo từ chối
      return { groupId: g.groupId, name: g.name, linkChecked: link !== null, findings: groupFindings(g, link) };
    } },
  { name: "list_audit_log", level: "admin", method: "GET", path: "/v1/security/audit-log", summary: "Các lệnh ghi đã chạy qua cổng: khoá nào, hàm nào, vào đâu, kết quả",
    params: { limit }, run: async (ctx, a) => ({ items: ctx.auditLog(a.limit) }) },
  { name: "block_user", level: "admin", method: "PUT", path: "/v1/security/blocked-users/{userId}", summary: "Chặn một người nhắn tới tài khoản này", params: { userId },
    run: async (ctx, a) => ok(await ctx.api.blockUser(a.userId)) },
  { name: "unblock_user", level: "admin", method: "DELETE", path: "/v1/security/blocked-users/{userId}", summary: "Bỏ chặn một người", params: { userId },
    run: async (ctx, a) => ok(await ctx.api.unblockUser(a.userId)) },
  { name: "list_blocked_members", level: "read", method: "GET", path: "/v1/groups/{groupId}/blocked-members", summary: "Người bị chặn khỏi nhóm", params: { groupId, limit },
    run: async (ctx, a) => ({ items: ((await ctx.api.getGroupBlockedMember({ page: 1, count: a.limit }, a.groupId))?.blocked_members ?? []).map((u) => ({ userId: u.id, displayName: u.dName })) }) },
  { name: "block_group_member", level: "admin", method: "PUT", path: "/v1/groups/{groupId}/blocked-members/{userId}", summary: "Mời ra và chặn vào lại nhóm", params: { groupId, userId },
    run: async (ctx, a) => ok(await ctx.api.addGroupBlockedMember(a.userId, a.groupId)) },
  { name: "unblock_group_member", level: "admin", method: "DELETE", path: "/v1/groups/{groupId}/blocked-members/{userId}", summary: "Bỏ chặn, cho phép vào lại nhóm", params: { groupId, userId },
    run: async (ctx, a) => ok(await ctx.api.removeGroupBlockedMember(a.userId, a.groupId)) },
  ...MORE,
];

function groupFindings(g, link) {
  const s = g.setting ?? {};
  const out = [];
  const add = (severity, code, message, fix) => out.push({ severity, code, message, fix });
  if (link?.enabled === 1 && !s.joinAppr) add("high", "open_link_no_approval", "Link mời đang bật và không cần duyệt: ai có link đều vào được.", "disable_group_link hoặc update_group_settings joinAppr=true");
  else if (link?.enabled === 1) add("low", "open_link", "Link mời đang bật (có duyệt).", "disable_group_link nếu không dùng");
  if (s.enableMsgHistory) add("medium", "history_visible", "Thành viên mới đọc được tin cũ.", "update_group_settings enableMsgHistory=false");
  if (!s.lockViewMember) add("low", "members_visible", "Mọi thành viên xem được danh sách thành viên.", "update_group_settings lockViewMember=true");
  if (!(g.adminIds ?? []).length) add("low", "no_deputy", "Nhóm không có phó nhóm: mất tài khoản trưởng nhóm là mất quyền quản lý.", "add_deputy");
  if ((g.pendingApprove?.uids ?? []).length) add("info", "pending_members", `${g.pendingApprove.uids.length} người đang chờ duyệt.`, "list_pending_members");
  return out;
}

async function react(ctx, a, icon) {
  const m = keyOf(ctx, a);
  return ok(await ctx.api.addReaction(icon, { data: { msgId: m.raw.msgId, cliMsgId: m.raw.cliMsgId }, threadId: a.threadId, type: m.type }));
}

// threadType: thiếu thì suy ra được khi đã thấy hội thoại; server điền trước khi gọi run().
for (const f of FUNCTIONS) {
  f.params ??= {};
  const inPath = [...f.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  f.pathParams = inPath;
  f.required = [...new Set([...inPath, ...(f.required ?? []), ...(f.name === "send_friend_request" ? ["userId"] : [])])];
  if ((["admin", "danger"].includes(f.level) && f.method !== "GET") || f.confirm) {
    f.params = { ...f.params, confirm: { type: "boolean", enum: [true], description: "Bắt buộc true: người dùng đã đồng ý rõ ràng với thao tác này" } };
    f.required.push("confirm");
  }
  f.inputSchema = { type: "object", additionalProperties: false, properties: f.params, required: f.required };
  f.takesFiles = JSON.stringify(f.params).includes('"base64"'); // chỉ các hàm này được nhận thân lớn
  f.regex = new RegExp(`^${f.path.replace(/\{\w+\}/g, "([^/]+)")}$`);
}
