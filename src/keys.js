// Khoá truy cập: chỉ lưu SHA-256. Mỗi khoá có mức quyền và (tuỳ chọn) danh sách hội thoại được đụng tới.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const LEVELS = ["read", "send", "admin", "danger", "owner"]; // danger = không hoàn tác được; owner = ghép/gỡ tài khoản
const sha = (s) => createHash("sha256").update(s).digest();

export class Keys {
  #mtime = -1;
  #rows = [];

  constructor(dir) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.file = path.join(dir, "keys.json");
  }

  #load() {
    const m = fs.existsSync(this.file) ? fs.statSync(this.file).mtimeMs : 0;
    if (m !== this.#mtime) { // sửa bằng dòng lệnh có hiệu lực ngay, không cần khởi động lại
      this.#rows = m ? JSON.parse(fs.readFileSync(this.file, "utf8")) : [];
      this.#mtime = m;
    }
    return this.#rows;
  }

  #save(rows) {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(rows, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    this.#mtime = -1;
  }

  list() { return this.#load().map(({ hash, ...k }) => k); }

  add({ name, levels, threads = null, days = null }) {
    if (!levels.length || levels.some((l) => !LEVELS.includes(l))) throw new Error(`level phải là: ${LEVELS.join(", ")}`);
    const secret = `zmk_${randomBytes(32).toString("base64url")}`;
    const row = { id: randomUUID().slice(0, 8), name, levels, threads, createdAt: new Date().toISOString(),
      expiresAt: days ? new Date(Date.now() + days * 864e5).toISOString() : null };
    this.#save([...this.#load(), { ...row, hash: sha(secret).toString("hex") }]);
    return { ...row, secret };
  }

  #change(id, fn) {
    const rows = this.#load();
    const k = rows.find((x) => x.id === id);
    const next = k && !k.levels.includes("owner") ? fn(k) : null;
    if (!next) return null;
    this.#save(rows.map((x) => (x.id === id ? next : x)));
    const { hash, ...pub } = next;
    return pub;
  }

  // readThreads = những nơi chủ đã cho đọc, [] = chưa cho nơi nào. Không có trường này = đọc mọi nơi (khoá tạo bằng dòng lệnh).
  // Khoá của các ứng dụng AI trên máy luôn có danh sách. Khoá đã khai --threads thì chủ đã tự giới hạn rồi.
  limitRead(id) { return this.#change(id, (k) => (k.readThreads || k.threads ? k : { ...k, readThreads: k.writeThreads ?? [] })); }

  // Bỏ quyền đọc thì bỏ luôn quyền gửi: không có nơi nào gửi được mà không đọc được.
  setRead(id, threadId, on) {
    return this.#change(id, (k) => {
      if (!k.readThreads) return null;
      const without = (list) => list.filter((x) => x !== threadId);
      if (on) return { ...k, readThreads: [...without(k.readThreads), threadId] };
      const writeThreads = without(k.writeThreads ?? []);
      return { ...k, readThreads: without(k.readThreads), ...(k.writeThreads && { writeThreads, levels: k.levels.filter((l) => l !== "send" || writeThreads.length) }) };
    });
  }

  // Quyền đọc và gửi cũng là dữ liệu của tài khoản vừa xoá.
  clearThreads() {
    for (const k of this.list()) {
      if (k.writeThreads?.length) this.setWriteThreads(k.id, []);
      if (k.readThreads?.length) this.#change(k.id, (x) => ({ ...x, readThreads: [] }));
    }
  }

  // Chỉ gửi vào các hội thoại chủ đã chọn, và nơi được gửi thì đọc được. Danh sách trống = bỏ quyền gửi.
  setWriteThreads(id, threads) {
    return this.#change(id, (k) => {
      const levels = k.levels.filter((l) => l !== "send");
      return { ...k, levels: threads.length ? [...levels, "send"] : levels, writeThreads: threads, // [] = không ghi vào đâu; để null là bỏ giới hạn của khoá mức admin
        ...(k.readThreads && { readThreads: [...new Set([...k.readThreads, ...threads])] }) };
    });
  }

  get(id) {
    const k = this.#load().find((x) => x.id === id);
    return k && (!k.expiresAt || Date.parse(k.expiresAt) > Date.now()) ? k : null;
  }

  revoke(id) {
    const rows = this.#load();
    const left = rows.filter((k) => k.id !== id);
    if (left.length === rows.length) return false;
    this.#save(left);
    return true;
  }

  verify(secret) {
    if (typeof secret !== "string" || !secret.startsWith("zmk_")) return null;
    const h = sha(secret);
    const k = this.#load().find((x) => timingSafeEqual(Buffer.from(x.hash, "hex"), h));
    return k && (!k.expiresAt || Date.parse(k.expiresAt) > Date.now()) ? k : null;
  }
}
