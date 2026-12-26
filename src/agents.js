// Các ứng dụng AI trên máy này: tìm, nối, gỡ MCP và chép skill. Chỉ đụng mục trỏ vào chính gói này.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { desktopApp } from "./desktop.js";

export const CLI = fileURLToPath(new URL("./cli.js", import.meta.url));
const SKILL = fileURLToPath(new URL("../skill/SKILL.md", import.meta.url));
const ID = "lp-zalo-mcp";
const REOPEN = `${process.platform === "darwin" ? "bấm ⌘Q" : "bấm mũi tên ^ cạnh đồng hồ, chuột phải biểu tượng Claude, chọn Quit"} rồi mở lại. Đóng cửa sổ thôi thì chưa thoát`;

const appData = (user) => ({ win32: process.env.APPDATA ?? path.join(user, "AppData", "Roaming"), darwin: path.join(user, "Library", "Application Support") }[process.platform] ?? path.join(user, ".config"));

// need: tệp hoặc thư mục phải có sẵn thì mới coi là máy này có ứng dụng đó.
function apps(user, vars) {
  const u = (...p) => path.join(user, ...p), d = (...p) => path.join(appData(user), ...p);
  // Claude Code và Codex cho đặt thư mục riêng. Đọc nhầm tệp thì "mcp add" ghi đè mục trùng tên mà không hay.
  const { CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex = u(".codex"), LOCALAPPDATA: local = u("AppData", "Local") } = vars;
  const hermes = vars.HERMES_HOME || (process.platform === "win32" ? path.join(local, "hermes") : u(".hermes"));
  return [
    { id: "claude", label: "Claude Code", cli: "claude", file: claude ? path.join(claude, ".claude.json") : u(".claude.json"), root: "mcpServers", skills: [claude || u(".claude")] },
    { id: "codex", label: "Codex", cli: "codex", file: path.join(codex, "config.toml"), skills: [codex, u(".agents")] },
    { id: "vscode", label: "VS Code", file: d("Code", "User", "mcp.json"), need: d("Code", "User"), root: "servers", extra: { type: "stdio" }, skills: [u(".copilot")] },
    { id: "cursor", label: "Cursor", file: u(".cursor", "mcp.json"), need: u(".cursor"), root: "mcpServers", skills: [u(".cursor")] },
    { id: "claude-desktop", label: "Claude Desktop", file: d("Claude", "claude_desktop_config.json"), need: d("Claude"), root: "mcpServers", resident: true, skills: [] },
    { id: "gemini", label: "Gemini CLI", file: u(".gemini", "settings.json"), root: "mcpServers", skills: [u(".gemini")] },
    { id: "antigravity", label: "Antigravity", file: u(".gemini", "config", "mcp_config.json"), root: "mcpServers", skills: [u(".gemini", "antigravity")] },
    { id: "opencode", label: "OpenCode", file: u(".config", "opencode", "opencode.json"), root: "mcp", oneLine: true, skills: [u(".config", "opencode")] },
    { id: "windsurf", label: "Windsurf", file: u(".codeium", "windsurf", "mcp_config.json"), root: "mcpServers", skills: [u(".codeium", "windsurf")] },
    // Hermes trò chuyện được với người khác qua Telegram, WhatsApp…, nối vào là họ hỏi được tin Zalo của chủ ⇒ setup không tự nối.
    { id: "hermes", label: "Hermes", file: path.join(hermes, "config.yaml"), byHand: true, skills: [hermes] },
  ];
}

// Cài Claude Code hoặc Codex dạng tiện ích của VS Code thì không có lệnh trong PATH; khi đó sửa thẳng tệp cấu hình.
const has = (cmd, vars) => Object.entries(vars).filter(([k]) => k.toUpperCase() === "PATH").flatMap(([, v]) => v.split(path.delimiter)).filter(Boolean)
  .some((d) => (process.platform === "win32" ? [".exe", ".cmd", ".bat"] : [""]).some((x) => fs.existsSync(path.join(d, cmd + x))));

