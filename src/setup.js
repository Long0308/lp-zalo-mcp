// Cài cho MỘT người dùng trên MỘT máy: khoá đọc, tự chạy cùng máy, nối vào agent, chép skill, mở trang ghép.
// Mỗi người chạy lệnh này trên máy mình và ghép tài khoản của mình; không có gì dùng chung giữa các máy.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { Agents, CLI } from "./agents.js";
import { Keys } from "./keys.js";

const ID = "lp-zalo-mcp";
const READ_DAYS = 365;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const configFile = (home) => path.join(home, "config.json");
export function loadConfig(home) {
  try { return JSON.parse(fs.readFileSync(configFile(home), "utf8")); } catch { return {}; }
}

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
async function ask(home, port, method, p, ms = 5000) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { authorization: `Bearer ${read(path.join(home, "owner.key"))}` }, signal: AbortSignal.timeout(ms) });
    return r.ok ? await r.json() : { error: r.status };
  } catch { return null; } // không nghe
}
const session = (home, port) => ask(home, port, "GET", "/v1/session");

async function stopGateway(home, port) {
  const r = await ask(home, port, "DELETE", "/v1/gateway");
  if (!r || r.error) return false;
  for (let i = 0; i < 20 && !(await free(port)); i++) await sleep(250);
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
export async function setup({ home, port: wanted, name: wantedName, clients = true, browser = true }) {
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
  fs.writeFileSync(configFile(home), JSON.stringify({ ...old, port, name }), { mode: 0o600 });

  const readFile = path.join(home, "read.key");
  if (!keys.verify(read(readFile))) fs.writeFileSync(readFile, keys.add({ name: "agent trên máy này", levels: ["read"], days: READ_DAYS }).secret, { mode: 0o600 });

  const auto = autostart({ home });
  fs.mkdirSync(path.dirname(auto.file), { recursive: true });
  fs.writeFileSync(auto.file, auto.text, auto.encoding);
  const atLogin = launch(auto.file, home);
  let s = null;
  for (let i = 0; i < 60 && (!s || s.error); i++) { await sleep(500); s = await session(home, port); }
  if (!s || s.error) throw new Error(`Cổng không chạy lên được. Xem ${path.join(home, "gateway.log")}`);
  // Có phiên cũ thì đợi nó nối lại, đừng bắt quét QR oan.
  if (fs.existsSync(path.join(home, "session.json"))) for (let i = 0; i < 30 && s.state === "unpaired"; i++) { await sleep(500); s = await session(home, port); }

  console.log(atLogin ? `Cổng chạy ở http://127.0.0.1:${port}, tự bật cùng máy.`
    : `Cổng chạy ở http://127.0.0.1:${port}. Máy này không có systemd cho người dùng nên cổng không tự bật: khởi động lại máy thì chạy lại lp-zalo-mcp setup.`);
  if (clients) {
    const agents = new Agents({ home, name });
    for (const { id, label, byHand, state } of agents.list()) if (byHand && state === "none") {
      console.log(`${label}: có trên máy này, chưa nối. Ai nhắn được cho ${label} thì hỏi được tin Zalo của bạn; vẫn muốn nối thì bấm Nối ở trang quản lý`);
    } else console.log(`${label}: ${(await agents.connect(id)).message}`);
  }
  if (s.state === "connected") return console.log(`Tài khoản: ${s.account?.displayName}. Trang quản lý: lp-zalo-mcp open`);
  if (!browser) return console.log("Còn bước ghép tài khoản: lp-zalo-mcp login");
  return tellManager(home, `Đã mở trang quản lý http://127.0.0.1:${port}/pair. Bấm "Lấy mã QR" rồi quét bằng Zalo trên điện thoại.`);
}

const STATE = { connected: "đã nối", none: "chưa nối", name_taken: "tên này đã có máy chủ khác", unreadable: "không đọc được cấu hình" };

export async function status({ home }) {
  const { port = 4930 } = loadConfig(home);
  const s = await session(home, port);
  console.log(JSON.stringify({ running: !!s && !s.error, url: `http://127.0.0.1:${port}`, state: s?.state ?? null, account: s?.account?.displayName ?? null, message: s?.message ?? null, autostart: fs.existsSync(autostart({ home }).file),
    apps: Object.fromEntries(new Agents({ home, name: loadConfig(home).name }).list().map((a) => [a.label, `${STATE[a.state]}${a.names.length ? ` (${a.names.join(", ")})` : ""}`])) }, null, 2));
}

// Địa chỉ mở trình duyệt nằm trong dòng lệnh, chương trình khác xem được ⇒ chỉ mang mã dùng một lần, không mang khoá chủ.
async function managerUrl(home) {
  const { port = 4930 } = loadConfig(home);
  const { code } = await ask(home, port, "POST", "/v1/page-codes") ?? {};
  if (!code) throw new Error("Cổng chưa chạy hoặc là bản cũ. Chạy: lp-zalo-mcp setup");
  return `http://127.0.0.1:${port}/pair#${code}`;
}
export const openManager = async (home) => openBrowser(await managerUrl(home));

async function tellManager(home, opened) {
  if (await openManager(home)) return console.log(opened);
  return console.log(`Không mở được trình duyệt. Mở địa chỉ này trên chính máy này trong 60 giây (quá hạn thì chạy lp-zalo-mcp open):\n${await managerUrl(home)}`);
}

export async function open({ home }) {
  const { port = 4930 } = loadConfig(home);
  const s = await session(home, port);
  if (!s || s.error) throw new Error("Cổng chưa chạy. Chạy: lp-zalo-mcp setup");
  await tellManager(home, "Đã mở trang quản lý trong trình duyệt: ghép, đăng xuất, quyền gửi, ứng dụng đã nối, lịch nhắc.");
}

export async function logout({ home }) {
  const { port = 4930 } = loadConfig(home);
  const file = path.join(home, "session.json");
  const r = await ask(home, port, "DELETE", "/v1/session", 30_000);
  if (r?.error) throw new Error(`Cổng từ chối lệnh đăng xuất (HTTP ${r.error}).`);
  if (r) return console.log(r.note ?? "Đã đăng xuất khỏi Zalo và xoá phiên trên máy này. Ghép lại: lp-zalo-mcp login");
  if (!fs.existsSync(file)) return console.log("Không có tài khoản nào đang ghép.");
  fs.rmSync(file);
  return console.log("Cổng không chạy nên chỉ xoá được phiên trên máy này. Mở Zalo trên điện thoại, phần thiết bị đăng nhập, đăng xuất phiên web.");
}

export async function uninstall({ home, signOut = false }) {
  if (signOut) await logout({ home });
  const { port = 4930 } = loadConfig(home);
  const { file } = autostart({ home });
  if (process.platform === "linux") run("systemctl", ["--user", "disable", ID]);
  const stopped = await stopGateway(home, port);
  if (process.platform === "darwin") run("launchctl", ["bootout", `gui/${process.getuid()}/${ID}`]);
  fs.rmSync(file, { force: true });
  console.log(stopped ? "Đã dừng cổng và bỏ tự chạy." : "Đã bỏ tự chạy. Cổng không trả lời nên có thể đã dừng từ trước.");
  const agents = new Agents({ home }); // gỡ mọi mục trỏ vào gói này, bất kể tên; mục của máy chủ khác giữ nguyên
  for (const { id, label, state } of agents.list()) if (state === "connected") console.log(`${label}: ${(await agents.disconnect(id)).message}`);
  console.log(fs.existsSync(path.join(home, "session.json"))
    ? `Phiên Zalo vẫn còn ở ${home}, cài lại thì không phải quét QR. Muốn bỏ luôn: lp-zalo-mcp logout`
    : `Đã đăng xuất. Khoá và sổ kiểm còn ở ${home}, xoá thư mục đó nếu không dùng nữa.`);
}
