// Tự lên bản mới từ GitHub Releases: hỏi bản mới nhất, tải, so mã băm, cài, chạy thử rồi mới đổi sang; hỏng thì lùi về bản cũ.
// Cả lượt cài chạy trong một tiến trình riêng (lệnh "update") đã nạp đủ mã từ đầu, vì npm thay tệp của gói ngay dưới chân nó.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { CLI } from "./agents.js";
import { HttpError } from "./errors.js";
import { versionOnDisk } from "./handoff.js";
import { configFile, loadConfig, openManager } from "./setup.js";

export const REPO = "Long0308/lp-zalo-mcp"; // cố định trong mã: không cho cấu hình hay biến môi trường trỏ đi nơi khác
const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");
const ASSET = "lp-zalo-mcp.tgz"; // tên không đổi theo bản, để lệnh cài trong hướng dẫn luôn trỏ tới bản mới nhất
const MAX_BYTES = 20e6, HOUR = 3600_000, LOCK_MS = 30 * 60_000;
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

const parts = (v) => /^(\d+)\.(\d+)\.(\d+)$/.exec(v ?? "")?.slice(1).map(Number);
export function newer(a, b) {
  const x = parts(a), y = parts(b);
  if (!x || !y) return false;
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}

// null: kho chưa phát hành bản nào. Bản thiếu tệp cài hay mã băm thì coi là lỗi, không cài liều.
export async function latest(get = fetch) {
  let r;
  try { r = await get(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { accept: "application/vnd.github+json", "user-agent": "lp-zalo-mcp" }, signal: AbortSignal.timeout(15_000) }); }
  catch { throw new Error("Không hỏi được GitHub. Kiểm tra mạng rồi thử lại."); }
  if (r.status === 404) return null;
  if (!r.ok) throw new Error([403, 429].includes(r.status) ? "GitHub đang giới hạn lượt hỏi từ mạng này. Thử lại sau một giờ." : `GitHub trả lỗi HTTP ${r.status}.`);
  const j = await r.json(), version = /^v(\d+\.\d+\.\d+)$/.exec(j.tag_name)?.[1];
  const a = j.assets?.find((x) => x.name === ASSET), sha256 = /^sha256:([0-9a-f]{64})$/.exec(a?.digest)?.[1];
  if (!version || !sha256 || !(a.size <= MAX_BYTES) || a.browser_download_url !== `https://github.com/${REPO}/releases/download/v${version}/${ASSET}`) throw new Error("Bản phát hành mới nhất trên GitHub thiếu tệp cài hoặc mã băm.");
  return { version, url: a.browser_download_url, sha256, size: a.size };
}

