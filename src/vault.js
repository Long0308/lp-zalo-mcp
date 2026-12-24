// Khoá mã hoá dữ liệu nằm trên đĩa (phiên Zalo, tin đã lưu): AES-256-GCM, khoá ngẫu nhiên sinh trên máy này.
// Khoá đó do hệ điều hành giữ: DPAPI của Windows, Keychain của macOS. Máy không có thì nằm trong tệp quyền 600.
// Chống được: chép tệp đi máy khác, ổ đĩa hay bản sao lưu bị lộ, người dùng khác trên máy.
// Không chống được: chương trình chạy bằng chính tài khoản người dùng này, vì nó cũng hỏi hệ điều hành được.
import { spawnSync } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { HttpError } from "./errors.js";

// Bí mật đi qua stdin, không nằm trên dòng lệnh.
function run(cmd, args, input) {
  const r = spawnSync(cmd, args, { input, encoding: "utf8", windowsHide: true, timeout: 60_000 });
  if (r.status !== 0) throw new Error(`${path.basename(cmd)}: ${r.error?.code ?? `mã ${r.status}`}`);
  return r.stdout.trim();
}
const dpapi = (op, b64) => run(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
  ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());[Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${op}($b,$null,'CurrentUser')))`], b64);

const SERVICE = "lp-zalo-mcp";
const STORES = {
  win32: { by: "dpapi", wrap: (k) => dpapi("Protect", k), unwrap: (w) => dpapi("Unprotect", w) },
  darwin: { by: "keychain",
    wrap: (k, id) => { run("/usr/bin/security", ["-i"], `add-generic-password -U -s ${SERVICE} -a ${id} -w ${k}\n`); return ""; },
    unwrap: (_, id) => run("/usr/bin/security", ["find-generic-password", "-s", SERVICE, "-a", id, "-w"]),
    drop: (id) => run("/usr/bin/security", ["delete-generic-password", "-s", SERVICE, "-a", id]) },
};

export class Vault {
  #file; #store; #id; #enc = null; #mac = null;
  by = null; // nơi giữ khoá: dpapi | keychain | file

  constructor(dir, store = STORES[process.platform]) {
    this.#file = path.join(dir, "vault.json");
    this.#store = store;
    this.#id = createHash("sha256").update(path.resolve(dir)).digest("hex").slice(0, 16);
  }

  // Hỏi hệ điều hành một lần rồi giữ trong bộ nhớ.
  unlock() {
    if (this.#enc) return this;
    let key;
    if (fs.existsSync(this.#file)) {
      try {
        const v = JSON.parse(fs.readFileSync(this.#file, "utf8"));
        key = Buffer.from(v.by === "file" ? v.key : this.#store.unwrap(v.key, this.#id), "base64");
        if (key.length !== 32) throw new Error("khoá sai độ dài");
        this.by = v.by;
      } catch (e) {
        console.error("[lp-zalo-mcp] không mở được khoá mã hoá:", e.message);
        throw new HttpError(409, "vault_locked", "Không mở được khoá mã hoá của máy này. Khởi động lại máy rồi thử lại; vẫn vậy thì chạy lp-zalo-mcp logout --purge rồi ghép lại.");
      }
    } else key = this.#create();
    const sub = (info) => Buffer.from(hkdfSync("sha256", key, "", `lp-zalo-mcp ${info}`, 32));
    [this.#enc, this.#mac] = [sub("enc"), sub("mac")];
    return this;
  }

  #create() {
    const key = randomBytes(32), b64 = key.toString("base64");
    let v = { v: 1, by: "file", key: b64 };
    if (this.#store) try {
      const wrapped = this.#store.wrap(b64, this.#id);
      if (this.#store.unwrap(wrapped, this.#id) !== b64) throw new Error("đọc lại không khớp");
      v = { v: 1, by: this.#store.by, key: wrapped };
    } catch (e) { console.error(`[lp-zalo-mcp] ${this.#store.by} không dùng được (${e.message}), khoá mã hoá để trong tệp.`); }
    fs.writeFileSync(`${this.#file}.tmp`, JSON.stringify(v), { mode: 0o600 });
    fs.renameSync(`${this.#file}.tmp`, this.#file);
    this.by = v.by;
    return key;
  }

  // what gắn bản mã với đúng chỗ của nó: đem đặt sang chỗ khác là không mở được.
  seal(data, what) {
    this.unlock();
    const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", this.#enc, iv).setAAD(Buffer.from(what));
    const body = Buffer.concat([c.update(data), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]);
  }

  open(sealed, what) { return this.openBytes(sealed, what).toString("utf8"); }
  openBytes(sealed, what) {
    this.unlock();
    const b = Buffer.from(sealed.buffer, sealed.byteOffset, sealed.byteLength);
    const d = createDecipheriv("aes-256-gcm", this.#enc, b.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(what)).setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]);
  }

  // Tên thay thế để tra trong cơ sở dữ liệu mà không lộ mã hội thoại, mã tin.
  tag(s) { this.unlock(); return createHmac("sha256", this.#mac).update(s).digest().subarray(0, 16); }

  // Mất khoá là mọi bản mã còn sót (kể cả trong bản sao lưu ổ đĩa) không ai mở được nữa.
  drop() {
    this.#enc = this.#mac = this.by = null;
    try { if (JSON.parse(fs.readFileSync(this.#file, "utf8")).by !== "file") this.#store?.drop?.(this.#id); } catch { /* chưa có khoá, hoặc Keychain đã trống */ }
    fs.rmSync(this.#file, { force: true });
  }
}

export const SESSION_FILES = ["session.enc", "session.json"]; // session.json: bản trước 0.6.0, chưa mã hoá
export const hasSession = (dir) => SESSION_FILES.some((f) => fs.existsSync(path.join(dir, f)));

// Xoá sạch dữ liệu của tài khoản trên máy này. Giữ lại khoá truy cập, cấu hình và thư mục outbox do người dùng tự bỏ tệp vào.
const DATA = /^(session\.(enc|json)|vault\.json|history-[0-9a-f]+\.db(-wal|-shm)?|sent\.jsonl|schedules\.json|audit\.jsonl(\.1)?|gateway\.log)(\.tmp)?$/;
export function wipe(dir, vault = new Vault(dir)) {
  vault.drop();
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) if (DATA.test(f)) fs.rmSync(path.join(dir, f), { force: true });
}