// Trên Windows, claude và codex là tệp .cmd nên phải qua cmd.exe; tự bọc nháy vì đường dẫn có thể có dấu cách.
function run(cmd, args) {
  return new Promise((ok) => {
    const o = { windowsHide: true };
    const p = process.platform === "win32"
      ? spawn([cmd, ...args].map((a) => (/^[\w./:=\\-]+$/.test(a) ? a : `"${a}"`)).join(" "), { ...o, shell: true }) : spawn(cmd, args, o);
    const timer = setTimeout(() => p.kill(), 60_000); // tuỳ chọn timeout của spawn giữ tiến trình sống đủ 60 giây khi lệnh không chạy được
    p.on("error", () => clearTimeout(timer)).on("close", () => clearTimeout(timer));
    let out = "";
    for (const s of [p.stdout, p.stderr]) s.on("data", (c) => { out += c; });
    p.on("error", (e) => ok({ ok: false, out: e.message })).on("close", (c) => ok({ ok: c === 0, out }));
  });
}

const slash = (s) => s.replace(/\\+/g, "/").toLowerCase();
const flat = (s) => slash(s).replace(/\s+/g, " "); // YAML ngắt dòng ở dấu cách khi chuỗi dài
const mine = (text) => (flat(text).includes(flat(CLI)) ? /--account[^a-z0-9]+([a-z0-9-]+)/.exec(text)?.[1] ?? "" : null); // mã tài khoản, null = không phải của gói này

const TOML = /^\[mcp_servers\.("?)([^\]".]+)\1\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/gm;

