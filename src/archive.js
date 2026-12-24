// Tin đã lưu trên máy: SQLite có sẵn trong Node, mỗi tài khoản một tệp. Nội dung, tên, mã hội thoại đều mã hoá (vault.js);
// ai chép được tệp chỉ thấy số lượng tin và giờ. Chỉ bản cài độc lập dùng; ứng dụng nhúng tự quyết việc lưu của nó.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { imageResult, isImage } from "./images.js";
import { toRow } from "./store.js";

const DAY = 864e5, PAGE = 1000, GAP_MS = 5 * 60_000, HEARD_MS = 60_000, WAITING = 10, HEARD = 20, // hai dấu nội bộ để chung bảng gap
  MAX_IMAGE_BYTES = 2e9;
export const DEFAULTS = { on: true, days: 365, images: false };

export class Archive {
  #dir; #vault; #save; #db = null; #q = {}; #threads = new Map(); #names = new Map(); #count = 0; #images = { count: 0, bytes: 0 }; #timer = null; #heard = 0;
  uid = null; error = null; onImages = null;

  constructor({ dir, vault, load = () => null, save = () => {} }) {
    this.#dir = dir; this.#vault = vault; this.#save = save;
    this.options = { ...DEFAULTS, ...load() };
  }

  get ready() { return !!this.#db; }

  status() {
    const { on, days, images } = this.options;
    const base = { on, days, images, savedImages: this.#images.count, imagesFull: this.#images.bytes >= MAX_IMAGE_BYTES, gaps: this.gaps(), protectedBy: this.#vault.by, error: this.error };
    if (!this.#db) return { ...base, messages: null, oldest: null, bytes: null };
    return { ...base, messages: this.#count, oldest: this.#db.prepare("SELECT min(t) AS t FROM m WHERE data IS NOT NULL").get().t, bytes: ["", "-wal"].reduce((n, x) => n + (fs.statSync(this.#path(this.uid) + x, { throwIfNoEntry: false })?.size ?? 0), 0) };
  }

  #path(uid) { return path.join(this.#dir, `history-${this.#vault.tag(`uid:${uid}`).toString("hex")}.db`); }

  // Mở sổ của tài khoản đang đăng nhập. Hỏng thì cổng vẫn chạy bằng bộ nhớ và nói rõ ở status().
  use(uid) {
    if (this.#db && this.uid === uid) return;
    this.close();
    if (!this.options.on) return;
    this.error = null;
    try {
      const file = this.#path(uid);
      if (!fs.existsSync(file)) fs.closeSync(fs.openSync(file, "a", 0o600));
      const db = this.#db = new DatabaseSync(file);
      db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA secure_delete=ON;
        CREATE TABLE IF NOT EXISTS thread (n INTEGER PRIMARY KEY, id BLOB UNIQUE NOT NULL, data BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS m (thread INTEGER NOT NULL, id BLOB NOT NULL, t INTEGER NOT NULL, data BLOB, PRIMARY KEY (thread, id));
        CREATE INDEX IF NOT EXISTS m_thread_t ON m (thread, t); CREATE INDEX IF NOT EXISTS m_t ON m (t);
        CREATE TABLE IF NOT EXISTS gap (type INTEGER NOT NULL, f INTEGER NOT NULL, t INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS img (thread INTEGER NOT NULL, id BLOB NOT NULL, t INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (thread, id));`);
      this.#q = { thread: db.prepare("INSERT INTO thread (id, data) VALUES (?, ?)"), add: db.prepare("INSERT OR IGNORE INTO m (thread, id, t, data) VALUES (?, ?, ?, ?)"),
        get: db.prepare("SELECT t, data FROM m WHERE thread=? AND id=?"), set: db.prepare("UPDATE m SET data=? WHERE thread=? AND id=?"),
        img: db.prepare("SELECT data FROM img WHERE thread=? AND id=?"), addImg: db.prepare("INSERT OR IGNORE INTO img (thread, id, t, data) VALUES (?, ?, ?, ?)"), noImg: db.prepare("DELETE FROM img WHERE thread=? AND id=?") };
      for (const r of db.prepare("SELECT n, id, data FROM thread").all()) {
        const { threadId, type } = JSON.parse(this.#vault.open(r.data, `thread:${hex(r.id)}`));
        this.#threads.set(threadId, { n: r.n, type }); this.#names.set(r.n, threadId);
      }
      this.uid = uid;
      if (!this.options.images) this.#clearImages(file); // lần tắt trước không mở được sổ này
      this.prune();
      this.#timer = setInterval(() => this.prune(), DAY / 4);
      this.#timer.unref();
    } catch (e) {
      console.error("[lp-zalo-mcp] không mở được tin đã lưu:", e.message);
      this.close();
      this.error = "Không mở được tin đã lưu trên máy, đang chỉ giữ tin trong bộ nhớ. Tắt lưu rồi bật lại để bắt đầu sổ mới.";
    }
  }

  close() {
    clearInterval(this.#timer);
    try { this.#db?.close(); } catch { /* đã đóng */ }
    this.#db = null; this.uid = null; this.#q = {}; this.#threads.clear(); this.#names.clear(); this.#count = 0; this.#images = { count: 0, bytes: 0 }; this.#heard = 0;
  }

  prune(now = Date.now()) {
    if (!this.#db) return;
    const old = now - this.options.days * DAY;
    this.#db.prepare("DELETE FROM gap WHERE t < ?").run(old);
    if (this.#db.prepare("DELETE FROM img WHERE t < ?").run(old).changes + this.#db.prepare("DELETE FROM m WHERE t < ?").run(old).changes) this.#flush();
    this.#images = { ...this.#db.prepare("SELECT count(*) AS count, coalesce(sum(length(data)), 0) AS bytes FROM img").get() };
    this.#count = this.#db.prepare("SELECT count(*) AS n FROM m WHERE data IS NOT NULL").get().n;
  }

  // Nội dung vừa xoá còn nằm trong tệp -wal cho tới khi gộp vào tệp chính.
  #flush() { this.#db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); }

  // Tắt = xoá luôn những gì đã lưu, của mọi tài khoản từng đăng nhập ở đây.
  set({ on, days, images }) {
    const now = { ...this.options, ...(on !== undefined && { on }), ...(days !== undefined && { days }), ...(images !== undefined && { images }) }, uid = this.uid;
    this.#save(this.options = now);
    if (images === false) for (const f of fs.readdirSync(this.#dir)) if (/^history-[0-9a-f]+\.db$/.test(f)) {
      try { this.#clearImages(path.join(this.#dir, f)); } catch (e) { console.error("[lp-zalo-mcp] chưa xoá được ảnh đã giữ, lần đăng nhập sau xoá tiếp:", e.message); }
    }
    if (!now.on) {
      this.close(); this.error = null;
      for (const f of fs.readdirSync(this.#dir)) if (/^history-[0-9a-f]+\.db/.test(f)) fs.rmSync(path.join(this.#dir, f), { force: true });
    } else if (uid) this.prune();
    return this.status();
  }

  // Tắt giữ ảnh là xoá ở sổ của mọi tài khoản, kể cả khi đang đăng xuất. VACUUM trả lại chỗ trống cho ổ đĩa.
  #clearImages(file) {
    const own = this.#db && file === this.#path(this.uid), db = own ? this.#db : new DatabaseSync(file);
    try {
      db.exec("PRAGMA secure_delete=ON");
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='img'").get() && db.prepare("DELETE FROM img").run().changes) db.exec("VACUUM; PRAGMA wal_checkpoint(TRUNCATE)");
    } finally { if (!own) db.close(); }
  }

  // Khoảng có thể thiếu tin: cổng tắt, mà lúc nối lại Zalo không gửi đủ về tới tin cuối cùng đã lưu.
  gaps() { return this.#db ? this.#db.prepare("SELECT type, f, t FROM gap WHERE type < 2 ORDER BY t DESC").all().map((g) => ({ threadType: g.type === 1 ? "group" : "user", from: g.f, to: g.t })) : []; }

  // Vừa nhận được gì đó từ Zalo: tới lúc này kết nối còn sống, nên tin tới đây là đủ. Ghi tối đa mỗi phút một lần.
  heard(now = Date.now()) {
    if (!this.#db || now - this.#heard < HEARD_MS) return;
    this.#heard = now;
    this.#db.prepare("DELETE FROM gap WHERE type=?").run(HEARD);
    this.#db.prepare("INSERT INTO gap (type, f, t) VALUES (?, ?, ?)").run(HEARD, now, now);
  }

  // Lúc nối lại: mốc cuối cùng chắc chắn đã đủ tin. Ghi mốc xuống đĩa cho tới khi lấy bù xong, để đứt giữa chừng không mất dấu.
  since(type) {
    if (!this.#db) return null;
    const mark = (t) => this.#db.prepare("SELECT f FROM gap WHERE type=?").get(t)?.f, old = mark(type + WAITING);
    if (old !== undefined) return old;
    const last = this.#newest(type);
    if (last === null) return null;
    const from = Math.max(last, mark(HEARD) ?? 0);
    this.#db.prepare("INSERT INTO gap (type, f, t) VALUES (?, ?, ?)").run(type + WAITING, from, Date.now());
    return from;
  }

  #newest(type) {
    const all = this.#db.prepare("SELECT thread, max(t) AS t FROM m WHERE data IS NOT NULL GROUP BY thread").all().filter((r) => this.#threads.get(this.#names.get(r.thread))?.type === type);
    return all.length ? Math.max(...all.map((r) => r.t)) : null;
  }

  // Từ mốc from tới giờ đã đủ tin. last = tin cuối cùng có trước lượt lấy này; còn hở giữa hai mốc thì ghi lại.
  covered(type, from, last = null) {
    if (!this.#db) return;
    this.#db.prepare("DELETE FROM gap WHERE type=? AND f>=?").run(type, from);
    this.#db.prepare("DELETE FROM gap WHERE type=? AND f>=?").run(type + WAITING, Math.min(from, last ?? from));
    this.#db.prepare("UPDATE gap SET t=? WHERE type=? AND t>?").run(from, type, from);
    if (last === null || from - last < GAP_MS) return;
    this.#db.prepare("DELETE FROM gap WHERE type=? AND f>=?").run(type, last);
    this.#db.prepare("INSERT INTO gap (type, f, t) VALUES (?, ?, ?)").run(type, last, from);
  }

  // Ảnh đã giữ. Tin bị thu hồi, xoá hay quá hạn thì ảnh mất theo.
  wantsImage(threadId, row) {
    if (!this.#db || !this.options.images || this.#images.bytes >= MAX_IMAGE_BYTES || !isImage(row)) return false;
    const m = this.get(threadId, row.msgId);
    return !!m && !m.recalled && !this.#q.img.get(this.#threads.get(threadId).n, this.#vault.tag(`msg:${threadId}:${row.msgId}`));
  }

  putImage(threadId, msgId, { base64, note }) {
    const m = this.options.images && this.get(threadId, msgId);
    if (!m || m.recalled) return; // vừa thu hồi trong lúc đang tải
    const { n } = this.#threads.get(threadId), id = this.#vault.tag(`msg:${threadId}:${msgId}`);
    const data = this.#vault.seal(Buffer.concat([Buffer.from([note ? 1 : 0]), Buffer.from(base64, "base64")]), `img:${n}:${hex(id)}`);
    if (this.#q.addImg.run(n, id, m.time, data).changes) { this.#images.count++; this.#images.bytes += data.length; }
  }

  image(threadId, msgId) {
    const t = this.#db && this.options.images && this.#threads.get(threadId);
    if (!t) return null;
    const id = this.#vault.tag(`msg:${threadId}:${msgId}`), r = this.#q.img.get(t.n, id);
    if (!r) return null;
    const b = this.#vault.openBytes(r.data, `img:${t.n}:${hex(id)}`);
    return imageResult(b.subarray(1), b[0] === 1);
  }

  #dropImage(n, id) {
    const r = this.#q.img.get(n, id);
    if (r) { this.#q.noImg.run(n, id); this.#images.count--; this.#images.bytes -= r.data.length; }
  }

  #thread(threadId, type) {
    let t = this.#threads.get(threadId);
    if (t) return t.n;
    const id = this.#vault.tag(`thread:${threadId}`);
    const n = Number(this.#q.thread.run(id, this.#vault.seal(JSON.stringify({ threadId, type }), `thread:${hex(id)}`)).lastInsertRowid);
    this.#threads.set(threadId, { n, type }); this.#names.set(n, threadId);
    return n;
  }

  #seal(n, id, row) {
    const { raw, senderName, isSelf, replyTo, recalled } = row;
    return this.#vault.seal(JSON.stringify({ r: raw, n: senderName, s: isSelf || undefined, q: replyTo ?? undefined, x: recalled || undefined }), `${n}:${hex(id)}`);
  }

  #row(threadId, id, t, data) {
    const { n, type } = this.#threads.get(threadId);
    const o = JSON.parse(this.#vault.open(data, `${n}:${hex(id)}`));
    return toRow({ raw: o.r, type, time: t, senderName: o.n, isSelf: !!o.s, replyTo: o.q ?? null, recalled: !!o.x });
  }

  // Trả số tin mới. Tin đã có (hay đã thu hồi) thì giữ nguyên. Tin tự xoá (ttl) không bao giờ xuống đĩa.
  put(threadId, type, rows) {
    const oldest = Date.now() - this.options.days * DAY;
    const keep = rows.filter((r) => !(Number(r.raw.ttl) > 0) && !r.recalled && r.time >= oldest);
    if (!this.#db || !keep.length) return 0;
    const fresh = [];
    this.#db.exec("BEGIN");
    try {
      const n = this.#thread(threadId, type);
      for (const r of keep) {
        const id = this.#vault.tag(`msg:${threadId}:${r.msgId}`);
        if (this.#q.add.run(n, id, r.time, this.#seal(n, id, r)).changes) fresh.push(r);
      }
      this.#db.exec("COMMIT");
    } catch (e) { this.#db.exec("ROLLBACK"); this.#reload(); throw e; }
    this.#count += fresh.length;
    if (this.options.images) { const pics = fresh.filter(isImage); if (pics.length) this.onImages?.(threadId, pics); }
    return fresh.length;
  }

  #reload() { for (const [id, { n }] of this.#threads) if (!this.#db.prepare("SELECT 1 FROM thread WHERE n=?").get(n)) { this.#threads.delete(id); this.#names.delete(n); } }

  // Bỏ nội dung nhưng giữ dấu, để lấy lại tin cũ cũng không dựng nó dậy.
  recall(threadId, msgId, type) {
    if (!this.#db) return;
    const n = this.#thread(threadId, type), id = this.#vault.tag(`msg:${threadId}:${msgId}`), old = this.#q.get.get(n, id);
    if (!old) this.#q.add.run(n, id, Date.now(), null);
    else if (old.data) {
      this.#dropImage(n, id);
      const m = this.#row(threadId, id, old.t, old.data);
      this.#q.set.run(this.#seal(n, id, { ...m, recalled: true, raw: { msgId: m.raw.msgId, cliMsgId: m.raw.cliMsgId, uidFrom: m.raw.uidFrom } }), n, id);
      this.#flush();
    }
  }

  // Bỏ cả nội dung lẫn thông tin tin, chỉ giữ dấu.
  hide(threadId, msgId, type) {
    if (!this.#db) return;
    const n = this.#thread(threadId, type), id = this.#vault.tag(`msg:${threadId}:${msgId}`), old = this.#q.get.get(n, id);
    if (!old) this.#q.add.run(n, id, Date.now(), null);
    else if (old.data) { this.#dropImage(n, id); this.#q.set.run(null, n, id); this.#count--; this.#flush(); }
  }

  // undefined = chưa từng thấy; null = đã thu hồi trước khi thấy nội dung.
  get(threadId, msgId) {
    const t = this.#db && this.#threads.get(threadId);
    if (!t) return undefined;
    const id = this.#vault.tag(`msg:${threadId}:${msgId}`), r = this.#q.get.get(t.n, id);
    return r && (r.data ? this.#row(threadId, id, r.t, r.data) : null);
  }

  drop(threadId) { // xoá hội thoại
    const t = this.#db && this.#threads.get(threadId);
    if (t) { this.#db.prepare("DELETE FROM img WHERE thread=?").run(t.n); this.#db.prepare("DELETE FROM m WHERE thread=?").run(t.n); this.#flush(); this.prune(); }
  }

  typeOf(threadId) { return this.#threads.get(threadId)?.type; }

  threads(limit, allowed) {
    return this.#db.prepare("SELECT thread, count(*) AS n, max(t) AS t FROM m WHERE data IS NOT NULL GROUP BY thread ORDER BY t DESC").all()
      .map((r) => ({ threadId: this.#names.get(r.thread), messages: r.n, lastTime: r.t }))
      .filter((r) => !allowed || allowed.includes(r.threadId)).slice(0, limit)
      .map((r) => ({ threadId: r.threadId, threadType: this.typeOf(r.threadId) === 1 ? "group" : "user", messages: r.messages, lastTime: r.lastTime }));
  }

  // Mới nhất trước. Đọc từng trang và nhường lượt giữa hai trang: giải mã cả kho một mạch sẽ làm cổng đứng.
  async *scan({ threads = null, from = 0, to = Number.MAX_SAFE_INTEGER }) {
    const db = this.#db, ns = threads?.map((id) => this.#threads.get(id)?.n).filter(Boolean);
    if (ns && !ns.length) return;
    const page = db.prepare(`SELECT rowid AS i, thread, id, t, data FROM m WHERE ${ns ? `thread IN (${ns.join(",")}) AND ` : ""}t >= ? AND (t, rowid) < (?, ?) AND data IS NOT NULL ORDER BY t DESC, rowid DESC LIMIT ${PAGE}`);
    for (let t = to, i = Number.MAX_SAFE_INTEGER; this.#db === db;) {
      const rows = page.all(from, t, i);
      for (const r of rows) {
        if (this.#db !== db) return; // vừa đăng xuất
        const threadId = this.#names.get(r.thread);
        yield { threadId, ...this.#row(threadId, r.id, r.t, r.data) };
      }
      if (rows.length < PAGE) return;
      ({ t, i } = rows.at(-1));
      await new Promise((ok) => { setImmediate(ok); });
    }
  }
}

const hex = (b) => Buffer.from(b).toString("hex");
