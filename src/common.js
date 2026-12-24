// Tham số và việc dùng chung của hai sổ hàm (functions.js, functions-more.js).
import { ThreadType } from "zca-js";

import { HttpError } from "./errors.js";
import fs from "node:fs";

export const VERSION = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

export const str = (desc, extra = {}) => ({ type: "string", minLength: 1, maxLength: 200, description: desc, ...extra });
export const int = (desc, extra = {}) => ({ type: "integer", description: desc, ...extra });
export const bool = (desc, extra = {}) => ({ type: "boolean", description: desc, ...extra });
export const list = (items, desc, extra = {}) => ({ type: "array", items, minItems: 1, maxItems: 50, description: desc, ...extra });

export const ID = { pattern: "^[0-9]{5,25}$" };
export const threadId = str("ID hội thoại: uid của người (DM) hoặc id nhóm", ID);
export const groupId = str("ID nhóm", ID);
export const userId = str("UID người dùng Zalo", ID);
export const msgId = str("ID tin nhắn (msgId)", { pattern: "^[0-9]{5,25}$" });
export const threadType = { type: "string", enum: ["user", "group"], description: "user = nhắn riêng, group = nhóm" };
export const limit = int("Số dòng tối đa", { minimum: 1, maximum: 200, default: 50 });
export const text = (desc) => str(desc, { maxLength: 3000 });

export const kindOf = (t) => (t === "group" ? ThreadType.Group : ThreadType.User);
export const splitIds = (ids, size = 50) => {
  const out = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
};

export async function groupInfo(api, id) {
  const g = (await api.getGroupInfo(id))?.gridInfoMap?.[id];
  if (!g) throw new HttpError(404, "group_not_found", `Tài khoản này không ở trong nhóm ${id}.`);
  return g;
}

export const shortGroup = (g) => ({
  groupId: g.groupId, name: g.name, description: g.desc || null, totalMember: g.totalMember,
  creatorId: g.creatorId, deputyIds: g.adminIds ?? [], setting: g.setting ?? null, createdTime: g.createdTime ?? null,
});

export const shortPoll = (p) => ({
  pollId: p.poll_id, question: p.question, closed: p.closed, anonymous: p.is_anonymous, multiChoice: p.allow_multi_choices,
  creatorId: p.creator, createdTime: p.created_time, expiredTime: p.expired_time, totalVoters: p.num_vote,
  options: (p.options ?? []).map((o) => ({ optionId: o.option_id, content: o.content, votes: o.votes, voters: o.voters ?? [] })),
});

export const shortUser = (u) => ({ userId: u.userId ?? u.id, displayName: u.displayName, zaloName: u.zaloName, avatar: u.avatar ?? null });

// Bảng tin trộn ghi chú, tin ghim, bình chọn ⇒ phải lọc loại rồi mới đếm, nếu không loại này che loại kia.
export async function board(api, id, type, max = 200) {
  const hits = [];
  for (let page = 1; page <= 10 && hits.length < max; page++) {
    const items = (await api.getListBoard({ page, count: 50 }, id))?.items ?? [];
    hits.push(...items.filter((x) => x.boardType === type).map((x) => x.data));
    if (items.length < 50) break;
  }
  return hits.slice(0, max);
}

// Bình chọn chỉ có pollId, Zalo không trả nhóm ⇒ đối chiếu bảng tin của nhóm trước khi đọc/ghi,
// nếu không một khoá chỉ được một nhóm sẽ đọc được bình chọn của mọi nhóm.
export async function pollInGroup(api, a) {
  const found = (await board(api, a.groupId, 3)).some((p) => Number(p.poll_id) === a.pollId);
  if (!found) throw new HttpError(404, "poll_not_found", `Nhóm ${a.groupId} không có bình chọn ${a.pollId}.`);
}

export const mentionsOf = (ms, body) => (ms ?? []).map((m) => {
  const token = `@${m.name}`;
  const pos = body.indexOf(token);
  if (pos < 0) throw new HttpError(400, "mention_not_in_text", `Nội dung không có "${token}" để gắn nhắc tên.`);
  return { pos, uid: m.userId, len: token.length };
});

