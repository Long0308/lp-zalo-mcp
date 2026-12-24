// Phần hai của sổ hàm: lịch sử nhóm, trạng thái hội thoại, bạn bè, hồ sơ, tin mẫu, trả lời tự động, cửa hàng,
// và các việc KHÔNG HOÀN TÁC được (mức danger). functions.js ghép vào sổ chung.
import { HttpError } from "./errors.js";
import {
  str, int, bool, list, threadId, groupId, userId, msgId, threadType, limit, text, kindOf, groupInfo, shortUser,
  pollInGroup, reminderIn, keyOf, sentIds, file, query, ok, filterRows,
} from "./common.js";

const isGroup = (a) => a.threadType === "group";
const itemId = int("ID mục", { minimum: 1 });
const pollId = int("ID bình chọn", { minimum: 1 });
const reminderId = str("ID nhắc hẹn");
const url = str("Địa chỉ http(s)", { pattern: "^https?://", maxLength: 2000 });
const groupLink = str("Link https://zalo.me/g/...", { pattern: "^https://zalo\\.me/g/[A-Za-z0-9_-]+$" });
const image = { ...file, description: "Ảnh jpg hoặc png" };
const expectedName = str("Tên hiện tại của nhóm hoặc người đó, chép đúng từng chữ. Khác tên thật thì không làm", { maxLength: 300 });
const catalogId = str("ID danh mục");
const productId = str("ID sản phẩm");
const photoId = str("ID ảnh");

const conflict = (code, message) => new HttpError(409, code, message);
const notFound = (code, message) => new HttpError(404, code, message);
const one = (ctx, f) => ctx.files.toAttachments([f])[0];
const basicUser = (u) => ({ userId: u.uid ?? u.userId, displayName: u.display_name ?? u.displayName, zaloName: u.zalo_name ?? u.zaloName, avatar: u.avatar ?? null });
const miniUser = (u) => (u ? { userId: u.id, displayName: u.dName, zaloName: u.zaloName } : null);
const threadParams = { threadId, threadType };

// Việc không hoàn tác được phải nêu đúng tên: sai một chữ số trong ID là đụng nhầm nhóm khác.
async function sameGroup(ctx, a) {
  const g = await groupInfo(ctx.api, a.groupId);
  if (g.name !== a.expectedName) throw conflict("name_mismatch", `Nhóm ${a.groupId} tên là "${g.name}", không phải "${a.expectedName}". Chưa làm gì.`);
  return g;
}
async function samePerson(ctx, a, id) {
  const u = Object.values((await ctx.api.getUserInfo(id))?.changed_profiles ?? {})[0];
  if (!u) throw notFound("user_not_found", "Không thấy người này.");
  if (![u.displayName, u.zaloName].includes(a.expectedName)) throw conflict("name_mismatch", `Người ${id} tên là "${u.displayName}", không phải "${a.expectedName}". Chưa làm gì.`);
}

async function upload(ctx, f, a) {
  const [r] = await ctx.api.uploadAttachment([one(ctx, f)], a.threadId, kindOf(a.threadType));
  const link = r?.fileUrl ?? r?.hdUrl ?? r?.normalUrl;
  if (!link) throw new HttpError(502, "upload_failed", `Zalo không trả địa chỉ của ${f.filename}.`);
  return link;
}
const mustBe = (f, re, what) => { if (!re.test(f.filename)) throw new HttpError(400, "invalid_argument", `${f.filename}: cần tệp ${what}`); };

// Bốn cặp bật/tắt trạng thái hội thoại của riêng tài khoản này, cùng một khuôn.
const toggle = (name, path, level, onText, offText, run) => [
  { name: `${name}_conversation`, level, method: "PUT", path: `/v1/threads/{threadId}/${path}`, summary: onText, params: threadParams, run: async (ctx, a) => ok(await run(ctx, a, true)) },
  { name: `un${name}_conversation`, level, method: "DELETE", path: `/v1/threads/{threadId}/${path}`, summary: offText, params: threadParams, run: async (ctx, a) => ok(await run(ctx, a, false)) },
];

const TTL = { off: 0, "1d": 864e5, "7d": 7 * 864e5, "14d": 14 * 864e5 };
const REPORT = { sensitive: 1, annoy: 2, fraud: 3, other: 0 };
const SCOPE = { everyone: 0, strangers: 1, only: 2, except: 3 };
// Tên theo get_account_settings → [tên Zalo nhận khi ghi, các giá trị hợp lệ].
const SETTINGS = {
  view_birthday: ["view_birthday", [0, 1, 2]], show_online_status: ["show_online_status", [0, 1]], display_seen_status: ["display_seen_status", [0, 1]],
  receive_message: ["receive_message", [1, 2]], accept_stranger_call: ["accept_stranger_call", [2, 3, 4]],
  add_friend_via_phone: ["add_friend_via_phone", [0, 1]], add_friend_via_qr: ["add_friend_via_qr", [0, 1]], add_friend_via_group: ["add_friend_via_group", [0, 1]],
  add_friend_via_contact: ["add_friend_via_contact", [0, 1]], display_on_recommend_friend: ["display_on_recommend_friend", [0, 1]],
  archived_chat_status: ["archivedChatStatus", [0, 1]], quick_message_status: ["quickMessageStatus", [0, 1]],
};

const quick = (m) => ({ itemId: m.id, keyword: m.keyword, text: m.message?.title ?? "", hasImage: !!m.media?.items?.length });
const auto = (r) => ({ itemId: r.id, enabled: r.enable, text: r.content, startTime: r.startTime, endTime: r.endTime, scope: Object.keys(SCOPE).find((k) => SCOPE[k] === r.scope) ?? r.scope, userIds: r.uids ?? [] });
const autoBody = {
  text: text("Nội dung trả lời"), enabled: bool("Bật ngay"), startTime: int("Bắt đầu, epoch mili giây", { minimum: 1 }), endTime: int("Kết thúc, epoch mili giây", { minimum: 1 }),
  scope: { type: "string", enum: Object.keys(SCOPE), description: "everyone = mọi người, strangers = người lạ, only = chỉ userIds, except = trừ userIds" },
  userIds: list(userId, "Dùng với only hoặc except"),
};
const autoPayload = (b) => {
  if (["only", "except"].includes(b.scope) && !b.userIds?.length) throw new HttpError(400, "invalid_argument", `scope ${b.scope} cần userIds`);
  if (b.startTime >= b.endTime) throw new HttpError(400, "invalid_argument", "startTime phải trước endTime");
  return { content: b.text, isEnable: b.enabled, startTime: b.startTime, endTime: b.endTime, scope: SCOPE[b.scope], uids: b.userIds ?? [] };
};

