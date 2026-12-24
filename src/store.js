// Sổ tin trong BỘ NHỚ: đủ khoá (msgId + cliMsgId + nội dung gốc) để trích dẫn, thả cảm xúc, thu hồi.
// Không ghi tin của người khác xuống đĩa; khởi động lại là bắt đầu sổ mới.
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

export class Store {
  #threads = new Map(); // threadId → { type, items: Map(msgId → m), events: [] }
  #total = 0;
  #gone = new Set(); // mã tin đã thu hồi, kể cả tin chưa từng thấy ⇒ lịch sử lấy sau không dựng lại nội dung

  constructor(sent = null) { this.sent = sent; }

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
    return {
      msgId: String(d.msgId), senderId: String(d.uidFrom ?? ""), senderName: d.dName ?? null, isSelf: msg.isSelf === true,
      time: Number(d.ts) || Date.now(), msgType: String(d.msgType ?? ""), type: msg.type, raw, recalled: false,
      replyTo: d.quote?.globalMsgId ? String(d.quote.globalMsgId) : null, ...describe(d),
    };
  }

  addMessage(msg) {
    const d = msg?.data;
    if (!d?.msgId || !msg.threadId) return;
    const t = this.#thread(String(msg.threadId), msg.type);
    if (!t.items.has(String(d.msgId))) this.#total++;
    t.items.set(String(d.msgId), this.#row(msg, String(msg.threadId)));
    if (t.items.size > PER_THREAD) { t.items.delete(t.items.keys().next().value); this.#total--; }
    while (this.#total > MAX_TOTAL && this.#threads.size > 1) this.#dropOldest();
  }

  // Tin cũ lấy từ Zalo: xếp lại theo giờ rồi mới cắt, để tin cũ không đẩy tin mới ra khỏi sổ.
  // Tin sổ đã có thì giữ bản trong sổ (có thể đã bị thu hồi). Trả các tin vừa lấy, mới nhất trước.
  addHistory(threadId, msgs, type = 1) {
    if (!msgs.length) return []; // không dựng hội thoại rỗng trong list_threads
    const t = this.#thread(threadId, type);
    const got = msgs.filter((m) => m?.data?.msgId && (t.items.has(String(m.data.msgId)) || !this.#gone.has(String(m.data.msgId)))).map((m) => t.items.get(String(m.data.msgId)) ?? this.#row({ ...m, isSelf: m.isSelf, type }, threadId));
    const all = new Map([...t.items.values(), ...got].sort((a, b) => a.time - b.time).map((m) => [m.msgId, m]));
    this.#total -= t.items.size;
    t.items = new Map([...all].slice(-PER_THREAD));
    this.#total += t.items.size;
    while (this.#total > MAX_TOTAL && this.#threads.size > 1) this.#dropOldest();
    return got.sort((a, b) => b.time - a.time).map(plain);
  }

  // Zalo trả tin của nhiều hội thoại trong một mẻ. Lệnh thu hồi cũng nằm trong đó: áp dụng trước, để không dựng lại tin đã thu hồi.
  addOld(msgs) {
    const by = new Map();
    for (const m of msgs) {
      if (!m?.threadId || !m.data) continue;
      const id = String(m.threadId);
      if (m.data.content && typeof m.data.content === "object" && "deleteMsg" in m.data.content) {
        if (m.data.content.globalMsgId) this.recalled(id, String(m.data.content.globalMsgId));
      } else by.set(id, [...(by.get(id) ?? []), m]);
    }
    for (const [id, list] of by) this.addHistory(id, list, list[0].type);
  }

  last(threadId) { return [...(this.#threads.get(threadId)?.items.values() ?? [])].at(-1)?.raw ?? null; }
  unseen(threadId, n) { return [...(this.#threads.get(threadId)?.items.values() ?? [])].filter((m) => !m.isSelf && !m.recalled).slice(-n).map((m) => m.raw); }

  addEvent(kind, threadId, type, detail) {
    if (!threadId) return;
    const t = this.#thread(String(threadId), type);
    t.events.push({ kind, time: Date.now(), ...detail });
    if (t.events.length > PER_THREAD) t.events.shift();
    if (kind === "recall" && detail.msgId) this.recalled(String(threadId), detail.msgId);
  }

  // Người gửi đã thu hồi ⇒ cổng cũng không giữ nội dung nữa.
  recalled(threadId, msgId) {
    this.sent?.remove(msgId);
    this.#gone.add(msgId);
    if (this.#gone.size > MAX_TOTAL) this.#gone.delete(this.#gone.values().next().value);
    const m = this.#threads.get(threadId)?.items.get(msgId);
    if (m) Object.assign(m, { recalled: true, text: "", links: [], attachment: undefined, raw: { msgId: m.raw.msgId, cliMsgId: m.raw.cliMsgId, uidFrom: m.raw.uidFrom } });
  }

  get(threadId, msgId) {
    const m = this.#threads.get(threadId)?.items.get(msgId);
    return m && !m.recalled ? m : null;
  }

  typeOf(threadId) { return this.#threads.get(threadId)?.type; }

  threads(limit, allowed) {
    return [...this.#threads].reverse().filter(([id]) => !allowed || allowed.includes(id)).slice(0, limit)
      .map(([id, t]) => ({ threadId: id, threadType: t.type === 1 ? "group" : "user", messages: t.items.size, lastTime: [...t.items.values()].at(-1)?.time ?? null }));
  }

  messages(threadId, { q, limit }) {
    const s = q?.toLowerCase();
    return [...(this.#threads.get(threadId)?.items.values() ?? [])].reverse()
      .filter((m) => !s || m.text.toLowerCase().includes(s)).slice(0, limit)
      .map(plain);
  }

  attachments(threadId, { q, kind, limit }) {
    const s = q?.toLowerCase();
    const rows = [];
    for (const m of [...(this.#threads.get(threadId)?.items.values() ?? [])].reverse()) {
      const base = { msgId: m.msgId, senderName: m.senderName, time: m.time };
      if (m.attachment) rows.push({ ...base, ...m.attachment });
      for (const url of m.links) rows.push({ ...base, kind: "link", name: m.text.slice(0, 120) || null, url });
    }
    return rows.filter((r) => (!kind || r.kind === kind) && (!s || `${r.name} ${r.url}`.toLowerCase().includes(s))).slice(0, limit);
  }

  events(threadId, limit) { return (this.#threads.get(threadId)?.events ?? []).slice(-limit).reverse(); }

  // Gắn vào listener đang chạy (của chính cổng, hoặc của ứng dụng chủ).
  attach(listener) {
    // Lỗi của sổ tin không được làm ứng dụng chủ mất tin.
    const on = (name, fn) => listener.on(name, (x) => { try { fn(x); } catch (e) { console.error(`[lp-zalo-mcp] bỏ qua sự kiện ${name}:`, e?.message); } });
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
