// Lõi: kiểm quyền → kiểm tham số → (xếp hàng nếu là lệnh ghi) → gọi Zalo → lọc dữ liệu nhạy cảm.
import fs from "node:fs";
import path from "node:path";

import { HttpError } from "./errors.js";
import { Files } from "./files.js";
import { FUNCTIONS } from "./functions.js";
import { ImageKeeper } from "./keep-images.js";
import { Schedules } from "./schedules.js";
import { Sent } from "./sent.js";
import { Store } from "./store.js";
import { Vault, wipe } from "./vault.js";
import { validate } from "./validate.js";

const HIDDEN = /^(phone(number)?|sdt|cookie|zpw_enk|zpw_sek|imei|token|secret(key)?)$/i;
const CALL_TIMEOUT_MS = 45_000;
const AUDIT_MAX = 5 * 1024 * 1024; // quá cỡ thì đổi tên thành .1, giữ một bản cũ
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

function scrub(v) {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([k]) => !HIDDEN.test(k)).map(([k, x]) => [k, scrub(x)]));
  return typeof v === "bigint" ? String(v) : v;
}

const withTimeout = (p) => {
  let t;
  return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new HttpError(504, "zalo_timeout", "Zalo không trả lời. Lệnh ghi có thể đã chạy, hãy đọc lại trước khi gửi lần nữa.")), CALL_TIMEOUT_MS); })]).finally(() => clearTimeout(t));
};

// Kể cả hàm GET mức send như xem trước link: địa chỉ do agent viết có thể mang nội dung tin ra ngoài.
const actsOut = (f) => f.method !== "GET" || f.level !== "read";

export class Core {
  #tail = Promise.resolve();
  #recent = [];
  #waiting = 0;

  constructor({ dataDir, vault = null, archive = null, gapMs = [1000, 3000], perMinute = 15, maxQueue = 5, recallGapMs = 800, fetch = globalThis.fetch }) {
    this.dataDir = dataDir;
    this.vault = vault ?? new Vault(dataDir);
    this.archive = archive; // chỉ bản cài độc lập lưu tin xuống đĩa
    this.names = new Map(); // tên người và nhóm đã hỏi Zalo
    this.gapMs = gapMs;
    this.perMinute = perMinute;
    this.maxQueue = maxQueue;
    this.recallGapMs = recallGapMs;
    this.fetch = fetch; // tải ảnh từ kho của Zalo
    const outbox = path.join(dataDir, "outbox");
    fs.mkdirSync(outbox, { recursive: true, mode: 0o700 });
    this.files = new Files(outbox);
    this.sent = new Sent(path.join(dataDir, "sent.jsonl"));
    this.store = new Store(this.sent, archive);
    this.images = archive && new ImageKeeper({ archive, fetch });
    this.api = null;
    this.schedules = null;
  }