const product = (p) => ({ productId: p.product_id, catalogId: p.catalog_id, name: p.product_name, price: p.price, description: p.description, photos: p.product_photos ?? [], createTime: p.create_time, path: p.path });
const productBody = { name: str("Tên sản phẩm"), price: str("Giá, chỉ chữ số", { pattern: "^\\d{1,12}$" }), description: text("Mô tả"), photos: list(image, "Ảnh sản phẩm", { maxItems: 5 }) };
// zca-js bỏ qua `files` khi tạo sản phẩm (điều kiện viết ngược) ⇒ tự tải ảnh lên rồi đưa địa chỉ vào.
async function productPhotos(ctx, files) {
  const out = [];
  for (const f of files ?? []) { const r = await ctx.api.uploadProductPhoto({ file: one(ctx, f) }); out.push(r.normalUrl || r.hdUrl); }
  return out;
}
async function findProduct(ctx, a) {
  for (let page = 0; page < 10; page++) {
    const r = await ctx.api.getProductCatalogList({ catalogId: a.catalogId, limit: 100, page });
    const hit = (r?.items ?? []).find((p) => String(p.product_id) === a.productId);
    if (hit) return hit;
    if (!r?.has_more) break;
  }
  throw notFound("product_not_found", `Danh mục ${a.catalogId} không có sản phẩm ${a.productId}.`);
}

// Zalo trả mã hội thoại 19 chữ số dạng số ⇒ JSON.parse làm tròn. Đối chiếu ngược với bạn bè và nhóm; không khớp đúng một thì null.
async function unreadIds(ctx, { convsUser = [], convsGroup = [] }) {
  const back = (rows, ids) => rows.map((r) => {
    const hit = typeof r.id === "string" ? [r.id] : ids.filter((x) => Number(x) === r.id);
    return { threadId: hit.length === 1 ? hit[0] : null, time: Number(r.ts) };
  });
  const friends = convsUser.length ? (await ctx.api.getAllFriends()).map((u) => String(u.userId)) : [];
  const groups = convsGroup.length ? Object.keys((await ctx.api.getAllGroups())?.gridVerMap ?? {}) : [];
  return { users: back(convsUser, friends), groups: back(convsGroup, groups) };
}

async function labelsWith(ctx, a, change) {
  const now = await ctx.api.getLabels();
  const label = now.labelData.find((l) => l.id === a.labelId);
  if (!label) throw notFound("label_not_found", `Không có nhãn ${a.labelId}.`);
  const key = isGroup(a) ? `g${a.threadId}` : a.threadId;
  // Mỗi hội thoại chỉ mang một nhãn ⇒ gỡ khỏi các nhãn khác khi gắn.
  const labelData = now.labelData.map((l) => {
    const rest = (l.conversations ?? []).filter((c) => c !== key);
    return { ...l, conversations: l.id === a.labelId ? (change ? [...rest, key] : rest) : change ? rest : l.conversations };
  });
  await ctx.api.updateLabels({ labelData, version: now.version });
  return ok();
}

const HIDDEN_NOTE = "Zalo đang giấu bớt tin của nhóm này, không phải nhóm im lặng. Thiết bị mới ghép chỉ xem được tin từ lần đăng nhập đầu tiên trên thiết bị đó; tin cũ hơn phải xem trên điện thoại hoặc Zalo PC.";

