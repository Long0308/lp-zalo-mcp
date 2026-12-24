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

  // Agent đọc mọi nơi nhưng chỉ gửi vào các hội thoại chủ đã chọn. Danh sách trống = bỏ quyền gửi.
  // Quyền gửi cũng là dữ liệu của tài khoản vừa xoá.
  clearThreads() { for (const k of this.list()) if (k.writeThreads?.length) this.setWriteThreads(k.id, []); }

  setWriteThreads(id, threads) {
    const rows = this.#load();
    const k = rows.find((x) => x.id === id);
    if (!k || k.levels.includes("owner")) return null;
    const levels = k.levels.filter((l) => l !== "send");
    const next = { ...k, levels: threads.length ? [...levels, "send"] : levels, writeThreads: threads }; // [] = không ghi vào đâu; để null là bỏ giới hạn của khoá mức admin
    this.#save(rows.map((x) => (x.id === id ? next : x)));
    const { hash, ...pub } = next;
    return pub;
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
