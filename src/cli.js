#!/usr/bin/env node
import { nodeProblem } from "./node-version.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { Keys } from "./keys.js";
import { accountDir, accountIds, loadConfig } from "./places.js";
import { account, history, logout, open, openManager, setup, status, sync, uninstall } from "./setup.js";

const HELP = `lp-zalo-mcp <lệnh>
  setup [--port n] [--mcp-name zalo] [--no-clients] [--no-browser]
                                             cài cho người dùng này: tự chạy cùng máy, nối mọi ứng dụng AI tìm thấy (chỉ đọc), mở trang quét QR
  open | login                               mở trang quản lý: quét QR, đăng xuất, quyền đọc và gửi, ứng dụng đã nối, lịch nhắc
  account [list | add <tên> | remove <mã>]   nhiều tài khoản Zalo trên cùng máy; remove đăng xuất và xoá dữ liệu của tài khoản đó
  status                                     xem tình trạng
  sync [--days 30]                           lấy tin cũ từ điện thoại, phải bấm đồng ý trên điện thoại
  history [on|off] [--days 365]              tin lưu trên máy: xem, đổi số ngày giữ, tắt và xoá
  logout [--purge]                           đăng xuất khỏi Zalo và xoá phiên; --purge xoá sạch cả tin đã lưu, nhật ký, khoá mã hoá
  update [--check | on | off]                lên bản mới nhất từ GitHub ngay; --check chỉ hỏi; on/off bật tắt tự cập nhật (mặc định bật)
  uninstall [--logout] [--purge]             dừng cổng, bỏ tự chạy, gỡ khỏi agent; thêm --logout hoặc --purge để đăng xuất luôn
  start [--port 4930] [--host 127.0.0.1]     chạy cổng REST + MCP; lần đầu in địa chỉ ghép QR (setup đã tự làm)
  mcp                                        MCP qua stdio, nối tới cổng đang chạy (LP_ZALO_URL, LP_ZALO_KEY hoặc LP_ZALO_KEY_FILE; bỏ trống thì dùng của setup)
  key add --name <tên> --level read[,send,admin,danger,owner] [--threads id,id] [--days n]
  key list | key revoke <id>
  --account <mã>                             dùng với mcp, key, logout: làm việc với tài khoản thêm thay cho tài khoản chính
  --help | --version
Dữ liệu: LP_ZALO_HOME (mặc định ~/.lp-zalo-mcp)
LP_ZALO_TOOLS=all: lệnh mcp đưa mỗi hàm một công cụ riêng, thay vì gom nhóm
Vào qua tên máy (vd Tailscale): khai tên đó trong LP_ZALO_HOSTS, cách nhau dấu phẩy`;

const options = {
  help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" },
  port: { type: "string" }, "mcp-name": { type: "string" }, "no-clients": { type: "boolean" }, "no-browser": { type: "boolean" }, log: { type: "boolean" }, check: { type: "boolean" }, page: { type: "boolean" }, "after-update": { type: "boolean" }, logout: { type: "boolean" }, purge: { type: "boolean" }, host: { type: "string", default: "127.0.0.1" }, name: { type: "string" },
  account: { type: "string", default: "" }, level: { type: "string" }, threads: { type: "string" }, days: { type: "string" }  };
let parsed;
try { parsed = parseArgs({ allowPositionals: true, options }); } catch (e) {
  console.error(`lp-zalo-mcp: ${e.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION" ? "không có tuỳ chọn này" : "tuỳ chọn sai cách viết"} (${process.argv.slice(2).find((x) => x.startsWith("-")) ?? ""}). Xem: lp-zalo-mcp --help`);
  process.exit(1);
}
const { values: opt, positionals: [cmd, sub, arg] } = parsed;
if (opt.version) { console.log(JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version); process.exit(0); }
if (opt.help) { console.log(HELP); process.exit(0); }
if (opt.account && !["mcp", "key", "logout"].includes(cmd)) { // làm lơ thì lệnh sẽ đụng nhầm tài khoản chính
  console.error(`lp-zalo-mcp: lệnh "${cmd ?? ""}" không nhận --account. Chọn tài khoản trên trang quản lý: lp-zalo-mcp open`);
  process.exit(1);
}
const home = process.env.LP_ZALO_HOME || path.join(os.homedir(), ".lp-zalo-mcp");

