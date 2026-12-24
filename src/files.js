// Chuẩn bị tệp gửi đi: base64 trong yêu cầu, hoặc tệp nằm TRONG thư mục gửi của cổng.
// Không nhận đường dẫn tuỳ ý — agent bị dụ sẽ gửi được .env hay khoá ra ngoài.
import fs from "node:fs";
import path from "node:path";

import { HttpError } from "./errors.js";

const MAX_BYTES = 25 * 1024 * 1024;

export function imageSize(b) {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length > 10 && b.toString("latin1", 0, 3) === "GIF") return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      i += m === 0xff ? 1 : m === 0x01 || (m >= 0xd0 && m <= 0xd9) ? 2 : 2 + b.readUInt16BE(i + 2);
    }
  }
  if (b.length > 30 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
    const kind = b.toString("latin1", 12, 16);
    if (kind === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (kind === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (kind === "VP8L") { const n = b.readUInt32LE(21); return { width: 1 + (n & 0x3fff), height: 1 + ((n >>> 14) & 0x3fff) }; }
  }
  return {};
}

export class Files {
  constructor(outbox) { this.outbox = path.resolve(outbox); }

  #read(name) {
    const p = path.join(this.outbox, name);
    let real;
    try { real = fs.realpathSync(p); } catch { throw new HttpError(404, "file_not_found", `Không có ${name} trong thư mục gửi.`); }
    if (path.dirname(real) !== fs.realpathSync(this.outbox) || !fs.statSync(real).isFile()) throw new HttpError(403, "file_outside_outbox", "Tệp nằm ngoài thư mục gửi.");
    if (fs.statSync(real).size > MAX_BYTES) throw new HttpError(413, "file_too_large", "Tệp quá 25 MB.");
    return fs.readFileSync(real);
  }

  toAttachments(files) {
    return files.map((f) => {
      const data = f.base64 ? Buffer.from(f.base64, "base64") : this.#read(f.filename);
      if (!data.length) throw new HttpError(400, "file_empty", `${f.filename} rỗng.`);
      return { data, filename: f.filename, metadata: { totalSize: data.length, ...imageSize(data) } };
    });
  }
}
