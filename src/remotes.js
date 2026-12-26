// MCP Zalo mà ứng dụng AI trên máy này nối tới, nhưng cổng nằm ở máy khác (vd qua SSH). Cổng này không giữ các tài khoản đó, chỉ kể ra và thử hộ.
// Dòng lệnh của chúng có thể chứa khoá: không trả ra trang, không ghi nhật ký.
import { spawn } from "node:child_process";

import { foreign } from "./agents.js";
import { HttpError } from "./errors.js";

const WAIT_MS = 30_000;

// Làm đúng việc ứng dụng AI làm lúc mở: chạy lệnh đã khai, chào, hỏi tài khoản.
export function probe({ command, args, env }, wait = WAIT_MS) {
  return new Promise((ok) => {
    const t0 = Date.now(), p = spawn(command, args, { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    const got = {};
    let rest = "";
    const end = (r) => { clearTimeout(t); p.removeAllListeners(); p.on("error", () => {}); p.stdin.end(); setTimeout(() => p.kill(), 1500).unref(); ok({ at: Date.now(), ms: Date.now() - t0, ...r }); };
    const t = setTimeout(() => end({ ok: false, message: `Không trả lời trong ${wait / 1000} giây.` }), wait);
    const say = (o) => p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...o })}\n`);
    p.stdin.on("error", () => {});
    p.on("error", () => end({ ok: false, message: "Không chạy được lệnh đã khai." })).on("exit", () => end({ ok: false, message: "Kết nối bị đóng ngay khi mở." }));
    p.stdout.setEncoding("utf8").on("data", (c) => {
      const lines = (rest + c).split("\n"); rest = lines.pop();
      for (const l of lines) {
        let m; try { m = JSON.parse(l); } catch { continue; }
        if (m.id === 1 && m.result) { got.version = m.result.serverInfo?.version; say({ method: "notifications/initialized" }); say({ id: 2, method: "tools/list" }); }
        else if (m.id === 2 && m.result) { got.tools = m.result.tools.map((x) => x.name); say({ id: 3, method: "tools/call", params: { name: "get_account", arguments: {} } }); }
        else if (m.id === 3) {
          let a = null; try { a = m.result.isError ? null : JSON.parse(m.result.content[0].text); } catch { /* trả lời lạ */ }
          if (!a) return end({ ok: false, version: got.version, message: "Cổng trả lời nhưng chưa đăng nhập Zalo, hoặc khoá hết hạn." });
          return end({ ok: true, version: got.version ?? null, account: String(a.displayName ?? "").slice(0, 80), sends: got.tools.some((n) => ["send_message", "zalo_send"].includes(n)) });
        } else if (m.error) return end({ ok: false, message: "Cổng từ chối kết nối." });
      }
      return undefined;
    });
    say({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "lp-zalo-mcp", version: "1" } } });
  });
}

export class Remotes {
  #last = new Map(); #busy = new Map();
  constructor({ find = foreign, test = probe } = {}) { Object.assign(this, { find, test }); }

  list() { return this.find().map(({ id, name, host, apps }) => ({ id, name, host, apps, last: this.#last.get(id) ?? null })); }

  async check(id) {
    const x = this.find().find((r) => r.id === id);
    if (!x) throw new HttpError(404, "remote_not_found", "Không còn kết nối này trong các ứng dụng AI.");
    if (!this.#busy.has(id)) this.#busy.set(id, this.test(x.run).catch(() => ({ ok: false, at: Date.now(), message: "Không chạy được lệnh đã khai." })).finally(() => this.#busy.delete(id)));
    const r = await this.#busy.get(id);
    this.#last.set(id, r);
    return r;
  }
}