function needNode() {
  const bad = nodeProblem(process.versions.node);
  if (bad) throw new Error(bad);
}

function logToFile() { // chạy ngầm: không có cửa sổ để xem lỗi
  const file = path.join(home, "gateway.log");
  if (fs.existsSync(file) && fs.statSync(file).size > 1e6) fs.rmSync(file);
  console.log = console.error = (...a) => fs.appendFileSync(file, `${new Date().toISOString()} ${a.join(" ")}\n`, { mode: 0o600 });
}

async function start() {
  needNode();
  const port = Number(opt.port ?? loadConfig(home).port ?? 4930);
  if (opt.log) {
    logToFile();
    process.on("uncaughtException", (e) => { console.error(e?.stack ?? e); process.exit(1); });
  }
  (await import("./sync-fix.js")).fixSync(); // trước khi nạp zca-js
  const [{ Accounts }, { createServer }, { Remotes }, { Updater }, { VERSION }] = await Promise.all([import("./accounts.js"), import("./server.js"), import("./remotes.js"), import("./update.js"), import("./common.js")]);
  const accounts = new Accounts({ home }), { keys } = accounts.get("");
  const ownerFile = path.join(home, "owner.key");
  if (!keys.list().some((k) => k.levels.includes("owner"))) {
    fs.writeFileSync(ownerFile, keys.add({ name: "chủ máy", levels: ["owner", "read"] }).secret, { mode: 0o600 });
  }
  // Đang ghép QR, đang lấy tin từ điện thoại hay đang có việc dở thì chưa cập nhật.
  const updater = new Updater({ home, version: VERSION, quiet: () => accounts.all().every(({ session: s }) => ["connected", "unpaired", "expired", "displaced"].includes(s.state) && s.sync?.state !== "running") && !server.busy });
  const server = createServer({ accounts, updater, remotes: new Remotes(), hosts: (process.env.LP_ZALO_HOSTS || "").split(",").filter(Boolean), stop: () => process.exit(0) });
  server.on("error", (e) => { console.error(`lp-zalo-mcp: ${e.message}`); process.exit(1); }).listen(port, opt.host, async () => {
    const base = `http://${opt.host}:${port}`;
    console.log(`Cổng:  ${base}   REST /v1 · MCP /mcp`);
    // Chỉ in mã dùng một lần, và chỉ khi có người ngồi trước màn hình. Khoá chủ không in ra đâu cả.
    const owner = keys.list().find((k) => k.levels.includes("owner"));
    if (process.stdout.isTTY && !opt.log && owner) console.log(`Ghép:  ${base}/pair#${server.pageCode(owner.id, 600_000)}   (mở một lần, trong 10 phút)`);
    else console.log(`Ghép:  ${base}/pair   (khoá chủ ở ${ownerFile})`);
    updater.run();
    await accounts.start();
  });
}