async function download({ url, sha256, size }, file, get) {
  const r = await get(url, { signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error(`Tải bản mới bị lỗi HTTP ${r.status}.`);
  const all = []; let n = 0;
  for await (const c of r.body) { if ((n += c.length) > size) break; all.push(c); }
  const b = Buffer.concat(all);
  if (n !== size || createHash("sha256").update(b).digest("hex") !== sha256) throw new Error("Tệp tải về không khớp mã băm trên GitHub nên không cài.");
  fs.writeFileSync(file, b, { mode: 0o600 });
}

// Nơi npm -g đã đặt gói này. Bản chạy từ mã nguồn, bản nhúng trong ứng dụng khác, hay cài bằng công cụ khác thì không tự thay.
export function place(root = ROOT, win = process.platform === "win32") {
  const p = win ? path.win32 : path.posix, nm = p.dirname(root), prefix = win ? p.dirname(nm) : p.dirname(p.dirname(nm));
  if (p.basename(nm) !== "node_modules" || !fs.existsSync(p.join(prefix, win ? "lp-zalo-mcp.cmd" : "bin/lp-zalo-mcp"))) return { why: "Bản này không cài bằng npm install -g nên không tự cập nhật được." };
  try { if (fs.lstatSync(root).isSymbolicLink()) return { why: "Gói này đang liên kết tới mã nguồn nên không tự cập nhật." }; fs.accessSync(nm, fs.constants.W_OK); }
  catch { return { why: "Thư mục cài của npm cần quyền quản trị nên không tự cập nhật được. Cài bản mới bằng lệnh trong README." }; }
  const bin = p.dirname(process.execPath), npm = [p.join(bin, "node_modules"), p.join(bin, "..", "lib", "node_modules"), nm].map((d) => p.join(d, "npm", "bin", "npm-cli.js")).find((f) => fs.existsSync(f));
  return npm ? { root, prefix, npm } : { why: "Không tìm thấy npm đi kèm Node.js nên không tự cập nhật được." };
}

function node(args, { cwd, env = process.env, ms = 5 * 60_000 }) {
  return new Promise((ok, no) => {
    const c = spawn(process.execPath, args, { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const t = setTimeout(() => c.kill(), ms);
    for (const s of [c.stdout, c.stderr]) s.on("data", (b) => { out = (out + b).slice(-4000); });
    c.on("error", (e) => { clearTimeout(t); no(e); }).on("close", (code) => { clearTimeout(t); code === 0 ? ok(out.trim()) : no(new Error(out.trim().split("\n").slice(-6).join("\n") || `mã thoát ${code}`)); });
  });
}

const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

// Chạy bản vừa cài trong một thư mục dữ liệu trống: cổng lên được và nhận MCP thì mới đổi. Không đụng phiên Zalo thật.
export async function trial(version, dir, cli = CLI) {
  if (await node([cli, "--version"], { cwd: dir, ms: 30_000 }) !== version) throw new Error("gói cài xong không đúng số bản");
  const home = path.join(dir, "thu"), port = await freePort(), url = `http://127.0.0.1:${port}`;
  fs.rmSync(home, { recursive: true, force: true }); fs.mkdirSync(home, { recursive: true });
  const c = spawn(process.execPath, [cli, "start", "--port", String(port), "--log"], { cwd: dir, env: { ...process.env, LP_ZALO_HOME: home }, windowsHide: true, stdio: "ignore" });
  let dead = false; c.on("error", () => { dead = true; }).on("exit", () => { dead = true; });
  try {
    for (let i = 0; ; i++) {
      if (dead || i >= 120) throw new Error("bản mới không chạy lên được");
      if (await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false)) break;
      await sleep(250);
    }
    const r = await fetch(`${url}/mcp`, { method: "POST", signal: AbortSignal.timeout(20_000), headers: { authorization: `Bearer ${fs.readFileSync(path.join(home, "owner.key"), "utf8").trim()}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "thu", version: "1" } } }) }).then((x) => x.json(), () => null);
    if (r?.result?.serverInfo?.version !== version) throw new Error("bản mới không nhận kết nối MCP");
  } finally {
    if (!dead) { const gone = new Promise((ok) => { c.once("exit", ok); }); c.kill(); await Promise.race([gone, sleep(5000)]); }
    try { fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* lượt sau dọn */ }
  }
}

const stateFile = (home) => path.join(home, "update.json"), lockFile = (home) => path.join(home, "update.lock");
const readState = (home) => { try { return JSON.parse(fs.readFileSync(stateFile(home), "utf8")); } catch { return {}; } };
const writeState = (home, s) => fs.writeFileSync(stateFile(home), JSON.stringify({ ...s, at: Date.now() }), { mode: 0o600 });
function running(home) {
  try {
    if (Date.now() - fs.statSync(lockFile(home)).mtimeMs > LOCK_MS) return false;
    process.kill(Number(fs.readFileSync(lockFile(home), "utf8")), 0);
    return true;
  } catch (e) { return e.code === "EPERM"; }
}

// "setup" của bản vừa cài dừng cổng cũ, bật cổng mới, đợi nó trả lời. Tên hai tuỳ chọn này là lời hứa với các bản sau.
const swap = (home) => node([CLI, "setup", "--after-update", "--no-browser"], { cwd: home, env: { ...process.env, LP_ZALO_HOME: home } });

// Trả { from, to }; to = null khi đang ở bản mới nhất. Mọi đường hỏng đều ném lỗi sau khi máy đã về lại bản cũ.
export async function update({ home, get = fetch, at = place(), test = trial, restart = () => swap(home), page = false, say = console.log }) {
  if (at.why) throw new Error(at.why);
  const from = versionOnDisk(), next = await latest(get);
  if (!next || !newer(next.version, from)) return { from, to: null };
  if (running(home)) throw new Error("Đang có một lượt cập nhật chạy rồi.");
  fs.rmSync(lockFile(home), { force: true });
  fs.writeFileSync(lockFile(home), String(process.pid), { flag: "wx", mode: 0o600 }); // hai lượt cùng lúc: lượt sau dừng ở đây
  const to = next.version, dir = path.join(home, "update"), file = path.join(dir, `lp-zalo-mcp-${to}.tgz`);
  const npm = (...a) => node([at.npm, ...a, "--ignore-scripts", "--no-audit", "--no-fund", "--no-update-notifier"], { cwd: dir });
  const install = (f) => npm("install", "-g", "--prefix", at.prefix, f);
  let back = null, moved = false;
  try {
    writeState(home, { state: "running", from, to });
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    say(`Đang tải bản ${to}…`);
    await download(next, file, get);
    await npm("pack", at.root, "--pack-destination", dir); // bản đang chạy, để lùi lại
    back = path.join(dir, `lp-zalo-mcp-${from}.tgz`);
    if (!fs.existsSync(back)) throw new Error("Không giữ lại được bản đang chạy nên chưa cài bản mới.");
    say("Đang cài và chạy thử…");
    moved = true;
    await install(file);
    await test(to, dir);
    say("Đang đổi sang bản mới…");
    await restart();
    writeState(home, { state: "done", from, to });
    fs.rmSync(dir, { recursive: true, force: true });
    if (page) await openManager(home).catch(() => {});
    return { from, to };
  } catch (e) {
    let message = `Không lên được bản ${to}: ${e.message}`;
    if (moved) {
      try { await install(back); await restart(); fs.rmSync(dir, { recursive: true, force: true }); message += `\nĐã quay về bản ${from}.`; }
      catch (x) { message += `\nQuay về bản ${from} cũng không xong: ${x.message}\nTệp bản cũ còn ở ${back}. Cài lại: npm install -g "${back}", rồi lp-zalo-mcp setup`; }
    }
    writeState(home, { state: "failed", from, to, message });
    throw new Error(message);
  } finally { fs.rmSync(lockFile(home), { force: true }); }
}

// Cổng sẽ bị dừng giữa lượt cài, nên lượt cài không được chết theo nó: systemd dọn cả nhóm tiến trình của dịch vụ, phải nhờ systemd-run.
export function launch(home, { page = false } = {}) {
  const args = [CLI, "update", "--log", ...(page ? ["--page"] : [])], env = { ...process.env, LP_ZALO_HOME: home };
  const o = { detached: true, stdio: "ignore", windowsHide: true, cwd: home, env };
  const c = process.platform === "linux" && process.env.INVOCATION_ID
    ? spawn("systemd-run", ["--user", "--collect", "--quiet", `--setenv=LP_ZALO_HOME=${home}`, `--setenv=PATH=${process.env.PATH}`, process.execPath, ...args], o) : spawn(process.execPath, args, o);
  c.on("error", (e) => console.error("[lp-zalo-mcp] cập nhật:", e.message)).unref();
}

export function setAuto(home, on) {
  fs.writeFileSync(configFile(home), JSON.stringify({ ...loadConfig(home), autoUpdate: on }), { mode: 0o600 });
}
export const isAuto = (home) => loadConfig(home).autoUpdate !== false;

// Phần nằm trong cổng: hỏi GitHub vài giờ một lần, có bản mới và đang rảnh thì bật lượt cài.
export class Updater {
  #timer; #known = null; #checkedAt = null; #started = 0;
  constructor({ home, version, quiet = () => true, get = fetch, at = place(), start = launch }) { Object.assign(this, { home, version, quiet, get, at, start }); }

  status() {
    const s = readState(this.home), live = running(this.home) || Date.now() - this.#started < 15_000;
    const last = s.state === "running" && !live ? { state: "failed", to: s.to, message: `Lượt cập nhật lên bản ${s.to} bị ngắt giữa chừng.` } : s.state === "done" && s.to !== this.version ? {} : s;
    return { version: this.version, auto: isAuto(this.home) && !this.at.why, unsupported: this.at.why ?? null, latest: this.#known, available: newer(this.#known, this.version), checkedAt: this.#checkedAt,
      state: live ? "running" : last.state ?? null, to: last.to ?? null, at: last.at ?? null, message: last.message ?? null };
  }

  async check() {
    this.#known = (await latest(this.get))?.version ?? null;
    this.#checkedAt = Date.now();
    return this.status();
  }

  setAuto(on) { setAuto(this.home, on); if (on) this.#next(5000); return this.status(); }

  async now() { // chủ bấm nút
    if (this.at.why) throw new HttpError(409, "update_unsupported", this.at.why);
    let s;
    try { s = await this.check(); } catch (e) { throw new HttpError(502, "update_check_failed", e.message); }
    if (s.available && s.state !== "running") { this.#started = Date.now(); this.start(this.home, { page: true }); }
    return this.status();
  }

  async tick() { // trả số mili giây tới lần hỏi kế
    if (this.at.why || !isAuto(this.home)) return 6 * HOUR;
    let s;
    try { s = await this.check(); } catch { return HOUR; } // mất mạng: im lặng, hỏi lại sau
    if (!s.available || s.state === "running" || (s.state === "failed" && s.to === s.latest)) return 6 * HOUR; // bản đã cài hỏng thì đợi bản kế, hoặc chủ tự bấm
    if (!this.quiet()) return 10 * 60_000;
    this.#started = Date.now();
    this.start(this.home);
    return 6 * HOUR;
  }

  #next(ms) { clearTimeout(this.#timer); this.#timer = setTimeout(async () => { this.#next(await this.tick().catch(() => HOUR)); }, ms).unref(); }
  run() { this.#next(2 * 60_000); return this; }
}
