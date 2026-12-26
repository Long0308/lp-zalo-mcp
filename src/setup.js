// Cài cho MỘT người dùng trên MỘT máy: khoá đọc, tự chạy cùng máy, nối vào agent, chép skill, mở trang ghép.
// Mỗi người chạy lệnh này trên máy mình và ghép tài khoản của mình; không có gì dùng chung giữa các máy.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { Agents, CLI } from "./agents.js";
import { versionOnDisk } from "./handoff.js"; // đừng lấy từ common.js: nó nạp zca-js trước bản vá sync-fix.js
import { Keys } from "./keys.js";
import { accountDir, accountIds, agentKey, configFile, loadConfig } from "./places.js"; // cũng không nạp zca-js
import { hasSession, SESSION_FILES, wipe } from "./vault.js";

const ID = "lp-zalo-mcp";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export { configFile, loadConfig };

const free = (port) => new Promise((ok) => {
  const s = net.createServer().once("error", () => ok(false)).once("listening", () => s.close(() => ok(true)));
  s.listen(port, "127.0.0.1");
});

// ── Tự chạy cùng máy ─────────────────────────────────────────────────────
// Thoát mã 0 = được yêu cầu dừng, không bật lại. Mã khác = sập, bật lại.
const xml = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
export function autostart({ platform = process.platform, node = process.execPath, cli = CLI, home, user = os.homedir(), appData = process.env.APPDATA }) {
  if (platform === "win32") {
    const q = (s) => `""${s}""`;
    return { file: path.win32.join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "Startup", `${ID}.vbs`), encoding: "utf16le",
      text: ["\ufeff' lp-zalo-mcp: chay ngam, sap thi bat lai. Go bang: lp-zalo-mcp uninstall", 'Set sh = CreateObject("WScript.Shell")',
        `sh.Environment("PROCESS")("LP_ZALO_HOME") = "${home}"`, "Do", `  If sh.Run("${q(node)} ${q(cli)} start --log", 0, True) = 0 Then Exit Do`, "  WScript.Sleep 30000", "Loop", ""].join("\r\n") };
  }
  if (platform === "darwin") {
    return { file: path.posix.join(user, "Library", "LaunchAgents", `${ID}.plist`), encoding: "utf8",
      text: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${ID}</string>
<key>ProgramArguments</key><array>${[node, cli, "start", "--log"].map((s) => `<string>${xml(s)}</string>`).join("")}</array>
<key>EnvironmentVariables</key><dict><key>LP_ZALO_HOME</key><string>${xml(home)}</string></dict>
<key>RunAtLoad</key><true/><key>ThrottleInterval</key><integer>30</integer>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
</dict></plist>
` };
  }
  const q = (s) => `"${s.replace(/(["\\])/g, "\\$1").replace(/%/g, "%%")}"`;
  return { file: path.posix.join(user, ".config", "systemd", "user", `${ID}.service`), encoding: "utf8",
    text: `[Unit]\nDescription=lp-zalo-mcp\nStartLimitIntervalSec=0\n\n[Service]\nEnvironment=${q(`LP_ZALO_HOME=${home}`)}\nExecStart=${q(node)} ${q(cli)} start --log\nRestart=on-failure\nRestartSec=30\n\n[Install]\nWantedBy=default.target\n` };
}

const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, timeout: 60_000 });

