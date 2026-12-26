// Ai đang dùng cổng: ứng dụng nào, tài khoản nào, gọi lần gần nhất lúc nào. Chỉ nằm trong bộ nhớ, không ghi gọi hàm gì hay đọc gì.
const ALIVE_MS = 25_000, KEEP_MS = 864e5, MAX = 100; // tiến trình MCP trên máy hỏi cổng 10 giây một lần

export class Clients {
  #rows = new Map();

  // header: "<mã tiến trình>;<tên ứng dụng>", do lệnh "lp-zalo-mcp mcp" gửi. Tên là lời tự khai, chỉ để hiển thị.
  seen({ header, key, account, via, call }, now = Date.now()) {
    const [, pid, raw] = /^([\w-]{8,40});([\w%.~!*'()-]{0,240})$/.exec(header ?? "") ?? [];
    let name = null;
    try { name = decodeURIComponent(raw ?? "").replace(/\p{C}/gu, "").trim().slice(0, 60) || null; } catch { /* tên hỏng thì bỏ */ }
    const id = `${account}|${key.id}|${pid ?? via}`, old = this.#rows.get(id);
    this.#rows.delete(id);
    this.#rows.set(id, { id, app: name ?? old?.app ?? null, keyName: key.name, account, via, live: !!pid, seen: now, used: call ? now : old?.used ?? null });
    for (const [k, r] of this.#rows) if (now - r.seen > KEEP_MS || this.#rows.size > MAX) this.#rows.delete(k); // cũ nhất nằm đầu
  }

  list(now = Date.now()) {
    return [...this.#rows.values()].map(({ live, seen, id, ...r }) => ({ ...r, active: now - seen < ALIVE_MS, own: live })).filter((r) => r.active || r.used)
      .sort((a, b) => b.active - a.active || (b.used ?? 0) - (a.used ?? 0));
  }
}
