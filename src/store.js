// Sổ tin: đủ khoá (msgId + cliMsgId + nội dung gốc) để trích dẫn, thả cảm xúc, thu hồi.
// Luôn có bản trong bộ nhớ. Bản cài độc lập có thêm archive.js: tin được mã hoá rồi lưu xuống đĩa, và mọi lệnh đọc lấy từ đó.
const PER_THREAD = 500;
const MAX_THREADS = 500;
const MAX_TOTAL = 20_000; // tổng số tin giữ lại, vì cổng có thể chạy trong tiến trình của ứng dụng chủ
const URL_RE = /https?:\/\/[^\s<>"']+/g;

function describe(d) {
  const c = d.content;
  const type = String(d.msgType ?? "");
  if (typeof c === "string") return { text: c, links: c.match(URL_RE) ?? [] };
  const url = c?.href || c?.hdUrl || c?.normalUrl || c?.oriUrl || "";
  const title = c?.title || c?.fileName || null;
  if (type.includes("photo")) return { text: c?.description || "", links: [], attachment: { kind: "image", name: title, url } };
  if (type.includes("file")) return { text: "", links: [], attachment: { kind: "file", name: title, url } };
  // Danh thiếp: phần mô tả chứa số điện thoại ⇒ chỉ giữ tên.
  if (type.includes("recommended") && /phone|qrCodeUrl/i.test(`${c?.description ?? ""}${c?.params ?? ""}`)) return { text: `[Danh thiếp] ${title ?? ""}`.trim(), links: [] };
  const body = [c?.title, c?.description].filter((x) => typeof x === "string").join("\n");
  return { text: body, links: url && /link|recommended/.test(type) ? [url] : body.match(URL_RE) ?? [] };
}

const plain = ({ raw, type, ...m }) => m;

// Một dòng sổ, dựng lại được từ những gì đã lưu.
export const toRow = ({ raw, type, time, senderName = null, isSelf = false, replyTo = null, recalled = false }) => ({
  msgId: String(raw.msgId), senderId: String(raw.uidFrom ?? ""), senderName, isSelf, time, msgType: String(raw.msgType ?? ""), type, raw, recalled, replyTo,
  ...(recalled ? { text: "", links: [] } : describe(raw)) });

// Gõ không dấu thì tìm không dấu; gõ có dấu thì phải đúng dấu. Mọi chữ trong câu tìm đều phải có mặt.
const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");
export function matcher(q) {
  if (!q) return () => true;
  const s = q.normalize("NFC").toLowerCase(), bare = fold(s) === s, words = s.split(/\s+/).filter(Boolean);
  return (text) => { const t = String(text ?? "").normalize("NFC").toLowerCase(), x = bare ? fold(t) : t; return words.every((w) => x.includes(w)); };
}

// Tin đồng bộ từ điện thoại đánh số loại tin; đổi về tên mà websocket dùng để đọc chung một kiểu.
const TYPES = { 31: "chat.voice", 32: "chat.photo", 36: "chat.sticker", 37: "chat.doodle", 38: "chat.recommended", 43: "chat.location.new", 44: "chat.video.msg", 46: "share.file", 49: "chat.gif" };
function fromPhone(m, type, me) {
  const type_ = TYPES[m.msgType] ?? (m.meta?.attachs?.length ? `phone.${m.msgType}` : "webchat");
  let content = m.content;
  if (type_ !== "webchat") {
    let o = null; try { o = JSON.parse(m.content); } catch { /* chữ thường */ }
    content = { ...(o && typeof o === "object" ? o : { description: m.content }), ...m.meta?.attachs?.[0] };
  }
  const has = m.msgId && m.msgId !== "0"; // điện thoại không có mã chung thì tin chỉ để đọc
  return toRow({ type, time: m.ts, isSelf: m.uidFrom === me, replyTo: m.meta?.quote?.globalMsgId && m.meta.quote.globalMsgId !== "0" ? m.meta.quote.globalMsgId : null,
    raw: { content, msgType: type_, uidFrom: m.uidFrom ?? "", msgId: has ? m.msgId : `c${m.cliMsgId}`, cliMsgId: m.cliMsgId, ts: String(m.ts), ttl: m.meta?.ttl ?? 0 } });
}

export class Store {
  #threads = new Map(); // threadId → { type, items: Map(msgId → m), events: [] }
  #total = 0;
  #gone = new Set(); // mã tin đã thu hồi, kể cả tin chưa từng thấy ⇒ lịch sử lấy sau không dựng lại nội dung

  constructor(sent = null, archive = null) { this.sent = sent; this.archive = archive; }

  get #disk() { return this.archive?.ready ? this.archive : null; }
  #hidden(threadId, msgId) { const m = this.#disk?.get(threadId, msgId); return this.#gone.has(msgId) || m === null || !!m?.recalled; }

  #thread(id, type) {
    let t = this.#threads.get(id);
    if (t) this.#threads.delete(id); // đưa về cuối = vừa hoạt động
    else t = { type, items: new Map(), events: [] };
    this.#threads.set(id, t);
    if (this.#threads.size > MAX_THREADS) this.#dropOldest();
    return t;
  }

  #dropOldest() {
    const [id, t] = this.#threads.entries().next().value;
    this.#total -= t.items.size;
    this.#threads.delete(id);
  }

  #row(msg, threadId) {
    const d = msg.data;
    if (msg.isSelf === true && d.cliMsgId) {
      this.sent?.add({ threadId, type: msg.type, msgId: String(d.msgId), cliMsgId: String(d.cliMsgId), msgType: String(d.msgType ?? ""), time: Number(d.ts) || Date.now() });
    }
    // Chỉ giữ các trường cần để trích dẫn, thả cảm xúc, thu hồi, báo đã xem.
    const raw = { content: d.content, msgType: d.msgType, propertyExt: d.propertyExt, uidFrom: d.uidFrom, idTo: d.idTo, msgId: d.msgId, cliMsgId: d.cliMsgId, ts: d.ts, ttl: d.ttl, st: d.st, at: d.at, cmd: d.cmd };
    return toRow({ raw, type: msg.type, time: Number(d.ts) || Date.now(), senderName: d.dName ?? null, isSelf: msg.isSelf === true, replyTo: d.quote?.globalMsgId ? String(d.quote.globalMsgId) : null });
  }

  addMessage(msg) {
    const d = msg?.data;
    if (!d?.msgId || !msg.threadId) return;
    const t = this.#thread(String(msg.threadId), msg.type);
    if (!t.items.has(String(d.msgId))) this.#total++;
    const row = this.#row(msg, String(msg.threadId));
    t.items.set(String(d.msgId), row);
    if (t.items.size > PER_THREAD) { t.items.delete(t.items.keys().next().value); this.#total--; }
    while (this.#total > MAX_TOTAL && this.#threads.size > 1) this.#dropOldest();
    this.#disk?.put(String(msg.threadId), msg.type, [row]);
  }

  // Tin cũ lấy từ Zalo: xếp lại theo giờ rồi mới cắt, để tin cũ không đẩy tin mới ra khỏi sổ.
  // Tin sổ đã có thì giữ bản trong sổ (có thể đã bị thu hồi). Trả các tin vừa lấy, mới nhất trước.
  addHistory(threadId, msgs, type = 1) {
    if (!msgs.length) return []; // không dựng hội thoại rỗng trong list_threads
    const t = this.#thread(threadId, type);
    const got = msgs.filter((m) => m?.data?.msgId && (t.items.has(String(m.data.msgId)) || !this.#hidden(threadId, String(m.data.msgId)))).map((m) => t.items.get(String(m.data.msgId)) ?? this.#row({ ...m, isSelf: m.isSelf, type }, threadId));
    const all = new Map([...t.items.values(), ...got].sort((a, b) => a.time - b.time).map((m) => [m.msgId, m]));
    this.#total -= t.items.size;
    t.items = new Map([...all].slice(-PER_THREAD));
    this.#total += t.items.size;
    while (this.#total > MAX_TOTAL && this.#threads.size > 1) this.#dropOldest();
    this.#disk?.put(threadId, type, got);
    return got.sort((a, b) => b.time - a.time).map(plain);
  }

  // Zalo trả tin của nhiều hội thoại trong một mẻ. Lệnh thu hồi cũng nằm trong đó: áp dụng trước, để không dựng lại tin đã thu hồi.
  addOld(msgs) {
    const by = new Map();
    for (const m of msgs) {
      if (!m?.threadId || !m.data) continue;
      const id = String(m.threadId);
      if (m.data.content && typeof m.data.content === "object" && "deleteMsg" in m.data.content) {
        if (m.data.content.globalMsgId) this.recalled(id, String(m.data.content.globalMsgId), m.type);
      } else by.set(id, [...(by.get(id) ?? []), m]);
    }
    for (const [id, list] of by) this.addHistory(id, list, list[0].type);
  }

  // Kho tin điện thoại gửi sang. alive() = vẫn là tài khoản đó, chưa đăng xuất.
  async addSynced(conversations, me, alive = () => true) {
    let added = 0;
    for (const c of conversations) {
      if (!c.threadId) continue; // Zalo không cho biết là ai
      const rows = c.messages.filter((m) => m.status !== 1 && m.status !== 2).map((m) => fromPhone(m, c.type, me)); // 1, 2 = gửi hỏng, đang gửi
      for (let i = 0; i < rows.length; i += 2000) {
        if (!alive() || !this.#disk) return added;
        added += this.#disk.put(c.threadId, c.type, rows.slice(i, i + 2000));
        await new Promise((ok) => { setImmediate(ok); });
      }
    }
    return added;
  }

  async #recent(threadId, n, ok = () => true) { // mới nhất trước
    const out = [];
    for await (const m of this.#rows({ threads: [threadId] })) { if (ok(m)) out.push(m); if (out.length >= n) break; }
    return out;
  }
  async last(threadId) { return (await this.#recent(threadId, 1, (m) => /^\d+$/.test(m.msgId)))[0]?.raw ?? null; }
  async unseen(threadId, n) { return (await this.#recent(threadId, n, (m) => !m.isSelf && !m.recalled && /^\d+$/.test(m.msgId))).reverse().map((m) => m.raw); }

  addEvent(kind, threadId, type, detail) {
    if (!threadId) return;
    const t = this.#thread(String(threadId), type);
    t.events.push({ kind, time: Date.now(), ...detail });
    if (t.events.length > PER_THREAD) t.events.shift();
    if (kind === "recall" && detail.msgId) this.recalled(String(threadId), detail.msgId, type);
  }

  // Người gửi đã thu hồi ⇒ cổng cũng không giữ nội dung nữa.
  recalled(threadId, msgId, type = this.typeOf(threadId)) {
    this.sent?.remove(msgId);
    this.#disk?.recall(threadId, msgId, type);
    this.#gone.add(msgId);
    if (this.#gone.size > MAX_TOTAL) this.#gone.delete(this.#gone.values().next().value);
    const m = this.#threads.get(threadId)?.items.get(msgId);
    if (m) Object.assign(m, { recalled: true, text: "", links: [], attachment: undefined, raw: { msgId: m.raw.msgId, cliMsgId: m.raw.cliMsgId, uidFrom: m.raw.uidFrom } });
  }

  // Người dùng xoá tin ở phía mình: không giữ, không tìm ra nữa. Mã tin đã gửi vẫn còn trong sổ để thu hồi được.
  hide(threadId, msgId) {
    this.#disk?.hide(threadId, msgId, this.typeOf(threadId));
    this.#gone.add(msgId);
    if (this.#threads.get(threadId)?.items.delete(msgId)) this.#total--;
  }

  get(threadId, msgId) {
    const m = this.#threads.get(threadId)?.items.get(msgId) ?? this.#disk?.get(threadId, msgId);
    return m && !m.recalled ? m : null;
  }

  drop(threadId) { // người dùng xoá hội thoại
    const t = this.#threads.get(threadId);
    if (t) { this.#total -= t.items.size; this.#threads.delete(threadId); }
    this.#disk?.drop(threadId);
  }

  image(threadId, msgId) { return this.#disk?.image(threadId, msgId) ?? null; }
  keepImage(threadId, row, got) { if (this.#disk?.wantsImage(threadId, row)) this.#disk.putImage(threadId, row.msgId, got); }
  gaps({ type, from = 0, to = Infinity }) { return (this.#disk?.gaps() ?? []).filter((g) => (type === undefined || g.threadType === (type === 1 ? "group" : "user")) && g.to > from && g.from < to); }

  typeOf(threadId) { return this.#threads.get(threadId)?.type ?? this.#disk?.typeOf(threadId); }

  threads(limit, allowed) {
    if (this.#disk) {
      const all = new Map(this.#disk.threads(Infinity, allowed).map((t) => [t.threadId, t]));
      for (const m of this.#fleeting(null, 0, Infinity)) {
        if (allowed && !allowed.includes(m.threadId)) continue;
        const t = all.get(m.threadId) ?? { threadId: m.threadId, threadType: this.typeOf(m.threadId) === 1 ? "group" : "user", messages: 0, lastTime: 0 };
        all.set(m.threadId, { ...t, messages: t.messages + 1, lastTime: Math.max(t.lastTime, m.time) });
      }
      return [...all.values()].sort((a, b) => b.lastTime - a.lastTime).slice(0, limit);
    }
    return [...this.#threads].reverse().filter(([id]) => !allowed || allowed.includes(id)).slice(0, limit)
      .map(([id, t]) => ({ threadId: id, threadType: t.type === 1 ? "group" : "user", messages: t.items.size, lastTime: [...t.items.values()].at(-1)?.time ?? null }));
  }

  async *#rows({ threads = null, from = 0, to = Infinity }) {
    if (!this.#disk) { yield* this.#held(threads, from, to); return; }
    const extra = this.#fleeting(threads, from, to);
    for await (const m of this.#disk.scan({ threads, from, to: Math.min(to, Number.MAX_SAFE_INTEGER) })) {
      while (extra.length && extra[0].time > m.time) yield extra.shift();
      yield m;
    }
    yield* extra;
  }
  #held(threads, from, to) { // tin trong bộ nhớ, mới nhất trước
    const all = (threads ?? [...this.#threads.keys()]).flatMap((id) => [...(this.#threads.get(id)?.items.values() ?? [])].reverse().map((m) => ({ threadId: id, ...m })));
    return all.filter((m) => m.time >= from && m.time <= to).sort((a, b) => b.time - a.time);
  }
  // Tin tự xoá không xuống đĩa, nên phải ghép từ bộ nhớ vào khi đọc.
  #fleeting(threads, from, to) { return this.#held(threads, from, to).filter((m) => Number(m.raw.ttl) > 0); }

  // Tìm trong một, vài hoặc mọi hội thoại, mới nhất trước.
  async search({ q, threads = null, senderId, from, to, limit }) {
    const hit = matcher(q), out = [];
    for await (const m of this.#rows({ threads, from, to })) {
      if ((senderId && m.senderId !== senderId) || !hit(`${m.text} ${m.attachment?.name ?? ""}`)) continue;
      if (out.length === limit) return { items: out, more: true };
      out.push(plain(m));
    }
    return { items: out, more: false };
  }

  async messages(threadId, a) { return (await this.search({ ...a, threads: [threadId] })).items.map(({ threadId: _, ...m }) => m); }

  async attachments(threadId, { q, kind, limit }) {
    const hit = matcher(q), rows = [];
    for await (const m of this.#rows({ threads: [threadId] })) {
      const found = [...(m.attachment ? [m.attachment] : []), ...m.links.map((url) => ({ kind: "link", name: m.text.slice(0, 120) || null, url }))];
      rows.push(...found.filter((r) => (!kind || r.kind === kind) && hit(`${r.name} ${r.url}`)).map((r) => ({ msgId: m.msgId, senderName: m.senderName, time: m.time, ...r })));
      if (rows.length >= limit) break;
    }
    return rows.slice(0, limit);
  }

  events(threadId, limit) { return (this.#threads.get(threadId)?.events ?? []).slice(-limit).reverse(); }

  // Gắn vào listener đang chạy (của chính cổng, hoặc của ứng dụng chủ).
  // live() sai = kết nối cũ còn sót: tin của nó không được lẫn vào sổ của tài khoản đang đăng nhập.
  attach(listener, live = () => true) {
    // Lỗi của sổ tin không được làm ứng dụng chủ mất tin.
    const on = (name, fn) => listener.on(name, (x) => { if (live()) try { fn(x); } catch (e) { console.error(`[lp-zalo-mcp] bỏ qua sự kiện ${name}:`, e?.message); } });
    on("message", (m) => this.addMessage(m));
    on("old_messages", (msgs) => this.addOld(msgs));
    on("reaction", (r) => this.addEvent("reaction", r.threadId, r.isGroup ? 1 : 0, {
      userId: String(r.data?.uidFrom ?? ""), userName: r.data?.dName ?? null, icon: r.data?.content?.rIcon ?? null,
      msgIds: (r.data?.content?.rMsg ?? []).map((x) => String(x.gMsgID)) }));
    on("undo", (u) => this.addEvent("recall", u.threadId, u.isGroup ? 1 : 0, {
      userId: String(u.data?.uidFrom ?? ""), msgId: String(u.data?.content?.globalMsgId ?? "") }));
    on("group_event", (g) => this.addEvent("group", g.threadId, 1, {
      action: g.type, by: String(g.data?.sourceId ?? ""), members: (g.data?.updateMembers ?? []).map((x) => ({ userId: x.id, name: x.dName })) }));
  }
}
