// Lịch gửi tin: "tới giờ thì gửi câu này vào hội thoại kia". Chạy trong cổng nên máy phải bật.
// Mỗi lần gửi đều đi qua Core.call bằng CHÍNH khoá đã tạo lịch: thu hồi khoá hoặc bỏ quyền gửi là lịch ngừng gửi.
import { randomUUID } from "node:crypto";
import fs from "node:fs";

import { HttpError } from "./errors.js";

const DAY = 864e5, VN = 7 * 36e5; // giờ Việt Nam, không có giờ mùa hè
const LATE_MS = 15 * 60_000; // trễ quá mức này (máy tắt, mất mạng) thì bỏ lượt, không gửi lời nhắc đã cũ
const KEEP_DONE_MS = 7 * DAY;
const MAX = 50;
const TRY_LATER = new Set([429, 503]); // chắc chắn CHƯA gửi ⇒ thử lại được; lỗi khác thì không, kẻo thành hai tin

export const vnTime = (ms) => (ms == null ? null : `${new Date(ms + VN).toISOString().slice(0, 19)}+07:00`);

// days: 1 = thứ Hai … 7 = Chủ nhật
export function nextRun({ at, time, days }, after) {
  if (at != null) return at > after ? at : null;
  const [h, m] = time.split(":").map(Number);
  const midnight = Math.floor((after + VN) / DAY) * DAY - VN;
  for (let i = 0; i <= 7; i++) {
    const t = midnight + i * DAY + (h * 60 + m) * 60_000;
    if (t > after && days.includes(new Date(t + VN).getUTCDay() || 7)) return t;
  }
  return null;
}

export class Schedules {
  #file; #rows; #busy = false; #timer = null;

  constructor(file) {
    this.#file = file;
    this.#rows = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  }

  #save() {
    fs.writeFileSync(`${this.#file}.tmp`, JSON.stringify(this.#rows, null, 2), { mode: 0o600 });
    fs.renameSync(`${this.#file}.tmp`, this.#file);
  }

  list(threads = null) {
    return this.#rows.filter((r) => !threads || threads.includes(r.threadId)).map(({ nextAt, at, keyId, last, ...r }) => ({
      ...r, at: vnTime(at), nextAt: vnTime(nextAt), last: last ? { ...last, time: vnTime(last.time) } : null }));
  }

  add(row, now = Date.now()) {
    const nextAt = nextRun(row, now);
    if (nextAt == null) throw new HttpError(400, "time_passed", "Thời điểm này đã qua.");
    this.#rows = this.#rows.filter((r) => r.nextAt != null || (r.last?.time ?? 0) > now - KEEP_DONE_MS);
    if (this.#rows.filter((r) => r.nextAt != null).length >= MAX) throw new HttpError(409, "too_many_schedules", `Tối đa ${MAX} lịch. Xoá bớt lịch không dùng.`);
    const r = { id: randomUUID().slice(0, 8), ...row, nextAt, last: null };
    this.#rows.push(r);
    this.#save();
    return this.list().find((x) => x.id === r.id);
  }

  remove(id, threadId = null) {
    const left = this.#rows.filter((r) => r.id !== id || (threadId && r.threadId !== threadId));
    if (left.length === this.#rows.length) throw new HttpError(404, "schedule_not_found", `Không có lịch ${id}.`);
    this.#rows = left;
    this.#save();
    return { done: true };
  }

  clear() { this.#rows = []; fs.rmSync(this.#file, { force: true }); }

  // send(row) gửi thật, ném HttpError khi hỏng.
  async tick(send, now = Date.now()) {
    if (this.#busy) return;
    this.#busy = true;
    try {
      for (const r of this.#rows.filter((x) => x.nextAt != null && x.nextAt <= now)) {
        if (!this.#rows.includes(r)) continue; // vừa bị xoá trong lúc lượt trước đang gửi
        // Máy tắt nhiều ngày thì xét lượt GẦN NHẤT: hôm nay chỉ trễ vài phút thì vẫn gửi.
        const recent = nextRun(r, Math.max(r.nextAt, now - LATE_MS) - 1);
        const missed = recent == null || recent > now;
        const due = missed ? r.nextAt : recent;
        // Ghi lượt kế xuống đĩa TRƯỚC khi gửi: sập giữa chừng thì mất một lời nhắc, không gửi hai lần.
        r.nextAt = nextRun(r, now);
        r.last = { time: due, result: missed ? "missed" : "sending" };
        this.#save();
        if (missed) continue;
        try { await send(r); r.last.result = "sent"; } catch (e) {
          if (TRY_LATER.has(e.status)) r.nextAt = due;
          r.last.result = e.code ?? "error";
        }
        this.#save();
      }
    } finally { this.#busy = false; }
  }

  start(send) {
    const run = () => this.tick(send).catch((e) => console.error("[lp-zalo-mcp] lịch nhắc:", e.message));
    this.#timer = setInterval(run, 15_000).unref();
  }

  stop() { clearInterval(this.#timer); }
}