// Trả false khi máy không có chỗ đăng ký tự chạy: cổng vẫn chạy, nhưng không tự bật lại sau khi khởi động máy.
function launch(file, home) {
  if (process.platform === "win32") spawn("wscript.exe", ["//B", "//Nologo", file], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  else if (process.platform === "darwin") {
    run("launchctl", ["bootout", `gui/${process.getuid()}/${ID}`]);
    run("launchctl", ["bootstrap", `gui/${process.getuid()}`, file]);
  } else {
    run("systemctl", ["--user", "daemon-reload"]);
    run("systemctl", ["--user", "enable", ID]);
    if (run("systemctl", ["--user", "restart", ID]).status !== 0) { // Docker, WSL cũ, phiên SSH không có systemd của người dùng
      fs.rmSync(file, { force: true });
      spawn(process.execPath, [CLI, "start", "--log"], { detached: true, stdio: "ignore", env: { ...process.env, LP_ZALO_HOME: home } }).unref();
      return false;
    }
  }
  return true;
}

// ── Nói chuyện với cổng đang chạy ────────────────────────────────────────
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim() : null);
async function ask(home, port, method, p, ms = 5000, body, account = "") {
  try {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { authorization: `Bearer ${read(path.join(home, "owner.key"))}`, ...(account && { "x-lp-account": account }) }, signal: AbortSignal.timeout(ms), body: body && JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return r.ok ? j : { error: r.status, why: j.error?.message };
  } catch { return null; } // không nghe
}
const session = (home, port) => ask(home, port, "GET", "/v1/session");

async function stopGateway(home, port) {
  const r = await ask(home, port, "DELETE", "/v1/gateway");
  if (!r || r.error) return false;
  for (let i = 0; i < 60 && !(await free(port)); i++) await sleep(250);
  return true;
}

// Trả false khi máy không có trình duyệt để mở.
function openBrowser(url) {
  if (process.env.BROWSER === "none") return false;
  const [c, a] = { win32: ["rundll32.exe", ["url.dll,FileProtocolHandler", url]], darwin: ["open", [url]] }[process.platform] ?? ["xdg-open", [url]];
  return new Promise((ok) => {
    const p = spawn(c, a, { detached: true, stdio: "ignore" }).on("error", () => ok(false)).on("spawn", () => ok(true));
    p.unref();
  });
}

