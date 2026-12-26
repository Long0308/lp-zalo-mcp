// Chỗ để dữ liệu của từng tài khoản. Tài khoản chính nằm ngay ở thư mục gốc như trước 0.11.0, mã là "";
// tài khoản thêm nằm ở accounts/<mã>, có phiên, tin, khoá, lịch riêng. Tệp này không được nạp zca-js (xem sync-fix.js).
import fs from "node:fs";
import path from "node:path";

import { Keys } from "./keys.js";

export const MAX_ACCOUNTS = 5;
const ID = /^[a-z0-9][a-z0-9-]{0,29}$/, READ_DAYS = 365;

const root = (home) => path.join(home, "accounts");
export function accountDir(home, id = "") {
  if (!id) return home;
  if (!ID.test(id)) throw new Error("Mã tài khoản chỉ gồm chữ thường không dấu, số, gạch nối."); // mã đi vào đường dẫn tệp
  return path.join(root(home), id);
}
export const accountIds = (home) => (fs.existsSync(root(home)) ? fs.readdirSync(root(home), { withFileTypes: true }).filter((d) => d.isDirectory() && ID.test(d.name)).map((d) => d.name).sort() : []);

export const configFile = (dir) => path.join(dir, "config.json");
export function loadConfig(dir) {
  try { return JSON.parse(fs.readFileSync(configFile(dir), "utf8")); } catch { return {}; }
}
export const saveConfig = (dir, change) => fs.writeFileSync(configFile(dir), JSON.stringify({ ...loadConfig(dir), ...change }), { mode: 0o600 });

// Tên MCP trong ứng dụng AI. Tài khoản chính giữ tên chủ đã đặt lúc cài.
export const mcpName = (home, id = "") => (id ? `zalo-${id}` : loadConfig(home).name ?? "zalo");

export const cleanLabel = (s) => (typeof s === "string" ? s.normalize("NFC").replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 40) : "");
export function newId(label, taken) {
  const base = label.toLowerCase().replace(/đ/g, "d").normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24).replace(/-+$/, "").replace(/^(con|prn|aux|nul|com\d|lpt\d)$/, "tk-$1") || "tai-khoan"; // tên Windows giữ riêng
  for (let i = 1; ; i++) { const id = i === 1 ? base : `${base}-${i}`; if (!taken.includes(id)) return id; }
}

export const AGENT_KEY = "agent trên máy này";
// Khoá đọc cho các ứng dụng AI trên máy này: chưa có hoặc hết hạn thì tạo lại. Khoá này luôn có danh sách nơi được đọc.
export function agentKey(dir, keys = new Keys(dir)) {
  const f = path.join(dir, "read.key"), now = () => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim() : null);
  if (!keys.verify(now())) fs.writeFileSync(f, keys.add({ name: AGENT_KEY, levels: ["read"], days: READ_DAYS }).secret, { mode: 0o600 });
  keys.limitRead(keys.verify(now()).id); // cả khoá của bản trước 0.8.0, vốn đọc được mọi nơi
}
