#!/usr/bin/env node
import { nodeProblem } from "./node-version.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

import { Keys } from "./keys.js";
import { Agents } from "./agents.js";
import { configFile, history, loadConfig, logout, open, openManager, setup, status, sync, uninstall } from "./setup.js";

const HELP = `lp-zalo-mcp <lệnh>
  setup [--port n] [--mcp-name zalo] [--no-clients] [--no-browser]
                                             cài cho người dùng này: tự chạy cùng máy, nối mọi ứng dụng AI tìm thấy (chỉ đọc), mở trang quét QR
  open | login                               mở trang quản lý: quét QR, đăng xuất, quyền gửi, ứng dụng đã nối, lịch nhắc
  status                                     xem tình trạng
  sync [--days 30]                           lấy tin cũ từ điện thoại, phải bấm đồng ý trên điện thoại
  history [on|off] [--days 365]              tin lưu trên máy: xem, đổi số ngày giữ, tắt và xoá
  logout [--purge]                           đăng xuất khỏi Zalo và xoá phiên; --purge xoá sạch cả tin đã lưu, nhật ký, khoá mã hoá
  uninstall [--logout] [--purge]             dừng cổng, bỏ tự chạy, gỡ khỏi agent; thêm --logout hoặc --purge để đăng xuất luôn
  start [--port 4930] [--host 127.0.0.1]     chạy cổng REST + MCP; lần đầu in địa chỉ ghép QR (setup đã tự làm)
  mcp                                        MCP qua stdio, nối tới cổng đang chạy (LP_ZALO_URL, LP_ZALO_KEY hoặc LP_ZALO_KEY_FILE; bỏ trống thì dùng của setup)
  key add --name <tên> --level read[,send,admin,danger,owner] [--threads id,id] [--days n]
  key list | key revoke <id>
  --help | --version
Dữ liệu: LP_ZALO_HOME (mặc định ~/.lp-zalo-mcp)
LP_ZALO_TOOLS=all: lệnh mcp đưa mỗi hàm một công cụ riêng, thay vì gom nhóm
Vào qua tên máy (vd Tailscale): khai tên đó trong LP_ZALO_HOSTS, cách nhau dấu phẩy`;

const options = {
  help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" },
  port: { type: "string" }, "mcp-name": { type: "string" }, "no-clients": { type: "boolean" }, "no-browser": { type: "boolean" }, log: { type: "boolean" }, logout: { type: "boolean" }, purge: { type: "boolean" }, host: { type: "string", default: "127.0.0.1" }, name: { type: "string" },
  level: { type: "string" }, threads: { type: "string" }, days: { type: "string" }  };
let parsed;
try { parsed = parseArgs({ allowPositionals: true, options }); } catch (e) {
  console.error(`lp-zalo-mcp: ${e.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION" ? "không có tuỳ chọn này" : "tuỳ chọn sai cách viết"} (${process.argv.slice(2).find((x) => x.startsWith("-")) ?? ""}). Xem: lp-zalo-mcp --help`);
  process.exit(1);
}
const { values: opt, positionals: [cmd, sub, arg] } = parsed;
if (opt.version) { console.log(JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version); process.exit(0); }
if (opt.help) { console.log(HELP); process.exit(0); }
const home = process.env.LP_ZALO_HOME || path.join(os.homedir(), ".lp-zalo-mcp");

function needNode() {
  const bad = nodeProblem(process.versions.node);
  if (bad) throw new Error(bad);
}