export const MORE = [
  // ── Tin nhắn ──────────────────────────────────────────────────────────
  { name: "list_group_history", level: "read", method: "GET", path: "/v1/groups/{groupId}/history",
    summary: "Tin cũ của nhóm lấy từ máy chủ Zalo, kể cả trước lúc cổng khởi động. Gọi lại với next để lấy trang cũ hơn",
    params: { groupId, beforeMsgId: { ...msgId, description: "next.beforeMsgId của trang trước" }, older: bool("next.older của trang trước") },
    run: async (ctx, a) => {
      // Không dùng getGroupChatHistory: Zalo đã gỡ đường đó.
      const r = (await ctx.api.getCloudMessage(a.groupId, a.beforeMsgId, { isOld: !!a.older })) ?? {};
      const items = ctx.store.addHistory(a.groupId, r.groupMsgs ?? []);
      const more = r.hasMore === 1 && r.lastMsgId && !(r.isFiltered === 1 && !r.groupMsgs?.length);
      // Zalo giấu bớt tin mà vẫn trả 200: không nói ra thì "0 tin" trông như nhóm im lặng.
      const hiddenBy = Object.entries({ isFilteredByPhase: "phase", isFilteredByTimeJoin: "join_time", isFiltered: "other" }).filter(([k]) => r[k] === 1).map(([, v]) => v);
      return { items, next: more ? { beforeMsgId: String(r.lastMsgId), older: r.isOld === 1 } : null, ...(hiddenBy.length ? { hiddenBy, note: HIDDEN_NOTE } : {}) };
    } },
  { name: "hide_message", level: "admin", method: "DELETE", path: "/v1/threads/{threadId}/messages/{msgId}/copy", summary: "Xoá một tin chỉ ở phía mình, người khác vẫn thấy", params: { threadId, msgId },
    run: async (ctx, a) => { const r = await removeMessage(ctx, keyOf(ctx, a), a.threadId, true); ctx.store.hide(a.threadId, a.msgId); return r; } },
  { name: "delete_member_message", level: "danger", method: "DELETE", path: "/v1/groups/{groupId}/messages/{msgId}", summary: "Xoá tin của thành viên cho cả nhóm (cần là trưởng/phó nhóm). Tin của mình thì dùng recall_message", params: { groupId, msgId },
    run: async (ctx, a) => {
      const m = keyOf(ctx, { threadId: a.groupId, msgId: a.msgId });
      if (m.isSelf) throw conflict("use_recall", "Tin của chính tài khoản này thì dùng recall_message.");
      const r = await removeMessage(ctx, m, a.groupId, false);
      ctx.store.recalled(a.groupId, a.msgId);
      return r;
    } },
  { name: "send_video", level: "send", method: "POST", path: "/v1/threads/{threadId}/videos", summary: "Gửi video mp4 phát được trong khung chat",
    params: { ...threadParams, video: { ...file, description: "Tệp mp4" }, thumbnail: image, caption: str("Chú thích", { maxLength: 2000 }),
      durationMs: int("Thời lượng, mili giây", { minimum: 0 }), width: int("Rộng", { minimum: 1 }), height: int("Cao", { minimum: 1 }) }, required: ["video", "thumbnail"],
    run: async (ctx, a) => {
      mustBe(a.video, /\.mp4$/i, "mp4"); mustBe(a.thumbnail, /\.(jpe?g|png|webp)$/i, "ảnh");
      const videoUrl = await upload(ctx, a.video, a);
      const thumbnailUrl = await upload(ctx, a.thumbnail, a);
      return { msgIds: [String((await ctx.api.sendVideo({ videoUrl, thumbnailUrl, msg: a.caption, duration: a.durationMs, width: a.width, height: a.height }, a.threadId, kindOf(a.threadType))).msgId)] };
    } },
  { name: "send_voice", level: "send", method: "POST", path: "/v1/threads/{threadId}/voices", summary: "Gửi tin thoại từ tệp âm thanh",
    params: { ...threadParams, audio: { ...file, description: "Tệp m4a, aac hoặc mp3" } }, required: ["audio"],
    run: async (ctx, a) => {
      mustBe(a.audio, /\.(m4a|aac|mp3)$/i, "m4a, aac hoặc mp3");
      return { msgIds: [String((await ctx.api.sendVoice({ voiceUrl: await upload(ctx, a.audio, a) }, a.threadId, kindOf(a.threadType))).msgId)] };
    } },
  { name: "send_contact_card", level: "send", wide: true, method: "POST", path: "/v1/threads/{threadId}/contact-cards", summary: "Gửi danh thiếp Zalo của một người, không kèm số điện thoại",
    params: { ...threadParams, userId }, required: ["userId"],
    run: async (ctx, a) => sentIds({ message: await ctx.api.sendCard({ userId: a.userId }, a.threadId, kindOf(a.threadType)) }) },
  { name: "send_typing", level: "send", method: "POST", path: "/v1/threads/{threadId}/typing", summary: "Hiện trạng thái đang soạn tin", params: threadParams,
    run: async (ctx, a) => ok(await ctx.api.sendTypingEvent(a.threadId, kindOf(a.threadType))) },
  { name: "mark_read", level: "send", method: "PUT", path: "/v1/threads/{threadId}/read", summary: "Báo đã xem các tin gần đây cổng đã nhận", params: { threadId },
    run: async (ctx, a) => {
      const rows = await ctx.store.unseen(a.threadId, 50);
      if (!rows.length) throw notFound("no_messages", "Cổng chưa nhận tin nào của người khác trong hội thoại này.");
      await ctx.api.sendSeenEvent(rows, ctx.store.typeOf(a.threadId));
      return { done: rows.map((m) => String(m.msgId)) };
    } },
  { name: "report_conversation", level: "admin", method: "POST", path: "/v1/threads/{threadId}/reports", summary: "Báo cáo một người hoặc một nhóm với Zalo",
    params: { ...threadParams, reason: { type: "string", enum: Object.keys(REPORT), description: "Lý do" }, content: str("Mô tả, bắt buộc khi reason = other", { maxLength: 500 }) }, required: ["reason"],
    run: async (ctx, a) => {
      if (a.reason === "other" && !a.content) throw new HttpError(400, "invalid_argument", "reason other cần content");
      return ok(await ctx.api.sendReport({ reason: REPORT[a.reason], content: a.content }, a.threadId, kindOf(a.threadType)));
    } },
  // Mức send vì Zalo sẽ mở địa chỉ này: agent chỉ đọc bị dụ có thể giấu nội dung tin trong địa chỉ để tuồn ra ngoài.
  { name: "preview_link", level: "send", method: "GET", path: "/v1/links/preview", summary: "Tiêu đề và mô tả của một link, do Zalo đọc", params: { url }, required: ["url"],
    run: async (ctx, a) => { const d = (await ctx.api.parseLink(a.url))?.data ?? {}; return { title: d.title, description: d.desc, source: d.src, url: d.href, thumbnail: d.thumb }; } },
  { name: "check_link_safety", level: "send", method: "GET", path: "/v1/links/safety", summary: "Zalo có xếp link này vào loại nguy hiểm không. An toàn theo Zalo vẫn có thể là lừa đảo",
    params: { url }, required: ["url"], run: (ctx, a) => ctx.api.scanURL(a.url) },

  // ── Sticker, GIF ──────────────────────────────────────────────────────
  { name: "search_stickers", level: "read", method: "GET", path: "/v1/stickers", summary: "Tìm sticker, lấy stickerId cho send_sticker", params: { q: str("Từ khoá"), limit }, required: ["q"],
    run: async (ctx, a) => ({ items: ((await ctx.api.searchSticker(a.q, a.limit)) ?? []).slice(0, a.limit) }) },
  { name: "list_sticker_categories", level: "read", method: "GET", path: "/v1/sticker-categories", summary: "Các bộ sticker", params: { limit },
    run: async (ctx, a) => ({ items: ((await ctx.api.getStickerCategories())?.data ?? []).slice(0, a.limit) }) },
  { name: "list_category_stickers", level: "read", method: "GET", path: "/v1/sticker-categories/{categoryId}/stickers", summary: "Sticker trong một bộ", params: { categoryId: int("ID bộ sticker", { minimum: 1 }), limit },
    run: async (ctx, a) => ({ items: ((await ctx.api.getStickerCategoryDetail(a.categoryId)) ?? []).slice(0, a.limit) }) },
  { name: "search_gifs", level: "read", method: "GET", path: "/v1/gifs", summary: "Tìm ảnh động; bỏ trống từ khoá thì trả ảnh thịnh hành", params: { q: str("Từ khoá"), limit: { ...limit, maximum: 50, default: 10 } },
    run: async (ctx, a) => ({ items: ((a.q ? await ctx.api.searchGiphyGif(a.q, 0, a.limit) : await ctx.api.getGiphyGifTrending(0, a.limit))?.data_list ?? []).slice(0, a.limit).map((g) => ({ gifId: g.id, url: g.original?.url, preview: g.preview?.url })) }) },

  // ── Trạng thái hội thoại, chỉ ở phía tài khoản này ────────────────────
  { name: "list_conversation_states", level: "read", method: "GET", path: "/v1/conversation-states", summary: "Hội thoại đang tắt thông báo, ghim, lưu trữ, đánh dấu chưa đọc, tự xoá tin",
    run: async (ctx) => {
      const get = (p) => p.catch((e) => ({ error: e?.message ?? "lỗi" }));
      const [muted, pinned, archived, unread, autoDelete] = await Promise.all([ctx.api.getMute(), ctx.api.getPinConversations(), ctx.api.getArchivedChatList(), ctx.api.getUnreadMark(), ctx.api.getAutoDeleteChat()].map(get));
      return { muted: muted.error ? muted : { users: muted.chatEntries ?? [], groups: muted.groupChatEntries ?? [] }, pinned: pinned.conversations ?? pinned, archived: archived.items ?? archived, unread: unread.error ? unread : await unreadIds(ctx, unread.data ?? {}), autoDelete: autoDelete.convers ?? autoDelete };
    } },
  { name: "mute_conversation", level: "send", method: "PUT", path: "/v1/threads/{threadId}/mute", summary: "Tắt thông báo", params: { ...threadParams, minutes: int("Số phút; bỏ trống là tới khi bật lại", { minimum: 1, maximum: 525600 }) },
    run: async (ctx, a) => ok(await ctx.api.setMute({ action: 1, duration: a.minutes ? a.minutes * 60 : -1 }, a.threadId, kindOf(a.threadType))) },
  { name: "unmute_conversation", level: "send", method: "DELETE", path: "/v1/threads/{threadId}/mute", summary: "Bật lại thông báo", params: threadParams,
    run: async (ctx, a) => ok(await ctx.api.setMute({ action: 3 }, a.threadId, kindOf(a.threadType))) },
  ...toggle("pin", "pin", "send", "Ghim hội thoại lên đầu", "Bỏ ghim hội thoại", (ctx, a, on) => ctx.api.setPinnedConversations(on, a.threadId, kindOf(a.threadType))),
  ...toggle("archive", "archive", "send", "Đưa hội thoại vào lưu trữ", "Đưa hội thoại ra khỏi lưu trữ", (ctx, a, on) => ctx.api.updateArchivedChatList(on, { id: a.threadId, type: kindOf(a.threadType) })),
  ...toggle("hide", "hidden", "admin", "Ẩn hội thoại (mở lại cần mã PIN trên điện thoại)", "Bỏ ẩn hội thoại", (ctx, a, on) => ctx.api.setHiddenConversations(on, a.threadId, kindOf(a.threadType))),
  { name: "mark_unread", level: "send", method: "PUT", path: "/v1/threads/{threadId}/unread-mark", summary: "Đánh dấu chưa đọc", params: threadParams,
    run: async (ctx, a) => ok(await ctx.api.addUnreadMark(a.threadId, kindOf(a.threadType))) },
  { name: "clear_unread_mark", level: "send", method: "DELETE", path: "/v1/threads/{threadId}/unread-mark", summary: "Bỏ dấu chưa đọc", params: threadParams,
    run: async (ctx, a) => ok(await ctx.api.removeUnreadMark(a.threadId, kindOf(a.threadType))) },
  { name: "list_hidden_conversations", level: "admin", method: "GET", path: "/v1/hidden-conversations", summary: "Hội thoại đang ẩn. Không trả mã PIN",
    run: async (ctx) => ({ items: ((await ctx.api.getHiddenConversations())?.threads ?? []).map((t) => ({ threadId: t.thread_id, threadType: t.is_group ? "group" : "user" })) }) },
  { name: "set_auto_delete", level: "danger", method: "PUT", path: "/v1/threads/{threadId}/auto-delete", summary: "Đặt tin tự xoá cho cả hội thoại, áp dụng với mọi người trong đó",
    params: { ...threadParams, after: { type: "string", enum: Object.keys(TTL), description: "off = không tự xoá" } }, required: ["after"],
    run: async (ctx, a) => ok(await ctx.api.updateAutoDeleteChat(TTL[a.after], a.threadId, kindOf(a.threadType))) },
  { name: "list_labels", level: "read", method: "GET", path: "/v1/labels", summary: "Nhãn phân loại và các hội thoại mang nhãn",
    run: async (ctx) => ({ items: ((await ctx.api.getLabels())?.labelData ?? []).map((l) => ({ labelId: l.id, name: l.text, color: l.color, conversations: l.conversations ?? [] })) }) },
  { name: "set_label", level: "send", method: "PUT", path: "/v1/threads/{threadId}/labels/{labelId}", summary: "Gắn nhãn cho hội thoại, thay nhãn cũ", params: { ...threadParams, labelId: int("ID nhãn", { minimum: 0 }) },
    run: (ctx, a) => labelsWith(ctx, a, true) },
  { name: "remove_label", level: "send", method: "DELETE", path: "/v1/threads/{threadId}/labels/{labelId}", summary: "Gỡ nhãn khỏi hội thoại", params: { ...threadParams, labelId: int("ID nhãn", { minimum: 0 }) },
    run: (ctx, a) => labelsWith(ctx, a, false) },

  // ── Bình chọn, nhắc hẹn ───────────────────────────────────────────────
  { name: "add_poll_options", level: "send", method: "POST", path: "/v1/groups/{groupId}/polls/{pollId}/options", summary: "Thêm phương án vào bình chọn, giữ nguyên phiếu đã bỏ",
    params: { groupId, pollId, options: list(str("Phương án"), "Phương án mới", { maxItems: 10 }) }, required: ["options"],
    run: async (ctx, a) => {
      await pollInGroup(ctx.api, a);
      const voted = ((await ctx.api.getPollDetail(a.pollId))?.options ?? []).filter((o) => o.voted).map((o) => o.option_id);
      return ok(await ctx.api.addPollOptions({ pollId: a.pollId, options: a.options.map((content) => ({ content, voted: false })), votedOptionIds: voted }));
    } },
  { name: "share_poll", level: "send", method: "POST", path: "/v1/groups/{groupId}/polls/{pollId}/shares", summary: "Đưa bình chọn lên lại khung chat của nhóm", params: { groupId, pollId },
    run: async (ctx, a) => { await pollInGroup(ctx.api, a); return ok(await ctx.api.sharePoll(a.pollId)); } },
  { name: "update_reminder", level: "send", method: "PATCH", path: "/v1/threads/{threadId}/reminders/{reminderId}", summary: "Sửa nhắc hẹn, phần không nêu được giữ nguyên",
    params: { ...threadParams, reminderId, title: str("Nội dung nhắc"), startTime: int("Thời điểm nhắc, epoch mili giây", { minimum: 1 }) },
    run: async (ctx, a) => {
      if (a.title === undefined && a.startTime === undefined) throw new HttpError(400, "nothing_to_change", "Cần title hoặc startTime.");
      const type = kindOf(a.threadType);
      const now = await reminderIn(ctx, a.threadId, type, a.reminderId); // zca-js: thiếu giờ là đặt về lúc này, thiếu lặp là bỏ lặp
      return ok(await ctx.api.editReminder({ topicId: a.reminderId, title: a.title ?? now.params?.title, startTime: a.startTime ?? now.startTime, repeat: now.repeat, emoji: now.emoji }, a.threadId, type));
    } },
  { name: "get_reminder_responses", level: "read", method: "GET", path: "/v1/groups/{groupId}/reminders/{reminderId}/responses", summary: "Ai nhận lời, ai từ chối nhắc hẹn của nhóm", params: { groupId, reminderId },
    run: async (ctx, a) => { await reminderIn(ctx, a.groupId, 1, a.reminderId); const r = await ctx.api.getReminderResponses(a.reminderId); return { accepted: r?.acceptMember ?? [], rejected: r?.rejectMember ?? [] }; } },

  // ── Bạn bè, người dùng ────────────────────────────────────────────────
  { name: "find_user_by_username", level: "read", method: "GET", path: "/v1/users", summary: "Tìm người theo tên tài khoản Zalo (username)", params: { username: str("Username") }, required: ["username"],
    run: async (ctx, a) => { const u = await ctx.api.findUserByUsername(a.username); if (!u?.uid) throw notFound("user_not_found", "Không thấy người này."); return basicUser(u); } },
  { name: "find_users_by_phone", level: "admin", method: "POST", path: "/v1/users/phone-lookups", summary: "Tìm tài khoản Zalo theo số điện thoại người dùng đưa ra. Kết quả theo thứ tự đã gửi, không nhắc lại số",
    params: { phones: list(str("Số điện thoại", { pattern: "^\\+?\\d{8,15}$" }), "Tối đa 5 số", { maxItems: 5 }) }, required: ["phones"],
    run: async (ctx, a) => {
      const norm = a.phones.map((p) => p.replace(/^\+/, "").replace(/^0/, "84"));
      const r = (await ctx.api.getMultiUsersByPhones(norm)) ?? {};
      return { items: norm.map((p, index) => ({ index, user: r[p]?.uid ? basicUser(r[p]) : null })) };
    } },
  { name: "get_user_avatar", level: "read", method: "GET", path: "/v1/users/{userId}/avatar", summary: "Ảnh đại diện cỡ lớn", params: { userId }, run: async (ctx, a) => ({ url: (await ctx.api.getFullAvatar(a.userId))?.full_avatar ?? null }) },
  { name: "get_user_qr", level: "read", method: "GET", path: "/v1/users/{userId}/qr", summary: "Ảnh QR kết bạn của một người", params: { userId }, run: async (ctx, a) => ({ url: (await ctx.api.getQR(a.userId))?.[a.userId] ?? null }) },
  { name: "get_business_profile", level: "read", method: "GET", path: "/v1/users/{userId}/business", summary: "Thông tin tài khoản kinh doanh", params: { userId }, run: async (ctx, a) => ({ business: (await ctx.api.getBizAccount(a.userId))?.biz ?? null }) },
  { name: "get_last_seen", level: "read", method: "GET", path: "/v1/users/{userId}/last-seen", summary: "Lần trực tuyến gần nhất, nếu người đó cho xem", params: { userId },
    run: async (ctx, a) => { const r = await ctx.api.lastOnline(a.userId); return { visible: !!r?.settings?.show_online_status, lastOnline: r?.lastOnline ?? null }; } },
  { name: "list_friend_aliases", level: "read", method: "GET", path: "/v1/friends/aliases", summary: "Tên gợi nhớ đã đặt cho bạn bè", params: query,
    run: async (ctx, a) => filterRows((await ctx.api.getAliasList(200, 1))?.items ?? [], a, (x) => x.alias) },
  { name: "list_shared_groups", level: "read", method: "GET", path: "/v1/friends/{userId}/shared-groups", summary: "Nhóm chung với một người bạn", params: { userId },
    run: async (ctx, a) => ({ groupIds: (await ctx.api.getRelatedFriendGroup(a.userId))?.groupRelateds?.[a.userId] ?? [] }) },
  { name: "set_friend_alias", level: "send", method: "PUT", path: "/v1/friends/{userId}/alias", summary: "Đặt tên gợi nhớ, chỉ mình thấy", params: { userId, alias: str("Tên gợi nhớ", { maxLength: 60 }) }, required: ["alias"],
    run: async (ctx, a) => ok(await ctx.api.changeFriendAlias(a.alias, a.userId)) },
  { name: "remove_friend_alias", level: "send", method: "DELETE", path: "/v1/friends/{userId}/alias", summary: "Bỏ tên gợi nhớ", params: { userId }, run: async (ctx, a) => ok(await ctx.api.removeFriendAlias(a.userId)) },
  { name: "hide_timeline_from", level: "admin", method: "PUT", path: "/v1/friends/{userId}/timeline-block", summary: "Không cho người này xem nhật ký", params: { userId }, run: async (ctx, a) => ok(await ctx.api.blockViewFeed(true, a.userId)) },
  { name: "show_timeline_to", level: "admin", method: "DELETE", path: "/v1/friends/{userId}/timeline-block", summary: "Cho người này xem lại nhật ký", params: { userId }, run: async (ctx, a) => ok(await ctx.api.blockViewFeed(false, a.userId)) },
  { name: "list_received_friend_requests", level: "read", method: "GET", path: "/v1/friend-requests", summary: "Lời mời kết bạn đang chờ mình trả lời", run: (ctx) => recommended(ctx, 2) },
  { name: "list_friend_suggestions", level: "read", method: "GET", path: "/v1/friend-suggestions", summary: "Người Zalo gợi ý kết bạn", run: (ctx) => recommended(ctx, 1) },
  { name: "list_sent_friend_requests", level: "read", method: "GET", path: "/v1/sent-friend-requests", summary: "Lời mời kết bạn đã gửi, chưa được trả lời",
    run: async (ctx) => ({ items: Object.values((await ctx.api.getSentFriendRequest()) ?? {}).map((u) => ({ ...shortUser(u), message: u.fReqInfo?.message ?? null, time: u.fReqInfo?.time ?? null })) }) },
  { name: "get_friend_status", level: "read", method: "GET", path: "/v1/friend-requests/{userId}", summary: "Đã là bạn chưa, có lời mời nào đang chờ", params: { userId },
    run: async (ctx, a) => { const r = (await ctx.api.getFriendRequestStatus(a.userId)) ?? {}; return { isFriend: !!r.is_friend, theyInvited: !!r.is_requested, weInvited: !!r.is_requesting }; } },
  { name: "reject_friend_request", level: "admin", method: "DELETE", path: "/v1/friend-requests/{userId}", summary: "Từ chối lời mời kết bạn", params: { userId }, run: async (ctx, a) => ok(await ctx.api.rejectFriendRequest(a.userId)) },
  { name: "cancel_friend_request", level: "admin", method: "DELETE", path: "/v1/sent-friend-requests/{userId}", summary: "Huỷ lời mời kết bạn đã gửi", params: { userId }, run: async (ctx, a) => ok(await ctx.api.undoFriendRequest(a.userId)) },

  // ── Nhóm ──────────────────────────────────────────────────────────────
  { name: "set_group_avatar", level: "admin", method: "PUT", path: "/v1/groups/{groupId}/avatar", summary: "Đổi ảnh nhóm", params: { groupId, image }, required: ["image"],
    run: async (ctx, a) => { mustBe(a.image, /\.(jpe?g|png)$/i, "ảnh jpg hoặc png"); return ok(await ctx.api.changeGroupAvatar(one(ctx, a.image), a.groupId)); } },
  { name: "invite_to_group", level: "admin", method: "POST", path: "/v1/groups/{groupId}/invitations", summary: "Gửi lời mời vào nhóm cho một người", params: { groupId, userId }, required: ["userId"],
    run: async (ctx, a) => {
      const r = (await ctx.api.inviteUserToGroups(a.userId, a.groupId))?.grid_message_map?.[a.groupId];
      if (r?.error_code) throw new HttpError(502, "zalo_error", `Zalo từ chối (mã ${r.error_code}): ${r.error_message}`);
      if (!r) throw new HttpError(502, "zalo_error", "Zalo không trả kết quả lời mời, chưa rõ đã gửi hay chưa.");
      return ok(r.data);
    } },
  { name: "preview_group_link", level: "read", method: "GET", path: "/v1/group-links/preview", summary: "Xem nhóm sau một link mời trước khi vào", params: { link: groupLink }, required: ["link"],
    run: async (ctx, a) => { const g = await ctx.api.getGroupLinkInfo({ link: a.link }); return { groupId: g.groupId, name: g.name, description: g.desc || null, totalMember: g.totalMember, creatorId: g.creatorId, needsApproval: !!g.setting?.joinAppr }; } },
  { name: "join_group_by_link", level: "admin", method: "POST", path: "/v1/group-links/joins", summary: "Vào nhóm bằng link mời", params: { link: groupLink }, required: ["link"],
    run: async (ctx, a) => ok(await ctx.api.joinGroupLink(a.link)) },
  { name: "list_group_invitations", level: "read", method: "GET", path: "/v1/group-invitations", summary: "Lời mời vào nhóm đang chờ mình trả lời",
    run: async (ctx) => { const r = await ctx.api.getGroupInviteBoxList(); return { total: r?.total ?? 0, items: (r?.invitations ?? []).map((i) => ({ groupId: i.groupInfo?.groupId, name: i.groupInfo?.name, totalMember: i.groupInfo?.totalMember, inviter: miniUser(i.inviterInfo), expiredTs: i.expiredTs })) }; } },
  { name: "accept_group_invitation", level: "admin", method: "PUT", path: "/v1/group-invitations/{groupId}", summary: "Nhận lời vào nhóm", params: { groupId }, run: async (ctx, a) => ok(await ctx.api.joinGroupInviteBox(a.groupId)) },
  { name: "decline_group_invitation", level: "admin", method: "DELETE", path: "/v1/group-invitations/{groupId}", summary: "Từ chối lời mời vào nhóm", params: { groupId, blockFuture: bool("Chặn luôn các lời mời sau từ nhóm này") },
    run: async (ctx, a) => {
      const r = await ctx.api.deleteGroupInviteBox(a.groupId, !!a.blockFuture);
      if (r?.errMap?.[a.groupId]?.err) throw new HttpError(502, "zalo_error", `Zalo từ chối (mã ${r.errMap[a.groupId].err}).`);
      return ok();
    } },

  // ── Tin mẫu, trả lời tự động ──────────────────────────────────────────
  { name: "list_quick_messages", level: "read", method: "GET", path: "/v1/quick-messages", summary: "Tin mẫu", params: query,
    run: async (ctx, a) => filterRows(((await ctx.api.getQuickMessageList())?.items ?? []).map(quick), a, (m) => `${m.keyword} ${m.text}`) },
  { name: "create_quick_message", level: "send", method: "POST", path: "/v1/quick-messages", summary: "Thêm tin mẫu", params: { keyword: str("Từ gọi nhanh", { maxLength: 20 }), text: text("Nội dung"), image }, required: ["keyword", "text"],
    run: async (ctx, a) => quick((await ctx.api.addQuickMessage({ keyword: a.keyword, title: a.text, media: a.image && one(ctx, a.image) })).item) },
  { name: "update_quick_message", level: "send", method: "PATCH", path: "/v1/quick-messages/{itemId}", summary: "Sửa tin mẫu, phần không nêu được giữ nguyên", params: { itemId, keyword: str("Từ gọi nhanh", { maxLength: 20 }), text: text("Nội dung"), image },
    run: async (ctx, a) => {
      const now = ((await ctx.api.getQuickMessageList())?.items ?? []).find((m) => m.id === a.itemId);
      if (!now) throw notFound("quick_message_not_found", `Không có tin mẫu ${a.itemId}.`);
      if (quick(now).hasImage && !a.image) throw conflict("image_required", "Tin mẫu này có ảnh; sửa mà không gửi lại ảnh là mất ảnh. Hãy kèm image.");
      return quick((await ctx.api.updateQuickMessage({ keyword: a.keyword ?? now.keyword, title: a.text ?? now.message?.title, media: a.image && one(ctx, a.image) }, a.itemId)).item);
    } },
  { name: "delete_quick_message", level: "admin", method: "DELETE", path: "/v1/quick-messages/{itemId}", summary: "Xoá tin mẫu", params: { itemId }, run: async (ctx, a) => ok(await ctx.api.removeQuickMessage(a.itemId)) },
  { name: "list_auto_replies", level: "read", method: "GET", path: "/v1/auto-replies", summary: "Trả lời tự động đang khai", run: async (ctx) => ({ items: ((await ctx.api.getAutoReplyList())?.item ?? []).map(auto) }) },
  { name: "create_auto_reply", level: "admin", method: "POST", path: "/v1/auto-replies", summary: "Tạo trả lời tự động: Zalo tự gửi cho người nhắn tới", params: autoBody, required: ["text", "enabled", "startTime", "endTime", "scope"],
    run: async (ctx, a) => auto((await ctx.api.createAutoReply(autoPayload(a))).item) },
  { name: "update_auto_reply", level: "admin", method: "PATCH", path: "/v1/auto-replies/{itemId}", summary: "Sửa trả lời tự động, phần không nêu được giữ nguyên", params: { itemId, ...autoBody },
    run: async (ctx, a) => {
      const now = ((await ctx.api.getAutoReplyList())?.item ?? []).find((r) => r.id === a.itemId);
      if (!now) throw notFound("auto_reply_not_found", `Không có trả lời tự động ${a.itemId}.`);
      return auto((await ctx.api.updateAutoReply({ id: a.itemId, ...autoPayload({ ...auto(now), ...a }) })).item);
    } },
  { name: "delete_auto_reply", level: "admin", method: "DELETE", path: "/v1/auto-replies/{itemId}", summary: "Xoá trả lời tự động", params: { itemId }, run: async (ctx, a) => ok(await ctx.api.deleteAutoReply(a.itemId)) },

  // ── Cửa hàng (tài khoản kinh doanh) ───────────────────────────────────
  { name: "list_catalogs", level: "read", method: "GET", path: "/v1/catalogs", summary: "Danh mục sản phẩm", run: async (ctx) => ({ items: ((await ctx.api.getCatalogList({ limit: 100 }))?.items ?? []).map((c) => ({ catalogId: c.id, name: c.name, totalProduct: c.totalProduct, isDefault: c.isDefault, path: c.path })) }) },
  { name: "create_catalog", level: "admin", method: "POST", path: "/v1/catalogs", summary: "Tạo danh mục", params: { name: str("Tên danh mục") }, required: ["name"], run: async (ctx, a) => ok(await ctx.api.createCatalog(a.name)) },
  { name: "rename_catalog", level: "admin", method: "PATCH", path: "/v1/catalogs/{catalogId}", summary: "Đổi tên danh mục", params: { catalogId, name: str("Tên mới") }, required: ["name"],
    run: async (ctx, a) => ok(await ctx.api.updateCatalog({ catalogId: a.catalogId, catalogName: a.name })) },
  { name: "delete_catalog", level: "danger", method: "DELETE", path: "/v1/catalogs/{catalogId}", summary: "Xoá danh mục cùng sản phẩm bên trong", params: { catalogId, expectedName }, required: ["expectedName"],
    run: async (ctx, a) => {
      const c = ((await ctx.api.getCatalogList({ limit: 100 }))?.items ?? []).find((x) => String(x.id) === a.catalogId);
      if (c?.name !== a.expectedName) throw conflict("name_mismatch", `Danh mục ${a.catalogId} không mang tên "${a.expectedName}". Chưa làm gì.`);
      return ok(await ctx.api.deleteCatalog(a.catalogId));
    } },
  { name: "set_catalog_feature", level: "admin", method: "PUT", path: "/v1/catalog-feature", summary: "Bật hoặc tắt tính năng cửa hàng", params: { enabled: bool("true = bật") }, required: ["enabled"], run: async (ctx, a) => ok(await ctx.api.registerCatalog(a.enabled)) },
  { name: "list_products", level: "read", method: "GET", path: "/v1/catalogs/{catalogId}/products", summary: "Sản phẩm trong danh mục", params: { catalogId, limit: { ...limit, maximum: 100 } },
    run: async (ctx, a) => ({ items: ((await ctx.api.getProductCatalogList({ catalogId: a.catalogId, limit: a.limit }))?.items ?? []).map(product) }) },
  { name: "create_product", level: "admin", method: "POST", path: "/v1/catalogs/{catalogId}/products", summary: "Thêm sản phẩm", params: { catalogId, ...productBody }, required: ["name", "price", "description"],
    run: async (ctx, a) => product((await ctx.api.createProductCatalog({ catalogId: a.catalogId, productName: a.name, price: a.price, description: a.description, product_photos: await productPhotos(ctx, a.photos) })).item) },
  { name: "update_product", level: "admin", method: "PATCH", path: "/v1/catalogs/{catalogId}/products/{productId}", summary: "Sửa sản phẩm, phần không nêu (kể cả ảnh) được giữ nguyên", params: { catalogId, productId, ...productBody },
    run: async (ctx, a) => {
      const now = await findProduct(ctx, a);
      return product((await ctx.api.updateProductCatalog({ catalogId: a.catalogId, productId: a.productId, productName: a.name ?? now.product_name, price: a.price ?? now.price, description: a.description ?? now.description,
        createTime: now.create_time, product_photos: a.photos ? await productPhotos(ctx, a.photos) : [...(now.product_photos ?? [])] })).item);
    } },
  { name: "delete_product", level: "danger", method: "DELETE", path: "/v1/catalogs/{catalogId}/products/{productId}", summary: "Xoá sản phẩm", params: { catalogId, productId, expectedName }, required: ["expectedName"],
    run: async (ctx, a) => {
      const now = await findProduct(ctx, a);
      if (now.product_name !== a.expectedName) throw conflict("name_mismatch", `Sản phẩm ${a.productId} tên là "${now.product_name}". Chưa làm gì.`);
      return ok(await ctx.api.deleteProductCatalog({ catalogId: a.catalogId, productIds: [a.productId] }));
    } },

  // ── Hồ sơ và cài đặt của chính tài khoản ──────────────────────────────
  { name: "get_account_settings", level: "read", method: "GET", path: "/v1/account/settings", summary: "Cài đặt riêng tư của tài khoản", run: (ctx) => ctx.api.getSettings() },
  { name: "update_account_setting", level: "admin", method: "PATCH", path: "/v1/account/settings",
    summary: "Đổi một cài đặt riêng tư. view_birthday: 0 ẩn, 1 đủ, 2 chỉ ngày tháng · receive_message: 1 mọi người, 2 bạn bè · accept_stranger_call: 2 bạn bè, 3 mọi người, 4 bạn bè và người từng liên hệ · còn lại: 0 tắt, 1 bật",
    params: { name: { type: "string", enum: Object.keys(SETTINGS), description: "Cài đặt" }, value: int("Giá trị", { minimum: 0, maximum: 4 }) }, required: ["name", "value"],
    run: async (ctx, a) => {
      const [key, allowed] = SETTINGS[a.name];
      if (!allowed.includes(a.value)) throw new HttpError(400, "invalid_argument", `${a.name} chỉ nhận ${allowed.join(", ")}`);
      return ok(await ctx.api.updateSettings(key, a.value));
    } },
  { name: "set_online_status", level: "admin", method: "PUT", path: "/v1/account/online-status", summary: "Hiện hoặc tắt trạng thái đang hoạt động", params: { online: bool("true = đang hoạt động") }, required: ["online"], run: async (ctx, a) => ok(await ctx.api.updateActiveStatus(a.online)) },
  { name: "set_language", level: "admin", method: "PUT", path: "/v1/account/language", summary: "Đổi ngôn ngữ của tài khoản", params: { language: { type: "string", enum: ["VI", "EN"], description: "Ngôn ngữ" } }, required: ["language"], run: async (ctx, a) => ok(await ctx.api.updateLang(a.language)) },
  { name: "update_profile", level: "admin", method: "PUT", path: "/v1/account/profile", summary: "Đổi tên, ngày sinh, giới tính. Zalo nhận cả ba một lần nên phải khai đủ",
    params: { name: str("Tên hiển thị", { maxLength: 40 }), dob: str("Ngày sinh YYYY-MM-DD", { pattern: "^\\d{4}-\\d{2}-\\d{2}$" }), gender: { type: "string", enum: ["male", "female"], description: "Giới tính" } }, required: ["name", "dob", "gender"],
    run: async (ctx, a) => {
      const b = (await ctx.api.getBizAccount(ctx.api.getOwnId()))?.biz; // gửi lại thông tin kinh doanh đang có, nếu không sẽ bị ghi trống
      return ok(await ctx.api.updateProfile({ profile: { name: a.name, dob: a.dob, gender: a.gender === "male" ? 0 : 1 }, ...(b ? { biz: { description: b.desc, cate: b.cate, address: b.addr, website: b.website, email: b.email } } : {}) }));
    } },
  { name: "set_bio", level: "admin", method: "PUT", path: "/v1/account/bio", summary: "Đổi dòng giới thiệu", params: { bio: str("Giới thiệu", { minLength: 0, maxLength: 150 }) }, required: ["bio"], run: async (ctx, a) => ok(await ctx.api.updateProfileBio(a.bio)) },
  { name: "set_avatar", level: "admin", method: "PUT", path: "/v1/account/avatar", summary: "Đổi ảnh đại diện", params: { image }, required: ["image"],
    run: async (ctx, a) => { mustBe(a.image, /\.(jpe?g|png)$/i, "ảnh jpg hoặc png"); return ok(await ctx.api.changeAccountAvatar(one(ctx, a.image))); } },
  { name: "list_avatars", level: "read", method: "GET", path: "/v1/account/avatars", summary: "Các ảnh đại diện đã dùng", params: { limit }, run: async (ctx, a) => ({ items: ((await ctx.api.getAvatarList(a.limit, 1))?.photos ?? []).map((p) => ({ photoId: p.photoId, url: p.url })) }) },
  { name: "reuse_avatar", level: "admin", method: "POST", path: "/v1/account/avatars/{photoId}/uses", summary: "Dùng lại một ảnh đại diện cũ", params: { photoId }, run: async (ctx, a) => ok(await ctx.api.reuseAvatar(a.photoId)) },

  // ── Không hoàn tác được ───────────────────────────────────────────────
  { name: "delete_avatar", level: "danger", method: "DELETE", path: "/v1/account/avatars/{photoId}", summary: "Xoá hẳn một ảnh đại diện cũ", params: { photoId },
    run: async (ctx, a) => {
      const r = await ctx.api.deleteAvatar(a.photoId);
      if (!(r?.delPhotoIds ?? []).map(String).includes(a.photoId)) throw new HttpError(502, "zalo_error", "Zalo không xoá ảnh này.");
      return ok();
    } },
  { name: "delete_conversation", level: "danger", method: "DELETE", path: "/v1/threads/{threadId}", summary: "Xoá toàn bộ tin của một hội thoại ở phía mình", params: { ...threadParams, expectedName }, required: ["expectedName"],
    run: async (ctx, a) => {
      if (isGroup(a)) await sameGroup(ctx, { groupId: a.threadId, expectedName: a.expectedName }); else await samePerson(ctx, a, a.threadId);
      const m = await ctx.store.last(a.threadId);
      if (!m) throw notFound("message_not_seen", "Zalo cần mã của tin cuối, mà cổng chưa thấy tin nào trong hội thoại này. Với nhóm, gọi list_group_history trước.");
      const r = await ctx.api.deleteChat({ ownerId: String(m.uidFrom), cliMsgId: String(m.cliMsgId), globalMsgId: String(m.msgId) }, a.threadId, kindOf(a.threadType));
      ctx.store.drop(a.threadId); // tin đã lưu trên máy cũng đi theo
      return ok(r);
    } },
  { name: "remove_friend", level: "danger", method: "DELETE", path: "/v1/friends/{userId}", summary: "Huỷ kết bạn", params: { userId, expectedName }, required: ["expectedName"],
    run: async (ctx, a) => { await samePerson(ctx, a, a.userId); return ok(await ctx.api.removeFriend(a.userId)); } },
  { name: "leave_group", level: "danger", method: "DELETE", path: "/v1/groups/{groupId}/membership", summary: "Rời nhóm", params: { groupId, expectedName, silent: bool("Rời trong im lặng") }, required: ["expectedName"],
    run: async (ctx, a) => {
      const g = await sameGroup(ctx, a);
      if (String(g.creatorId) === String(ctx.api.getOwnId())) throw conflict("owner_cannot_leave", "Tài khoản này là trưởng nhóm. Chuyển trưởng nhóm trước rồi hãy rời.");
      const r = await ctx.api.leaveGroup(a.groupId, !!a.silent);
      if (r?.memberError?.length) throw new HttpError(502, "zalo_error", "Zalo không cho rời nhóm.");
      return ok();
    } },
  { name: "change_group_owner", level: "danger", method: "PUT", path: "/v1/groups/{groupId}/owner", summary: "Chuyển trưởng nhóm cho người khác. Không tự lấy lại được", params: { groupId, userId, expectedName }, required: ["userId", "expectedName"],
    run: async (ctx, a) => {
      const g = await sameGroup(ctx, a);
      if (!(g.memVerList ?? []).some((x) => String(x).split("_")[0] === a.userId)) throw conflict("not_a_member", "Người nhận phải đang ở trong nhóm.");
      return ok(await ctx.api.changeGroupOwner(a.userId, a.groupId));
    } },
  { name: "upgrade_to_community", level: "danger", method: "PUT", path: "/v1/groups/{groupId}/community", summary: "Nâng nhóm thành cộng đồng. Không đổi ngược được", params: { groupId, expectedName }, required: ["expectedName"],
    run: async (ctx, a) => { await sameGroup(ctx, a); return ok(await ctx.api.upgradeGroupToCommunity(a.groupId)); } },
  { name: "disperse_group", level: "danger", method: "DELETE", path: "/v1/groups/{groupId}", summary: "Giải tán nhóm: mọi thành viên mất nhóm, không khôi phục được", params: { groupId, expectedName }, required: ["expectedName"],
    run: async (ctx, a) => { await sameGroup(ctx, a); return ok(await ctx.api.disperseGroup(a.groupId)); } },
];

async function removeMessage(ctx, m, id, onlyMe) {
  return ok(await ctx.api.deleteMessage({ threadId: id, type: m.type, data: { msgId: m.raw.msgId, cliMsgId: m.raw.cliMsgId, uidFrom: m.raw.uidFrom } }, onlyMe));
}

async function recommended(ctx, kind) {
  const rows = ((await ctx.api.getFriendRecommendations())?.recommItems ?? []).map((r) => r.dataInfo).filter((u) => u?.recommType === kind);
  return { total: rows.length, items: rows.map((u) => ({ ...shortUser(u), message: u.recommInfo?.message || null, time: u.recommTime ?? null })) };
}