  setApi(api) { this.api = api; if (api) this.store.attach(api.listener, () => this.api === api); }
  openHistory(uid) { this.uid = uid; this.archive?.use(uid); this.#fillImages(); }
  #fillImages() { this.images?.fill().catch((e) => console.error("[lp-zalo-mcp] giữ ảnh:", e.message)); }
  setHistory(o) { this.archive.set(o); if (this.api && this.archive.options.on) this.archive.use(this.uid); if (this.archive.options.on && this.archive.options.images) this.#fillImages(); else this.images.clear(); return this.archive.status(); }
  clearApi() { this.api = null; } // giữ sổ tin để nối lại vẫn trích dẫn được
  // Tin đã lưu vẫn nằm trên máy, mã hoá, mỗi tài khoản một tệp: đăng nhập lại đúng tài khoản đó mới mở ra.
  forget() { this.api = null; this.sent.clear(); this.schedules?.clear(); // threadId của tài khoản khác không dùng lại được
    this.images?.clear(); this.archive?.close(); this.names.clear();
    this.store = new Store(this.sent, this.archive); }

  // Đăng xuất kèm xoá sạch.
  purge() { this.forget(); wipe(this.dataDir, this.vault); }

  // Lịch nhắc chỉ có ở bản cài độc lập; ứng dụng nhúng đã có bộ lịch riêng.
  startSchedules(keys) {
    this.schedules = new Schedules(path.join(this.dataDir, "schedules.json"));
    this.schedules.start((r) => this.sendScheduled(r, keys));
  }

  async sendScheduled(r, keys) {
    const key = keys.get(r.keyId);
    if (!key) throw new HttpError(403, "key_revoked", "Khoá tạo lịch này không còn hiệu lực.");
    return this.call("send_message", { threadId: r.threadId, threadType: r.threadType, text: r.text, ...(r.mentions && { mentions: r.mentions }) }, key);
  }

  // Khoá bị giới hạn hội thoại chỉ thấy hàm nào chỉ rõ được hội thoại.
  functionsFor(key) {
    return FUNCTIONS.filter((f) => key.levels.includes(f.level) && (!f.needsSchedules || this.schedules)
      && (!(key.threads || (actsOut(f) && key.writeThreads)) || (!f.wide && f.params.threadId) || f.params.groupId || ["get_account", "list_threads"].includes(f.name)));
  }

  // Kiểm mức và phạm vi. Tách riêng để máy chủ từ chối TRƯỚC khi đọc thân yêu cầu.
  authorize(name, key) {
    const f = FUNCTIONS.find((x) => x.name === name);
    if (!f) throw new HttpError(404, "unknown_function", `Không có hàm ${name}.`);
    if (!key.levels.includes(f.level)) throw new HttpError(403, "level_not_allowed", `Khoá này không có mức "${f.level}".`);
    if (!this.functionsFor(key).includes(f)) throw new HttpError(403, "scope_not_allowed", "Khoá này chỉ dùng được trong các hội thoại đã chỉ định.");
    return f;
  }

  #inScope(key, f, ids) {
    const scopes = [key.threads, actsOut(f) && key.writeThreads].filter(Boolean);
    for (const id of ids) if (id && scopes.some((s) => !s.includes(String(id)))) throw new HttpError(403, "thread_not_allowed", `Khoá này không được đụng tới hội thoại ${String(id).slice(0, 25)}.`);
    if (key.readThreads && !actsOut(f)) for (const id of ids) if (id && !key.readThreads.includes(String(id))) {
      throw new HttpError(403, "read_not_allowed", "Người dùng chưa cho đọc nơi này. Họ được hỏi ngay trong ứng dụng AI nếu ứng dụng chạy bản mới; không thì tự cho đọc trên trang quản lý (lệnh lp-zalo-mcp open).");
    }
  }

  async call(name, args, key, signal) {
    const f = this.authorize(name, key);
    const input = { ...args };
    const documents = f.name === "list_documents" ? this.api?.getContext?.()?.loginInfo?.send2me_id : null; // đọc một hội thoại mà không nêu ID
    this.#inScope(key, f, [input.threadId, input.groupId, documents]); // trước khi tra sổ tin, để không dò được hội thoại nào có thật
    if (f.params.threadType && input.threadType === undefined && !f.params.toThreadIds) {
      const t = this.store.typeOf(String(input.threadId));
      if (t !== undefined) input.threadType = t === 1 ? "group" : "user";
      else throw new HttpError(400, "invalid_argument", "body.threadType: cần khai user hoặc group vì cổng chưa thấy hội thoại này");
    }
    const a = validate(f.inputSchema, input);
    if (a.toThreadIds && !a.threadType) throw new HttpError(400, "invalid_argument", "body.threadType: bắt buộc khi chuyển tiếp");
    this.#inScope(key, f, a.toThreadIds ?? []);
    if (!this.api) throw new HttpError(503, "not_paired", "Chưa ghép tài khoản Zalo, hoặc phiên đã mất.");
    delete a.confirm;
    const ctx = { api: this.api, fetch: this.fetch, store: this.store, files: this.files, allowedThreads: key.threads ?? key.readThreads ?? null, namedThreads: key.threads ?? null, readPlaces: key.readThreads?.length, sent: this.sent, schedules: this.schedules, keyId: key.id, pause: () => sleep(this.recallGapMs), addNames: (rows) => this.#addNames(rows), auditLog: (n) => this.auditLog(n) };
    const run = () => withTimeout(Promise.resolve().then(() => f.run(ctx, a))).catch((e) => { throw toHttp(e); });
    const writes = f.method !== "GET";
    try {
      const out = writes ? await this.#enqueue(run, signal) : await run();
      if (writes) this.#audit(f, a, key, out?.failed?.length ? "partial" : "ok");
      return scrub(out);
    } catch (e) {
      if (writes && e.status !== 429) this.#audit(f, a, key, e.code ?? "error");
      throw e;
    }
  }

  // Tin lấy từ điện thoại không kèm tên người gửi, và sổ tin không có tên nhóm: hỏi Zalo một lần rồi nhớ. Không hỏi được thì để trống.
  async #addNames(rows) {
    const need = (ids) => [...new Set(ids)].filter((id) => id && id !== "0" && !this.names.has(id)).slice(0, 50);
    const users = need(rows.flatMap((r) => [r.senderName ? null : r.senderId, r.threadId && this.store.typeOf(r.threadId) !== 1 ? r.threadId : null]));
    const groups = need(rows.map((r) => (r.threadId && this.store.typeOf(r.threadId) === 1 ? r.threadId : null)));
    await Promise.all([
      users.length && this.api.getUserInfo(users).then((r) => { for (const u of Object.values(r?.changed_profiles ?? {})) this.names.set(String(u.userId), u.displayName); }),
      groups.length && this.api.getGroupInfo(groups).then((r) => { for (const [id, g] of Object.entries(r?.gridInfoMap ?? {})) this.names.set(id, g.name); }),
    ].map((p) => Promise.resolve(p).catch(() => {})));
    return rows.map((r) => ({ ...(r.threadId && { threadId: r.threadId, threadName: this.names.get(r.threadId) ?? null }), ...r, senderName: r.senderName ?? this.names.get(r.senderId) ?? null }));
  }

  // Lệnh ghi chạy lần lượt, nghỉ ngẫu nhiên giữa hai lệnh: gửi dồn dập là lý do hay gặp khiến tài khoản bị khoá.
  #enqueue(run, signal) {
    if (this.#waiting >= this.maxQueue) throw new HttpError(429, "queue_full", "Còn nhiều lệnh ghi đang chờ. Thử lại sau.");
    const now = Date.now();
    this.#recent = this.#recent.filter((t) => now - t < 60_000);
    if (this.#recent.length >= this.perMinute) throw new HttpError(429, "rate_limited", `Quá ${this.perMinute} lệnh ghi mỗi phút. Thử lại sau.`);
    this.#recent.push(now);
    this.#waiting++;
    const p = this.#tail.then(() => {
      // Bên gọi đã bỏ đi thì không gửi nữa: họ có thể đã gửi lại, chạy tiếp là thành hai tin.
      if (signal?.aborted) throw new HttpError(499, "client_closed", "Bên gọi đã ngắt trước khi lệnh chạy, lệnh không được thực hiện.");
      return run();
    }).finally(() => { this.#waiting--; });
    const [min, max] = this.gapMs;
    this.#tail = p.catch(() => {}).then(() => sleep(min + Math.random() * (max - min)));
    return p;
  }

  get #auditFile() { return path.join(this.dataDir, "audit.jsonl"); }

  auditLog(n) {
    if (!fs.existsSync(this.#auditFile)) return [];
    const fd = fs.openSync(this.#auditFile, "r");
    try {
      const size = fs.fstatSync(fd).size;
      const b = Buffer.alloc(Math.min(size, 256 * 1024)); // chỉ đọc phần đuôi, không giữ tiến trình chủ
      fs.readSync(fd, b, 0, b.length, size - b.length);
      const rows = b.toString("utf8").split("\n").flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); // bỏ dòng ghi dở
      return rows.slice(-n).reverse();
    } finally { fs.closeSync(fd); }
  }

  // Sổ kiểm: ai gọi gì, vào đâu, kết quả. KHÔNG ghi nội dung tin.
  #audit(f, a, key, result) {
    const line = { time: new Date().toISOString(), key: key.id, keyName: key.name, function: f.name, thread: a.threadId ?? a.groupId ?? null, target: a.userId ?? a.memberIds ?? a.toThreadIds ?? null, result };
    try {
      if (fs.existsSync(this.#auditFile) && fs.statSync(this.#auditFile).size > AUDIT_MAX) fs.renameSync(this.#auditFile, `${this.#auditFile}.1`);
      fs.appendFileSync(this.#auditFile, `${JSON.stringify(line)}\n`, { mode: 0o600 });
    } catch (e) { console.error("[lp-zalo-mcp] không ghi được sổ kiểm:", e.message); }
  }
}

function toHttp(e) {
  if (e instanceof HttpError) return e;
  if (e?.name === "ZcaApiError" && e.code === 113) return new HttpError(403, "not_available", "Zalo không mở tính năng này cho tài khoản đang dùng (mã 113).");
  if (e?.name === "ZcaApiError") return new HttpError(502, "zalo_error", `Zalo từ chối${e.code != null ? ` (mã ${e.code})` : ""}: ${e.message}`);
  console.error("[lp-zalo-mcp] lỗi ngoài dự kiến:", e?.stack ?? e);
  return new HttpError(500, "internal_error", "Lỗi trong cổng, xem log máy chủ.");
}