// ── Lệnh ─────────────────────────────────────────────────────────────────
export async function setup({ home, port: wanted, name: wantedName, clients = true, browser = true, afterUpdate = false }) {
  if (/[\\/]_npx[\\/]/.test(CLI)) throw new Error("Đang chạy từ bộ nhớ tạm của npx. Cài hẳn bằng npm install -g rồi chạy lại.");
  if (/["\r\n]/.test(home + CLI)) throw new Error("Đường dẫn cài đặt có ký tự không dùng được.");
  const name = wantedName ?? loadConfig(home).name ?? "zalo";
  if (!/^[\w-]{1,40}$/.test(name)) throw new Error("--mcp-name chỉ gồm chữ không dấu, số, gạch nối.");
  const keys = new Keys(home);
  const old = loadConfig(home);
  let port = Number(wanted ?? old.port ?? 4930);
  if (old.port) await stopGateway(home, old.port); // chạy lại setup = nâng cấp
  if (!wanted && !old.port) while (!(await free(port)) && port < 4960) port++;
  if (!(await free(port))) throw new Error(`Cổng ${port} đang có chương trình khác dùng. Chọn cổng khác: --port <số>.`);
  fs.writeFileSync(configFile(home), JSON.stringify({ ...old, port, name, version: versionOnDisk() }), { mode: 0o600 });

  agentKey(home, keys);
  for (const id of accountIds(home)) agentKey(accountDir(home, id));

  const auto = autostart({ home });
  fs.mkdirSync(path.dirname(auto.file), { recursive: true });
  fs.writeFileSync(auto.file, auto.text, auto.encoding);
  const atLogin = launch(auto.file, home);
  let s = null;
  for (let i = 0; i < 60 && (!s || s.error); i++) { await sleep(500); s = await session(home, port); }
  if (!s || s.error) throw new Error(`Cổng không chạy lên được. Xem ${path.join(home, "gateway.log")}`);
  // Có phiên cũ thì đợi nó nối lại, đừng bắt quét QR oan.
  if (hasSession(home)) for (let i = 0; i < 30 && s.state === "unpaired"; i++) { await sleep(500); s = await session(home, port); }

  console.log(atLogin ? `Cổng chạy ở http://127.0.0.1:${port}, tự bật cùng máy.`
    : `Cổng chạy ở http://127.0.0.1:${port}. Máy này không có systemd cho người dùng nên cổng không tự bật: khởi động lại máy thì chạy lại lp-zalo-mcp setup.`);
  if (clients) {
    const agents = new Agents({ home, name });
    if (old.port && !old.version) agents.outdated();
    // Tự cập nhật thì chỉ chép skill mới cho ứng dụng đang nối, không nối lại cái chủ đã gỡ.
    if (afterUpdate) { const any = new Agents({ home, account: null }); for (const { id, state } of any.list()) if (state === "connected") await any.connect(id); }
    else for (const { id, label, byHand, state } of agents.list()) if (byHand && state === "none") {
      console.log(`${label}: có trên máy này, chưa nối. Ai nhắn được cho ${label} thì hỏi được tin Zalo của bạn; vẫn muốn nối thì bấm Nối ở trang quản lý`);
    } else console.log(`${label}: ${(await agents.connect(id)).message}`);
  }
  console.log("Lần đầu đọc mỗi nhóm hay chat riêng, agent phải hỏi bạn. Xem và bỏ quyền: lp-zalo-mcp open");
  if (s.history?.on) console.log(`Tin nhắn được lưu trên máy này, mã hoá AES-256, giữ ${s.history.days} ngày. Tắt và xoá: lp-zalo-mcp history off`);
  if (s.state === "connected") return console.log(`Tài khoản: ${s.account?.displayName}. Trang quản lý: lp-zalo-mcp open`);
  if (!browser) return console.log("Còn bước ghép tài khoản: lp-zalo-mcp login");
  return tellManager(home, `Đã mở trang quản lý http://127.0.0.1:${port}/pair. Bấm "Lấy mã QR" rồi quét bằng Zalo trên điện thoại.`);
}

const STATE = { connected: "đã nối", none: "chưa nối", name_taken: "tên này đã có máy chủ khác", unreadable: "không đọc được cấu hình" };

const say = (a) => `${a.stale ? "đã khai nhưng CHƯA nạp: ứng dụng chạy từ trước lúc nối hoặc nâng bản, phải thoát hẳn rồi mở lại" : STATE[a.state]}${a.names.length ? ` (${a.names.join(", ")})` : ""}`;

export async function status({ home }) {
  const { port = 4930 } = loadConfig(home);
  const s = await session(home, port);
  console.log(JSON.stringify({ version: versionOnDisk(), autoUpdate: loadConfig(home).autoUpdate !== false, running: !!s && !s.error, url: `http://127.0.0.1:${port}`, state: s?.state ?? null, account: s?.account?.displayName ?? null, message: s?.message ?? null, history: s?.history ?? null, sync: s?.sync ?? null, accounts: (await ask(home, port, "GET", "/v1/overview", 15_000))?.accounts?.map(({ id, label, state, name }) => ({ id, label, state, name })) ?? null, autostart: fs.existsSync(autostart({ home }).file),
    apps: Object.fromEntries((await new Agents({ home, name: loadConfig(home).name }).check()).map((a) => [a.label, say(a)])) }, null, 2));
}

// Địa chỉ mở trình duyệt nằm trong dòng lệnh, chương trình khác xem được ⇒ chỉ mang mã dùng một lần, không mang khoá chủ.
async function managerUrl(home, account) {
  const { port = 4930 } = loadConfig(home);
  const { code } = await ask(home, port, "POST", "/v1/page-codes") ?? {};
  if (!code) throw new Error("Cổng chưa chạy hoặc là bản cũ. Chạy: lp-zalo-mcp setup");
  return `http://127.0.0.1:${port}/pair#${code}${account ? `~${account}` : ""}`;
}
export const openManager = async (home, account = "") => openBrowser(await managerUrl(home, account));

async function tellManager(home, opened, account = "") {
  if (await openManager(home, account)) return console.log(opened);
  return console.log(`Không mở được trình duyệt. Mở địa chỉ này trên chính máy này trong 60 giây (quá hạn thì chạy lp-zalo-mcp open):\n${await managerUrl(home, account)}`);
}

export async function open({ home }) {
  const { port = 4930 } = loadConfig(home);
  const s = await session(home, port);
  if (!s || s.error) throw new Error("Cổng chưa chạy. Chạy: lp-zalo-mcp setup");
  await tellManager(home, "Đã mở trang quản lý trong trình duyệt: ghép, đăng xuất, tin đã lưu, quyền đọc và gửi, ứng dụng đã nối, lịch nhắc.");
}

export async function logout({ home, purge = false, account = "", quiet = false }) {
  const { port = 4930 } = loadConfig(home), dir = accountDir(home, account);
  if (account && !accountIds(home).includes(account)) throw new Error(`Không có tài khoản "${account}". Xem: lp-zalo-mcp account list`);
  const r = await ask(home, port, "DELETE", `/v1/session${purge ? "?purge=true" : ""}`, 30_000, undefined, account);
  if (r?.error && !(account && r.error === 404)) throw new Error(`Cổng từ chối lệnh đăng xuất (HTTP ${r.error}).`); // 404: thư mục còn sót của tài khoản đã bỏ, xoá tại chỗ
  const others = [...(account ? ["tài khoản chính"] : []), ...accountIds(home).filter((x) => x !== account)];
  if (purge && !quiet && others.length) console.log(`Chỉ xoá ${account ? `"${account}"` : "tài khoản chính"}. Còn nguyên: ${others.join(", ")}. Xem: lp-zalo-mcp account list`);
  if (r && !r.error) {
    if (r.note) console.log(r.note);
    return console.log(purge && others.length && !quiet ? "Đã đăng xuất và xoá sạch dữ liệu của tài khoản đó trên máy này." : purge ? "Đã xoá sạch dữ liệu Zalo trên máy này: phiên, tin đã lưu, lịch nhắc, quyền đọc và gửi, nhật ký, khoá mã hoá." : r.note ? "Tin đã lưu vẫn còn, mã hoá." : "Đã đăng xuất khỏi Zalo và xoá phiên trên máy này. Tin đã lưu vẫn còn, mã hoá; xoá luôn: lp-zalo-mcp logout --purge. Ghép lại: lp-zalo-mcp login");
  }
  const had = hasSession(dir);
  for (const f of SESSION_FILES) fs.rmSync(path.join(dir, f), { force: true });
  if (purge) {
    wipe(dir);
    new Keys(dir).clearThreads();
  }
  if (!had) return console.log(purge ? "Không có tài khoản nào đang ghép. Đã xoá sạch dữ liệu còn lại trên máy này." : "Không có tài khoản nào đang ghép.");
  return console.log(`Cổng không chạy nên chỉ xoá được ${purge ? "dữ liệu" : "phiên"} trên máy này. Mở Zalo trên điện thoại, phần thiết bị đăng nhập, đăng xuất phiên web.`);
}

const number = (days, max = 3650) => {
  if (days === undefined) return undefined;
  if (!/^[1-9]\d{0,3}$/.test(days) || Number(days) > max) throw new Error(`--days phải là số ngày, từ 1 đến ${max}.`);
  return Number(days);
};
async function owner(home, ...a) {
  const { port = 4930 } = loadConfig(home), r = await ask(home, port, ...a);
  if (!r) throw new Error("Cổng chưa chạy. Chạy: lp-zalo-mcp setup");
  if (r.error) throw new Error(r.why ?? `Cổng trả lỗi HTTP ${r.error}.`);
  return r;
}

const ACCOUNT_STATE = { connected: "đang đăng nhập", unpaired: "chưa đăng nhập", expired: "phiên hết hạn", displaced: "bị phiên khác ngắt", disconnected: "mất kết nối" };
export async function account({ home, sub, arg }) {
  if (sub === "add" && arg) {
    const a = await owner(home, "POST", "/v1/accounts", 15_000, { label: arg });
    console.log(`Đã thêm "${a.label}" (${a.id}). Quét QR bằng tài khoản Zalo đó ở trang vừa mở, rồi nối vào ứng dụng AI ở cùng trang.`);
    return tellManager(home, "Đã mở trang quản lý.", a.id);
  }
  if (sub === "remove" && arg) {
    const r = await owner(home, "DELETE", `/v1/accounts/${encodeURIComponent(arg)}`, 120_000);
    return console.log(["Đã đăng xuất và xoá tài khoản này khỏi máy.", r.note].filter(Boolean).join(" "));
  }
  if (sub !== undefined && sub !== "list") throw new Error("Dùng: lp-zalo-mcp account [list | add <tên> | remove <mã>]");
  const { accounts } = await owner(home, "GET", "/v1/overview", 15_000);
  return console.table(accounts.map((a) => ({ "mã": a.id || "(chính)", "tên": a.label, "Zalo": a.name ?? "", "tình trạng": ACCOUNT_STATE[a.state] ?? a.state })));
}

export async function sync({ home, days }) {
  let s = await owner(home, "POST", "/v1/session/sync", 5000, { days: number(days) ?? 30 }), shown = "";
  console.log("Mở Zalo trên điện thoại và bấm đồng ý đồng bộ.");
  while (s.state === "running") {
    const now = s.step === "saving" ? "Đang lưu…" : s.step === "receiving" ? `Đang nhận: ${s.doneConversations}/${s.conversations} hội thoại, ${s.messages} tin` : "";
    if (now && now !== shown) console.log(shown = now);
    await sleep(1000);
    s = (await owner(home, "GET", "/v1/session")).sync ?? { state: "failed", message: "Tài khoản vừa đăng xuất." };
  }
  if (s.state !== "done") throw new Error(s.message);
  console.log(s.message);
}

const KEPT = { dpapi: "Windows (DPAPI)", keychain: "Keychain của macOS", file: "tệp vault.json, chỉ người dùng này đọc được" };
export async function history({ home, to, days }) {
  if (to !== undefined && !["on", "off"].includes(to)) throw new Error("Dùng: lp-zalo-mcp history [on|off] [--days n]");
  const n = number(days), h = to || n ? await owner(home, "PUT", "/v1/history", 30_000, { ...(to && { on: to === "on" }), ...(n && { days: n }) }) : await owner(home, "GET", "/v1/history");
  if (!h.on) return console.log(to ? "Đã tắt lưu và xoá mọi tin đã lưu trên máy này." : "Đang tắt lưu tin. Bật: lp-zalo-mcp history on");
  if (h.error) return console.log(h.error);
  return console.log(`Đang lưu${h.messages === null ? "" : ` ${h.messages} tin`}, giữ ${h.days} ngày, mã hoá AES-256. Khoá mã hoá do ${KEPT[h.protectedBy] ?? "máy này"} giữ.`);
}

export async function uninstall({ home, signOut = false, purge = false }) {
  if (signOut || purge) for (const account of [...accountIds(home), ""]) await logout({ home, purge, account, quiet: true });
  const { port = 4930 } = loadConfig(home);
  const { file } = autostart({ home });
  if (process.platform === "linux") run("systemctl", ["--user", "disable", ID]);
  const stopped = await stopGateway(home, port);
  if (process.platform === "darwin") run("launchctl", ["bootout", `gui/${process.getuid()}/${ID}`]);
  fs.rmSync(file, { force: true });
  console.log(stopped ? "Đã dừng cổng và bỏ tự chạy." : "Đã bỏ tự chạy. Cổng không trả lời nên có thể đã dừng từ trước.");
  if (purge) for (const id of accountIds(home)) { wipe(accountDir(home, id)); fs.rmSync(accountDir(home, id), { recursive: true, force: true }); }
  const agents = new Agents({ home, account: null }); // gỡ mọi mục trỏ vào gói này, bất kể tên; mục của máy chủ khác giữ nguyên
  for (const { id, label, state } of agents.list()) if (state === "connected") console.log(`${label}: ${(await agents.disconnect(id)).message}`);
  console.log(hasSession(home)
    ? `Phiên Zalo và tin đã lưu vẫn còn ở ${home}, mã hoá; cài lại thì không phải quét QR. Muốn bỏ luôn: lp-zalo-mcp logout --purge`
    : `Đã đăng xuất. Khoá truy cập${purge ? "" : ", tin đã lưu và sổ kiểm"} còn ở ${home}, xoá thư mục đó nếu không dùng nữa.`);
}
