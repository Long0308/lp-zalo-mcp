// Sổ khoá thu hồi của tin DO CHÍNH TÀI KHOẢN NÀY gửi. Zalo đòi đủ msgId + cliMsgId, mà cliMsgId chỉ thấy một lần
// lúc tin dội về ⇒ phải ghi xuống đĩa, nếu không khởi động lại là mất khả năng thu hồi. KHÔNG ghi nội dung tin.
import fs from "node:fs";

const KEEP_MS = 30 * 864e5;

export class Sent {
  #file; #rows = new Map();

  constructor(file) {
    this.#file = file;
    if (!fs.existsSync(file)) return;
    for (const l of fs.readFileSync(file, "utf8").split("\n")) {
      let r; try { r = JSON.parse(l); } catch { continue; } // dòng ghi dở
      if (r.recalled) this.#rows.delete(r.recalled); else if (r.time > Date.now() - KEEP_MS) this.#rows.set(r.msgId, r);
    }
    fs.writeFileSync(`${file}.tmp`, [...this.#rows.values()].map((r) => `${JSON.stringify(r)}\n`).join(""), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }

  #append(o) { fs.appendFileSync(this.#file, `${JSON.stringify(o)}\n`, { mode: 0o600 }); }

  add(r) {
    if (!r.cliMsgId || this.#rows.has(r.msgId)) return;
    this.#rows.set(r.msgId, r);
    this.#append(r);
  }

  remove(msgId) { if (this.#rows.delete(msgId)) this.#append({ recalled: msgId }); }
  get(threadId, msgId) { const r = this.#rows.get(msgId); return r?.threadId === threadId ? r : null; }
  range(threadId, from, to) { return [...this.#rows.values()].filter((r) => r.threadId === threadId && r.time >= from && r.time <= to).sort((a, b) => a.time - b.time); }
  clear() { this.#rows.clear(); fs.rmSync(this.#file, { force: true }); }
}