async function mcp() {
  needNode();
  const url = (process.env.LP_ZALO_URL || `http://127.0.0.1:${loadConfig(home).port ?? 4930}`).replace(/\/$/, "");
  if (opt.account && !process.env.LP_ZALO_URL && !accountIds(home).includes(opt.account)) throw new Error(`Không có tài khoản "${opt.account}" trên máy này. Xem: lp-zalo-mcp account list`);
  const keyFile = process.env.LP_ZALO_KEY_FILE || path.join(accountDir(home, opt.account), "read.key");
  const key = process.env.LP_ZALO_KEY || (fs.existsSync(keyFile) && fs.readFileSync(keyFile, "utf8").trim());
  if (!key) throw new Error("Thiếu LP_ZALO_KEY (hoặc LP_ZALO_KEY_FILE). Cài cho máy này bằng: lp-zalo-mcp setup");
  let init = null;
  const me = randomUUID(); // để trang quản lý phân biệt các ứng dụng đang nối
  const rest = async (method, p, body, as = key) => {
    const r = await fetch(url + p, { method, headers: { authorization: `Bearer ${as}`, "x-lp-client": `${me};${encodeURIComponent(String(init?.clientInfo?.title ?? init?.clientInfo?.name ?? "").slice(0, 60))}`, ...(opt.account && { "x-lp-account": opt.account }), ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw Object.assign(new Error(j.error?.message ?? `HTTP ${r.status}`), { code: j.error?.code });
    return j;
  };
  const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
  const { createMcpServer } = await import("./mcp.js");
  const { relay, startNew, versionOnDisk } = await import("./handoff.js");
  const { VERSION } = await import("./common.js");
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
  let label = first.account?.label ?? null; // có từ hai tài khoản trở lên thì câu hỏi phải nêu tên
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
    get account() { return label; },
    get: (p) => rest("GET", p),
    // Chỉ để ghi tên vào câu hỏi cho người dùng: lúc đó agent chưa được đọc nơi này, nên hỏi bằng khoá chủ.
    where: async (id) => {
      const get = local ? (p) => byOwner("GET", p) : (p) => rest("GET", p);
      const g = await get(`/v1/groups/${segment("groupId", id)}`).catch(() => null);
      if (g?.name) return { name: g.name, members: g.totalMember };
      if ((await get("/v1/account").catch(() => null))?.documentsThreadId === String(id)) return { name: "My Documents", own: true };
      return { name: (await get(`/v1/users/${segment("userId", id)}`)).displayName };
    },
    ...(local && { keyId, overview: () => byOwner("GET", "/v1/overview"), signOut: (purge) => byOwner("DELETE", `/v1/session${purge ? "?purge=true" : ""}`), sync: (days) => byOwner("POST", "/v1/session/sync", { days }),
    setThreads: (id, threads) => byOwner("PUT", `/v1/keys/${id}/send-threads`, { threads }),
    allowRead: (id, threadId) => byOwner("PUT", `/v1/keys/${id}/read-threads/${segment("threadId", threadId)}`),
    openPage: () => openManager(home, opt.account),
    askPage: async (text, signal) => {
      let id, watching;
      try {
        ({ id, watching } = await byOwner("POST", "/v1/asks", { text }));
        if (!watching) await openManager(home, opt.account);
        for (;;) {
          if (signal?.aborted) return "cancel"; // ứng dụng đã bỏ lượt gọi này
          const { action } = await byOwner("GET", `/v1/asks/${id}`);
          if (action) return action;
          await new Promise((r) => { setTimeout(r, 500); });
        }
      } catch { return "failed"; } finally { if (id) await byOwner("DELETE", `/v1/asks/${id}`).catch(() => {}); }
    } }),
  };
  let moving = false, gaveUp = null;
  // Cổng và tệp trên đĩa đều đã là bản khác: chuyển sang bản đó. Đang có việc dở thì để lượt sau.
  const upgrade = async (version) => {
    if (!version || version === VERSION || version === gaveUp || moving || server.busy || !init || versionOnDisk() !== version) return;
    moving = true;
    try {
      const child = await startNew(fileURLToPath(import.meta.url), init, 30_000, process.argv.slice(2));
      await new Promise((r) => { setImmediate(r); }); // câu trả lời vừa xong đã ra hết
      if (server.busy || transport._readBuffer?._buffer?.length) { child.kill(); return; }
      clearInterval(timer);
      await server.close();
      relay(child);
    } catch (e) { gaveUp = version; console.error(`lp-zalo-mcp: ${e.message}, vẫn chạy bản ${VERSION}.`); } finally { moving = false; }
  };
  const refresh = async () => {
    const now = await rest("GET", "/v1/functions").catch(() => null);
    upgrade(now?.version);
    if (now) label = now.account?.label ?? null;
    if (!now || now.items.map((f) => f.name).join() === items.map((f) => f.name).join()) return;
    items = now.items;
    await server.sendToolListChanged().catch(() => {});
  };
  const server = createMcpServer({ allTools: process.env.LP_ZALO_TOOLS === "all", list: () => items, call, pairing, host, changed: refresh });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  const receive = transport.onmessage;
  transport.onmessage = (m, x) => { if (m.method === "initialize") init = m.params; receive(m, x); };
  // Chủ vừa cấp hoặc bỏ quyền trên trang quản lý: báo agent nạp lại danh sách, khỏi mở lại ứng dụng.
  const timer = setInterval(refresh, 10_000).unref();
}

function key() {
  if (opt.account && !accountIds(home).includes(opt.account)) throw new Error(`Không có tài khoản "${opt.account}". Xem: lp-zalo-mcp account list`);
  if (opt.account && opt.level?.split(",").includes("owner")) throw new Error("Mức owner chỉ có ở tài khoản chính.");
  const keys = new Keys(accountDir(home, opt.account));
  if (sub === "list") return console.table(keys.list().map((k) => ({ ...k, levels: k.levels.join(","), threads: k.threads?.length ?? "tất cả", readThreads: k.readThreads?.length ?? "tất cả", writeThreads: k.writeThreads?.length ?? "" })));
  if (sub === "revoke" && arg) return console.log(keys.revoke(arg) ? "Đã thu hồi." : "Không có khoá này.");
  if (sub === "add" && opt.name && opt.level) {
    if (opt.days !== undefined && !/^[1-9]\d{0,3}$/.test(opt.days)) throw new Error("--days phải là số ngày nguyên dương, ví dụ --days 30");
    const k = keys.add({ name: opt.name, levels: opt.level.split(","), threads: opt.threads?.split(",") ?? null, days: opt.days ? Number(opt.days) : null });
    console.error(`Khoá "${k.name}" (${k.id}) — chỉ hiện một lần:`);
    return console.log(k.secret);
  }
  return console.log(HELP);
}

async function update() {
  needNode();
  if (opt.log) logToFile();
  const up = await import("./update.js"), { versionOnDisk } = await import("./handoff.js");
  if (sub !== undefined) {
    if (!["on", "off"].includes(sub)) throw new Error("Dùng: lp-zalo-mcp update [--check | on | off]");
    if (!fs.existsSync(home)) throw new Error("Chưa cài cho máy này. Chạy: lp-zalo-mcp setup");
    up.setAuto(home, sub === "on");
    return console.log(sub === "on" ? "Đã bật tự cập nhật." : "Đã tắt tự cập nhật. Tự lên bản mới bằng: lp-zalo-mcp update");
  }
  if (opt.check) {
    const now = versionOnDisk(), v = (await up.latest())?.version;
    return console.log(up.newer(v, now) ? `Đang dùng ${now}, có bản ${v}. Lên bản mới: lp-zalo-mcp update` : `Đang dùng ${now}, là bản mới nhất.`);
  }
  if (!fs.existsSync(home)) throw new Error("Chưa cài cho máy này. Chạy: lp-zalo-mcp setup");
  const { from, to } = await up.update({ home, page: opt.page });
  return console.log(to ? `Đã lên bản ${to} (trước đó ${from}). Phiên Zalo, quyền và lịch nhắc giữ nguyên.` : `Đang dùng ${from}, là bản mới nhất.`);
}

try {
  await ({ start, mcp, key, update, status: () => status({ home }), open: () => open({ home }), login: () => open({ home }), pair: () => open({ home }), logout: () => logout({ home, purge: opt.purge, account: opt.account }), account: () => account({ home, sub, arg }),
    sync: () => sync({ home, days: opt.days }), history: () => history({ home, to: sub, days: opt.days }),
    setup: () => needNode() ?? setup({ home, port: opt.port, name: opt["mcp-name"], clients: !opt["no-clients"], browser: !opt["no-browser"], afterUpdate: opt["after-update"] }),
    uninstall: () => uninstall({ home, signOut: opt.logout, purge: opt.purge }) }[cmd] ?? (() => console.log(HELP)))();
} catch (e) {
  console.error(`lp-zalo-mcp: ${e.message}`);
  process.exitCode = 1;
}
