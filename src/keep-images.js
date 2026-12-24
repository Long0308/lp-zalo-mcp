// Giữ ảnh trên máy (người dùng tự bật): Zalo xoá ảnh cũ khỏi máy chủ, nên tải về ngay khi thấy tin. Mỗi lúc một ảnh, ở nền.
import { loadImage } from "./images.js";

const DAY = 864e5, BACK_DAYS = 30, MAX_WAITING = 20_000; // cũ hơn nữa thì Zalo thường đã xoá

export class ImageKeeper {
  #archive; #fetch; #gapMs; #waiting = new Map(); #busy = false; #turn = 0;

  constructor({ archive, fetch, gapMs = 200 }) {
    this.#archive = archive; this.#fetch = fetch; this.#gapMs = gapMs;
    archive.onImages = (threadId, rows) => this.#add(threadId, rows);
  }

  get waiting() { return this.#waiting.size + (this.#busy ? 1 : 0); }
  clear() { this.#turn++; this.#waiting.clear(); }

  // Vừa nối, hoặc vừa bật: tải những ảnh gần đây còn thiếu.
  async fill() {
    if (!this.#archive.ready || !this.#archive.options.images) return;
    const turn = this.#turn;
    for await (const m of this.#archive.scan({ from: Date.now() - BACK_DAYS * DAY })) {
      if (turn !== this.#turn) return;
      if (this.#archive.wantsImage(m.threadId, m)) this.#add(m.threadId, [m]);
    }
  }

  #add(threadId, rows) {
    for (const r of rows) if (this.#waiting.size < MAX_WAITING && r.time > Date.now() - BACK_DAYS * DAY) this.#waiting.set(`${threadId}:${r.msgId}`, [threadId, r]);
    this.#run();
  }

  async #run() {
    if (this.#busy) return;
    this.#busy = true;
    try {
      while (this.#waiting.size) {
        const turn = this.#turn, [k, [threadId, row]] = this.#waiting.entries().next().value;
        this.#waiting.delete(k);
        if (!this.#archive.wantsImage(threadId, row)) continue;
        const rest = () => new Promise((ok) => { setTimeout(ok, this.#gapMs).unref(); }), load = () => loadImage(row, this.#fetch).catch(() => null);
        let got = await load();
        if (got?.note) { await rest(); const again = await load(); if (again && !again.note) got = again; } // chỉ được bản thu nhỏ: thử lấy bản đầy đủ một lần nữa
        // Không tải được: Zalo đã xoá, hoặc mất mạng. Lần nối sau thử lại.
        if (got && turn === this.#turn) this.#archive.putImage(threadId, row.msgId, got);
        await rest();
      }
    } catch (e) { console.error("[lp-zalo-mcp] giữ ảnh:", e.message); } finally { this.#busy = false; }
  }
}