export function keyOf(ctx, a) {
  const m = ctx.store.get(a.threadId, a.msgId);
  if (!m) {
    throw new HttpError(404, "message_not_seen",
      "Cổng chưa có tin này. Gọi list_messages hoặc list_group_history để lấy đúng msgId.");
  }
  return m;
}

export const sentIds = (r) => ({ msgIds: [r?.message?.msgId, ...(r?.attachment ?? []).map((x) => x?.msgId)].filter(Boolean).map(String) });

export async function sendText(ctx, thread, type, a) {
  const content = { msg: a.text, mentions: mentionsOf(a.mentions, a.text) };
  if (a.replyToMsgId) content.quote = quoteOf(keyOf(ctx, { threadId: thread, msgId: a.replyToMsgId }));
  return sentIds(await ctx.api.sendMessage(content, thread, type));
}

export const quoteOf = (m) => ({
  content: m.raw.content, msgType: m.raw.msgType, propertyExt: m.raw.propertyExt, uidFrom: m.raw.uidFrom,
  msgId: m.raw.msgId, cliMsgId: m.raw.cliMsgId, ts: m.raw.ts, ttl: m.raw.ttl ?? 0,
});

export const sendFiles = async (ctx, thread, type, a) =>
  sentIds(await ctx.api.sendMessage({ msg: a.caption ?? "", attachments: ctx.files.toAttachments(a.files) }, thread, type));

export function documentsId(ctx) {
  const id = ctx.api.getContext()?.loginInfo?.send2me_id;
  if (!id) throw new HttpError(503, "documents_unavailable", "Zalo không trả mã hội thoại My Documents cho phiên này.");
  return String(id);
}

export const mention = {
  type: "object", additionalProperties: false, required: ["userId", "name"],
  properties: { userId, name: str("Tên hiển thị, phải xuất hiện trong text dưới dạng @tên") },
};
export const file = {
  type: "object", additionalProperties: false, required: ["filename"],
  properties: {
    filename: str("Tên tệp có đuôi", { pattern: "^[^/\\\\]+\\.[A-Za-z0-9]{1,8}$" }),
    base64: { type: "string", description: "Nội dung tệp mã hoá base64. Bỏ trống thì lấy tệp cùng tên trong thư mục gửi của cổng." },
  },
};
export const messageBody = {
  text: text("Nội dung tin"), mentions: list(mention, "Người cần nhắc tên"),
  replyToMsgId: { ...msgId, description: "Trả lời có trích dẫn tin này" },
};
export const fileBody = { files: list(file, "Tệp hoặc ảnh cần gửi", { maxItems: 10 }), caption: str("Chú thích", { maxLength: 2000 }) };
export const query = { q: str("Lọc theo chữ, không phân biệt hoa thường"), limit };

export const ok = (result) => ({ done: true, result: result === "" || result === undefined ? null : result });

export function filterRows(rows, a, textOf) {
  const q = a.q?.toLowerCase();
  const hit = q ? rows.filter((r) => String(textOf(r) ?? "").toLowerCase().includes(q)) : rows;
  return { total: hit.length, items: hit.slice(0, a.limit) };
}

// Zalo tìm nhắc hẹn chỉ theo ID, không theo hội thoại ⇒ tự đối chiếu, nếu không khoá một nhóm đụng được nhóm khác.
export async function reminderIn(ctx, id, type, rid) {
  for (let page = 1; page <= 10; page++) {
    const rows = (await ctx.api.getListReminder({ page, count: 50 }, id, type)) ?? [];
    const hit = rows.find((r) => String(r.reminderId ?? r.id) === rid);
    if (hit) return hit;
    if (rows.length < 50) break;
  }
  throw new HttpError(404, "reminder_not_found", `Hội thoại ${id} không có nhắc hẹn ${rid}.`);
}