async function start() {
  needNode();
  const port = Number(opt.port ?? loadConfig(home).port ?? 4930);
  if (opt.log) { // chạy ngầm: không có cửa sổ để xem lỗi
    const file = path.join(home, "gateway.log");
    if (fs.existsSync(file) && fs.statSync(file).size > 1e6) fs.rmSync(file);
    console.log = console.error = (...a) => fs.appendFileSync(file, `${new Date().toISOString()} ${a.join(" ")}\n`, { mode: 0o600 });
    process.on("uncaughtException", (e) => { console.error(e?.stack ?? e); process.exit(1); });
  }
  const [{ Core }, { createServer }, { Session }, { Vault }, { Archive }] = await Promise.all([import("./core.js"), import("./server.js"), import("./session.js"), import("./vault.js"), import("./archive.js")]);
  const keys = new Keys(home);
  const vault = new Vault(home);
  const archive = new Archive({ dir: home, vault, load: () => loadConfig(home).history,
    save: (h) => fs.writeFileSync(configFile(home), JSON.stringify({ ...loadConfig(home), history: h }), { mode: 0o600 }) });
  const core = new Core({ dataDir: home, vault, archive });
  const session = new Session(core);
  const ownerFile = path.join(home, "owner.key");
  if (!keys.list().some((k) => k.levels.includes("owner"))) {
    fs.writeFileSync(ownerFile, keys.add({ name: "chủ máy", levels: ["owner", "read"] }).secret, { mode: 0o600 });
  }
  const server = createServer({ core, keys, session, hosts: (process.env.LP_ZALO_HOSTS || "").split(",").filter(Boolean), stop: () => process.exit(0),
    agents: new Agents({ home, name: loadConfig(home).name }) });
  server.on("error", (e) => { console.error(`lp-zalo-mcp: ${e.message}`); process.exit(1); }).listen(port, opt.host, async () => {
    const base = `http://${opt.host}:${port}`;
    console.log(`Cổng:  ${base}   REST /v1 · MCP /mcp`);
    // Chỉ in mã dùng một lần, và chỉ khi có người ngồi trước màn hình. Khoá chủ không in ra đâu cả.
    const owner = keys.list().find((k) => k.levels.includes("owner"));
    if (process.stdout.isTTY && !opt.log && owner) console.log(`Ghép:  ${base}/pair#${server.pageCode(owner.id, 600_000)}   (mở một lần, trong 10 phút)`);
    else console.log(`Ghép:  ${base}/pair   (khoá chủ ở ${ownerFile})`);
    core.startSchedules(keys);
    await session.restore();
  });
}

