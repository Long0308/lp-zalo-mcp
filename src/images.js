// Lấy ảnh của một tin để agent nhìn được. Địa chỉ ảnh nằm trong tin do người khác gửi, nên chỉ tải từ kho ảnh của Zalo, kể cả khi kho chuyển hướng.
import { HttpError } from "./errors.js";
import { imageSize } from "./files.js";

const HOSTS = /\.(zdn\.vn|zadn\.vn|dlfl\.vn)$/;
const MAX_BYTES = 700_000; // Claude Desktop bỏ kết quả công cụ quá 1 MB, mà base64 nặng thêm một phần ba
const TIMEOUT_MS = 12_000;
const MAX_HOPS = 3; // Zalo chuyển ảnh giữa các kho, vd photo-stal-24.zdn.vn sang zadn.vn

const typeOf = (b) => (b.length < 12 ? null : b.readUInt32BE(0) === 0x89504e47 ? "image/png" : b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg"
  : b.toString("latin1", 0, 4) === "GIF8" ? "image/gif" : b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP" ? "image/webp" : null);

export function safeUrl(s) {
  try { const u = new URL(s); return u.protocol === "https:" && !u.port && !u.username && HOSTS.test(u.hostname) ? u.href : null; } catch { return null; }
}

async function download(url, get) {
  const signal = AbortSignal.timeout(TIMEOUT_MS); // tính chung cho cả chặng
  let r;
  for (let hop = 0; ; hop++) {
    r = await get(url, { redirect: "manual", signal });
    const to = r.status >= 300 && r.status < 400 && r.headers.get("location");
    if (!to) break;
    await r.body?.cancel();
    url = safeUrl(new URL(to, url)); // đích lạ thì dừng, không gọi tới
    if (!url || hop >= MAX_HOPS) throw new Error("chuyển hướng ra ngoài kho ảnh của Zalo");
  }
  if (!r.ok) { await r.body?.cancel(); throw new Error(`HTTP ${r.status}`); }
  const parts = []; let n = 0;
  for await (const x of r.body) { // không tin content-length: đếm thật, quá cỡ thì ngắt
    n += x.length;
    if (n > MAX_BYTES) return null;
    parts.push(x);
  }
  return Buffer.concat(parts);
}

export function isImage(row) {
  const c = row.raw.content, kind = String(row.msgType ?? "");
  return !!c && typeof c === "object" && (/photo|doodle|gif/.test(kind) || (kind.includes("file") && /\.(jpe?g|png|gif|webp)$/i.test(c.title || c.fileName || "")));
}

export const imageResult = (b, small) => ({ mimeType: typeOf(b), bytes: b.length, ...imageSize(b), ...(small && { note: "Đây là bản thu nhỏ, chữ nhỏ có thể không đọc được." }), base64: b.toString("base64") });

export async function loadImage(row, get = fetch) {
  const c = row.raw.content;
  if (!isImage(row)) throw new HttpError(404, "not_an_image", "Tin này không phải ảnh.");
  const full = [c.href, c.normalUrl, c.hdUrl, c.oriUrl], small = [c.thumb, c.thumbUrl];
  const urls = [...new Set([...full, ...small].filter((x) => typeof x === "string" && x))];
  const safe = urls.filter(safeUrl);
  if (!safe.length) throw new HttpError(404, "image_unavailable", urls.length ? "Ảnh không nằm ở kho ảnh của Zalo nên cổng không mở." : "Tin này không kèm địa chỉ ảnh. Xem trên điện thoại.");
  let big = false;
  for (const url of safe) {
    const b = await download(safeUrl(url), get).catch(() => undefined);
    if (b === null) { big = true; continue; }
    if (b && typeOf(b)) return imageResult(b, big || !full.includes(url));
  }
  throw big ? new HttpError(413, "image_too_large", "Ảnh quá lớn để đưa vào cuộc chat. Xem trên điện thoại.") : new HttpError(502, "image_unavailable", "Không tải được ảnh. Zalo có thể đã xoá ảnh này khỏi máy chủ, thử xem trên điện thoại.");
}