// Khối mcp_servers trong YAML, sửa theo dòng để giữ ghi chú và phần còn lại của tệp. Kiểu viết lạ thì ném lỗi, không đoán.
function yamlServers(text) {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => /^(["']?)mcp_servers\1\s*:/.test(l));
  if (at < 0) return { lines, at, indent: "  ", items: [] };
  const rest = lines[at].replace(/^[^:]*:/, "").replace(/\s#.*$/, "").trim();
  if (rest && !["{}", "null", "~"].includes(rest)) throw new Error("mcp_servers viết trên một dòng");
  const items = [];
  let indent = null, end = at + 1;
  for (; end < lines.length; end++) {
    const l = lines[end];
    if (!l.trim() || /^\s*#/.test(l)) continue;
    const pad = /^\s*/.exec(l)[0];
    if (!pad) break;
    indent ??= pad;
    if (pad.length > indent.length) continue;
    const m = /^("([^"]+)"|'([^']+)'|[^\s"'#][^:]*?)\s*:(\s|$)/.exec(l.slice(pad.length));
    if (pad !== indent || !m) throw new Error("mcp_servers thụt dòng lạ");
    items.push({ name: m[2] ?? m[3] ?? m[1], from: end });
  }
  items.forEach((x, i) => { x.to = items[i + 1]?.from ?? end; while (x.to > x.from + 1 && /^(\s*|\s*#.*)$/.test(lines[x.to - 1])) x.to--; });
  return { lines, at, indent: indent ?? "  ", items, empty: rest };
}

// name → mã tài khoản mà mục đó dùng, null nếu của máy chủ khác. Tệp không đọc được thì ném lỗi, không đoán.
function entries(app) {
  if (!fs.existsSync(app.file)) return new Map();
  const text = fs.readFileSync(app.file, "utf8").replace(/^\ufeff/, "");
  if (app.id === "codex") {
    return new Map([...text.matchAll(TOML)].map((m) => [m[2], mine(m[3])]));
  }
  if (app.id === "hermes") {
    const y = yamlServers(text);
    return new Map(y.items.map((x) => [x.name, mine(y.lines.slice(x.from, x.to).join("\n"))]));
  }
  const j = text.trim() ? JSON.parse(text) : {};
  return new Map(Object.entries(j[app.root] ?? {}).map(([k, v]) => [k, mine(JSON.stringify(v))]));
}

// Đủ để đọc command và args trong tệp của Codex; mục viết kiểu khác thì bỏ qua.
const tomlCommands = (text) => Object.fromEntries([...text.matchAll(TOML)].map(([, , name, body]) => {
  try {
    const command = JSON.parse(/^command\s*=\s*("(?:[^"\\]|\\.)*")/m.exec(body)[1]);
    const list = /^args\s*=\s*\[((?:\s*"(?:[^"\\]|\\.)*"\s*,?)*)\s*\]/m.exec(body)?.[1] ?? "";
    return [name, { command, args: [...list.matchAll(/"(?:[^"\\]|\\.)*"/g)].map(([s]) => JSON.parse(s)) }];
  } catch { return [name, null]; }
}));

// MCP Zalo khai trong ứng dụng AI mà cổng nằm ở máy khác. run chứa khoá: chỉ dùng để chạy thử, không đưa ra ngoài.
export function foreign({ user = os.homedir(), vars = process.env } = {}) {
  const found = new Map();
  for (const app of apps(user, vars)) {
    if (!(app.root || app.id === "codex") || !fs.existsSync(app.file)) continue;
    let all = {};
    try { const t = fs.readFileSync(app.file, "utf8").replace(/^\ufeff/, ""); all = app.root ? JSON.parse(t)[app.root] ?? {} : tomlCommands(t); } catch { continue; }
    for (const [name, v] of Object.entries(all)) {
      const line = app.oneLine ? v?.command : [v?.command, ...(Array.isArray(v?.args) ? v.args : [])];
      if (!Array.isArray(line) || !line.length || line.some((a) => typeof a !== "string")) continue;
      const text = JSON.stringify(v), at = line.findIndex((a) => /(^|[\\/])(ssh|plink)(\.exe)?$/i.test(a)); // có lớp bọc bảo mật thì ssh nằm giữa dòng lệnh
      if (at < 0 || !/lp-zalo-mcp/i.test(text) || mine(text) !== null) continue;
      const host = line.slice(at + 1).map((a) => /^[\w.-]+@([\w.-]+)$/.exec(a)?.[1]).find(Boolean) ?? null, id = `${name}@${host ?? ""}`;
      const x = found.get(id) ?? { id, name, host, apps: [], run: { command: line[0], args: line.slice(1), env: v.env ?? v.environment ?? {} } };
      x.apps.push(app.label); found.set(id, x);
    }
  }
  return [...found.values()];
}

function edit(app, change) {
  rewrite(app, (text) => {
    const j = text.trim() ? JSON.parse(text.replace(/^\ufeff/, "")) : {};
    change(j[app.root] ??= {});
    return `${JSON.stringify(j, null, /^\s*\{\r?\n(\s+)"/.exec(text)?.[1] ?? 2)}\n`;
  });
}

function rewrite(app, next) {
  const had = fs.existsSync(app.file);
  const text = next(had ? fs.readFileSync(app.file, "utf8") : "");
  const real = had ? fs.realpathSync(app.file) : app.file; // tệp cấu hình có thể là liên kết
  if (had) fs.copyFileSync(real, `${app.file}.bak-${ID}`);
  fs.writeFileSync(`${real}.tmp-${ID}`, text);
  fs.renameSync(`${real}.tmp-${ID}`, real); // sập giữa chừng không để lại tệp cụt
}

export class Agents {
  // account: mã tài khoản mà các mục này dùng; null = mọi tài khoản, để gỡ sạch.
  constructor({ home, account = "", name = "zalo", user = os.homedir(), customHome = !!process.env.LP_ZALO_HOME, vars = user === os.homedir() ? process.env : {}, path: PATH = process.env, desktop = desktopApp() }) {
    Object.assign(this, { home, account, args: [CLI, "mcp", ...(account ? ["--account", account] : [])], name, user, vars, path: PATH, desktop, env: customHome ? { LP_ZALO_HOME: home } : null });
  }

  #app(id) {
    const a = apps(this.user, this.vars).find((x) => x.id === id);
    if (!a) throw new Error(`Không biết ứng dụng "${id}".`);
    return a;
  }

  // Chỉ trả tên và tình trạng: các tệp cấu hình này chứa khoá của dịch vụ khác.
  list() {
    return apps(this.user, this.vars).filter((a) => fs.existsSync(a.need ?? a.file)).map((a) => {
      let state = "none", names = [];
      try {
        const e = entries(a);
        names = [...e].filter(([, m]) => m !== null && (this.account === null || m === this.account)).map(([n]) => n);
        state = names.length ? "connected" : e.has(this.name) ? "name_taken" : "none";
      } catch { state = "unreadable"; }
      const copies = a.skills.filter((d) => fs.existsSync(d)).map((d) => path.join(d, "skills", ID, "SKILL.md"));
      const same = (f) => fs.existsSync(f) && fs.readFileSync(f).equals(fs.readFileSync(SKILL));
      return { id: a.id, label: a.label, state, names, byHand: !!a.byHand, skill: !copies.length ? "unsupported" : copies.every(same) ? "current" : copies.some((f) => fs.existsSync(f)) ? "old" : "missing" };
    });
  }

  // Có tên trong tệp cấu hình chưa có nghĩa là ứng dụng đang dùng được. stale: ứng dụng chạy từ trước lúc nối nên chưa thấy Zalo.
  async check() {
    const all = this.list(), x = all.find((a) => a.state === "connected" && this.#app(a.id).resident);
    if (x && await this.#stale(this.#app(x.id))) Object.assign(x, { stale: true, canRestart: this.desktop.canRestart });
    return all;
  }

  #marks(change) {
    const f = path.join(this.home, "apps.json");
    let m = {};
    try { m = JSON.parse(fs.readFileSync(f, "utf8")); } catch { /* chưa có hoặc hỏng: coi như trống */ }
    if (!change) return m;
    fs.mkdirSync(this.home, { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ ...m, ...change }), { mode: 0o600 });
    return m;
  }

  async #stale(a) {
    let mark = this.#marks()[a.id];
    if (!mark && process.platform === "win32") { // nối bằng bản trước 0.6.2: bản sao lưu được tạo đúng lúc nối
      try { mark = { at: fs.statSync(`${a.file}.bak-${ID}`).birthtimeMs }; } catch { /* không có thì thôi, không đoán */ }
    }
    if (!mark?.at) return false; // đã nạp rồi thì không hỏi hệ điều hành nữa
    const started = await this.desktop.startedAt();
    if (started === null) return false;
    if (started < mark.at) return true;
    this.#marks({ [a.id]: { at: null } });
    return false;
  }

  // Bản trước 0.7.1 không tự chuyển sang bản mới được: ứng dụng đang chạy phải mở lại một lần.
  outdated() { for (const a of this.list()) if (a.state === "connected" && this.#app(a.id).resident) this.#marks({ [a.id]: { at: Date.now() } }); }

  async restart(id) {
    const a = this.#app(id);
    if (!a.resident || !this.desktop.canRestart) return { ok: false, message: `chưa mở lại hộ được, hãy tự làm: ${REOPEN}` };
    try { await this.desktop.restart(); } catch { return { ok: false, message: `không mở lại được ${a.label}, hãy tự làm: ${REOPEN}` }; }
    return { ok: true, message: `đã mở lại ${a.label}. Chờ khoảng một phút rồi hỏi ở cuộc chat mới` };
  }

  async connect(id) {
    const a = this.#app(id);
    this.#copySkill(a);
    const { state, names } = this.list().find((x) => x.id === id) ?? { state: "absent" };
    if (state === "absent") return { ok: false, message: "không thấy trên máy này" };
    const late = `Claude Desktop đang chạy từ trước nên CHƯA thấy Zalo hoặc còn dùng bản cũ: ${REOPEN}`;
    if (state === "connected") return { ok: true, message: a.resident && await this.#stale(a) ? `đã nối từ trước, nhưng ${late}` : `đã nối từ trước, tên "${names[0]}"` };
    if (state === "name_taken") return { ok: false, message: `đã có máy chủ khác tên "${this.name}", giữ nguyên. Chọn tên khác bằng --mcp-name` };
    if (state === "unreadable") return { ok: false, message: `không đọc được ${a.file} (có thể có ghi chú trong tệp), chưa sửa gì` };
    const env = Object.entries(this.env ?? {});
    if (a.cli && has(a.cli, this.path)) {
      const flags = a.id === "claude" ? ["-s", "user", this.name, ...env.flatMap(([k, v]) => ["-e", `${k}=${v}`])] : [this.name, ...env.flatMap(([k, v]) => ["--env", `${k}=${v}`])];
      const r = await run(a.cli, ["mcp", "add", ...flags, "--", process.execPath, ...this.args]);
      if (!r.ok) return { ok: false, message: `chưa nối được: ${r.out.trim().split("\n").at(-1)}` };
    } else if (a.id === "codex") {
      const q = JSON.stringify; // chuỗi JSON cũng là chuỗi TOML hợp lệ
      rewrite(a, (t) => `${t.trimEnd()}\n\n[mcp_servers.${this.name}]\ncommand = ${q(process.execPath)}\nargs = ${q(this.args)}\n${env.length ? `env = { ${env.map(([k, v]) => `${k} = ${q(v)}`).join(", ")} }\n` : ""}`.trimStart());
    } else if (a.id === "hermes") {
      const entry = JSON.stringify({ command: process.execPath, args: this.args, ...(this.env && { env: this.env }) }); // JSON cũng là YAML hợp lệ
      rewrite(a, (t) => {
        const nl = t.includes("\r\n") ? "\r\n" : "\n", y = yamlServers(t), line = `${y.indent}${this.name}: ${entry}`;
        if (y.at < 0) return `${t.trimEnd()}${t.trim() ? nl : ""}mcp_servers:${nl}${line}${nl}`;
        if (y.empty) y.lines[y.at] = "mcp_servers:";
        y.lines.splice(y.at + 1, 0, line);
        return y.lines.join(nl);
      });
    } else {
      edit(a, (m) => {
        m[this.name] = a.oneLine ? { type: "local", command: [process.execPath, ...this.args], enabled: true, ...(this.env && { environment: this.env }) }
          : { ...a.extra, command: process.execPath, args: this.args, ...(this.env && { env: this.env }) };
      });
    }
    if (a.resident) {
      this.#marks({ [a.id]: { at: Date.now() } });
      if (await this.#stale(a)) return { ok: true, message: `đã nối, tên "${this.name}", nhưng ${late}` };
    }
    return { ok: true, message: `đã nối, tên "${this.name}". Mở lại ứng dụng để dùng` };
  }

  async disconnect(id) {
    const a = this.#app(id);
    const { state, names = [] } = this.list().find((x) => x.id === id) ?? {};
    if (state !== "connected") return { ok: true, message: "không có mục nào của gói này" };
    if (a.cli && has(a.cli, this.path)) for (const n of names) {
      const r = await run(a.cli, ["mcp", "remove", n, ...(a.id === "claude" ? ["-s", "user"] : [])]);
      if (!r.ok) return { ok: false, message: `chưa gỡ được "${n}": ${r.out.trim().split("\n").at(-1)}` };
    } else if (a.id === "codex") {
      // Lệnh codex ghi biến môi trường thành bảng con [mcp_servers.<tên>.env]; bỏ sót thì Codex không đọc được cả tệp.
      rewrite(a, (t) => t.replace(/^\[mcp_servers\.([^\]]+)\][\s\S]*?(?=^\[|(?![\s\S]))/gm, (m, key) => (names.some((n) => [n, `"${n}"`].some((x) => key === x || key.startsWith(`${x}.`))) ? "" : m)));
    } else if (a.id === "hermes") {
      rewrite(a, (t) => {
        const y = yamlServers(t);
        for (const x of y.items.filter((i) => names.includes(i.name)).reverse()) y.lines.splice(x.from, x.to - x.from);
        if (y.items.length === names.length) y.lines[y.at] = "mcp_servers: {}";
        return y.lines.join(t.includes("\r\n") ? "\r\n" : "\n");
      });
    } else edit(a, (m) => { for (const n of names) delete m[n]; });
    return { ok: true, message: `đã gỡ "${names.join(", ")}"` };
  }

  #copySkill(a) {
    for (const d of a.skills.filter((x) => fs.existsSync(x))) {
      const dir = path.join(d, "skills", ID);
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(SKILL, path.join(dir, "SKILL.md"));
    }
  }
}