async function mcp() {
  needNode();
  const url = (process.env.LP_ZALO_URL || `http://127.0.0.1:${loadConfig(home).port ?? 4930}`).replace(/\/$/, "");
  const keyFile = process.env.LP_ZALO_KEY_FILE || path.join(home, "read.key");
  const key = process.env.LP_ZALO_KEY || (fs.existsSync(keyFile) && fs.readFileSync(keyFile, "utf8").trim());
  if (!key) throw new Error("Thiếu LP_ZALO_KEY (hoặc LP_ZALO_KEY_FILE). Cài cho máy này bằng: lp-zalo-mcp setup");
  const rest = async (method, p, body, as = key) => {
    const r = await fetch(url + p, { method, headers: { authorization: `Bearer ${as}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw Object.assign(new Error(j.error?.message ?? `HTTP ${r.status}`), { code: j.error?.code });
    return j;
  };
  const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
  const { createMcpServer } = await import("./mcp.js");
  // Lúc mới bật máy, agent có thể mở trước cổng: đợi một lát rồi mới báo.
  let first;
  for (let i = 0; !first; i++) {
    try { first = await rest("GET", "/v1/functions"); } catch (e) {
      if (e.code || i >= 10) throw e.code ? e : new Error(`Cổng ${url} chưa chạy. Chạy: lp-zalo-mcp setup`);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  let { items, owner } = first;
  const { keyId } = first;
  // "..", "." hay chữ trống sẽ biến đường này thành đường khác, tức là gọi hàm khác với hàm vừa hỏi người dùng.
  const segment = (k, v) => {
    if (!["string", "number"].includes(typeof v) || /^\.{0,2}$/.test(String(v))) throw Object.assign(new Error(`${k} thiếu hoặc sai định dạng.`), { code: "invalid_argument" });
    return encodeURIComponent(v);
  };
  const call = async (name, args) => {
    const f = items.find((x) => x.name === name);
    if (!f) throw Object.assign(new Error(`Khoá này không dùng được công cụ ${name}.`), { code: "unknown_tool" });
    const left = { ...args };
    const p = f.path.replace(/\{(\w+)\}/g, (_, k) => { const v = left[k]; delete left[k]; return segment(k, v); });
    if (!["GET", "DELETE"].includes(f.method)) return rest(f.method, p, left);
    const q = new URLSearchParams(Object.entries(left).map(([k, v]) => [k, String(v)])).toString();
    return rest(f.method, q ? `${p}?${q}` : p);
  };
  const pairing = owner ? async () => { const s = await rest("GET", "/v1/session"); return s.state === "connected" ? s : rest("POST", "/v1/session/pairing", {}); } : null;
  // Bản cài trên máy này: agent xin, người dùng bấm trong ứng dụng, lúc đó mới dùng khoá chủ. Nối bằng khoá khai tay hoặc từ máy khác thì không có.
  const ownerFile = path.join(home, "owner.key");
  const byOwner = (method, p, body) => rest(method, p, body, fs.readFileSync(ownerFile, "utf8").trim());
  const local = !process.env.LP_ZALO_URL && !process.env.LP_ZALO_KEY && !process.env.LP_ZALO_KEY_FILE && !owner && keyId && fs.existsSync(ownerFile);
  const host = {
    get: (p) => rest("GET", p),
    where: async (id) => {
      const g = await rest("GET", `/v1/groups/${segment("groupId", id)}`).catch(() => null);
      return g?.name ? { name: g.name, members: g.totalMember } : { name: (await rest("GET", `/v1/users/${segment("userId", id)}`)).displayName };
    },
    ...(local && { keyId, overview: () => byOwner("GET", "/v1/overview"), signOut: (purge) => byOwner("DELETE", `/v1/session${purge ? "?purge=true" : ""}`), sync: (days) => byOwner("POST", "/v1/session/sync", { days }),
    setThreads: (id, threads) => byOwner("PUT", `/v1/keys/${id}/send-threads`, { threads }),
    openPage: () => openManager(home),
    askPage: async (text, signal) => {
      let id;
      try {
        ({ id } = await byOwner("POST", "/v1/asks", { text }));
        await openManager(home);
        for (;;) {
          if (signal?.aborted) return "cancel"; // ứng dụng đã bỏ lượt gọi này
          const { action } = await byOwner("GET", `/v1/asks/${id}`);
          if (action) return action;
          await new Promise((r) => { setTimeout(r, 500); });
        }
      } catch { return "failed"; } finally { if (id) await byOwner("DELETE", `/v1/asks/${id}`).catch(() => {}); }
    } }),
  };
  const refresh = async () => {
    const now = await rest("GET", "/v1/functions").catch(() => null);
    if (!now || now.items.map((f) => f.name).join() === items.map((f) => f.name).join()) return;
    items = now.items;
    await server.sendToolListChanged().catch(() => {});
  };
  const server = createMcpServer({ allTools: process.env.LP_ZALO_TOOLS === "all", list: () => items, call, pairing, host, changed: refresh });
  await server.connect(new StdioServerTransport());
  // Chủ vừa cấp hoặc bỏ quyền gửi trên trang quản lý: báo agent nạp lại danh sách, khỏi mở lại ứng dụng.
  setInterval(refresh, 10_000).unref();
}

function key() {
  const keys = new Keys(home);
  if (sub === "list") return console.table(keys.list().map((k) => ({ ...k, levels: k.levels.join(","), threads: k.threads?.length ?? "tất cả" })));
  if (sub === "revoke" && arg) return console.log(keys.revoke(arg) ? "Đã thu hồi." : "Không có khoá này.");
  if (sub === "add" && opt.name && opt.level) {
    if (opt.days !== undefined && !/^[1-9]\d{0,3}$/.test(opt.days)) throw new Error("--days phải là số ngày nguyên dương, ví dụ --days 30");
    const k = keys.add({ name: opt.name, levels: opt.level.split(","), threads: opt.threads?.split(",") ?? null, days: opt.days ? Number(opt.days) : null });
    console.error(`Khoá "${k.name}" (${k.id}) — chỉ hiện một lần:`);
    return console.log(k.secret);
  }
  return console.log(HELP);
}

try {
  await ({ start, mcp, key, status: () => status({ home }), open: () => open({ home }), login: () => open({ home }), pair: () => open({ home }), logout: () => logout({ home, purge: opt.purge }),
    sync: () => sync({ home, days: opt.days }), history: () => history({ home, to: sub, days: opt.days }),
    setup: () => needNode() ?? setup({ home, port: opt.port, name: opt["mcp-name"], clients: !opt["no-clients"], browser: !opt["no-browser"] }),
    uninstall: () => uninstall({ home, signOut: opt.logout, purge: opt.purge }) }[cmd] ?? (() => console.log(HELP)))();
} catch (e) {
  console.error(`lp-zalo-mcp: ${e.message}`);
  process.exitCode = 1;
}
