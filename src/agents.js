// Các ứng dụng AI trên máy này: tìm, nối, gỡ MCP và chép skill. Chỉ đụng mục trỏ vào chính gói này.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const CLI = fileURLToPath(new URL("./cli.js", import.meta.url));
const SKILL = fileURLToPath(new URL("../skill/SKILL.md", import.meta.url));
const ID = "lp-zalo-mcp";

const appData = (user) => ({ win32: process.env.APPDATA ?? path.join(user, "AppData", "Roaming"), darwin: path.join(user, "Library", "Application Support") }[process.platform] ?? path.join(user, ".config"));

// need: tệp hoặc thư mục phải có sẵn thì mới coi là máy này có ứng dụng đó.
function apps(user, vars) {
  const u = (...p) => path.join(user, ...p), d = (...p) => path.join(appData(user), ...p);
  // Claude Code và Codex cho đặt thư mục riêng. Đọc nhầm tệp thì "mcp add" ghi đè mục trùng tên mà không hay.
  const { CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex = u(".codex") } = vars;
  return [
    { id: "claude", label: "Claude Code", cli: "claude", file: claude ? path.join(claude, ".claude.json") : u(".claude.json"), root: "mcpServers", skills: [claude || u(".claude")] },
    { id: "codex", label: "Codex", cli: "codex", file: path.join(codex, "config.toml"), skills: [codex, u(".agents")] },
    { id: "vscode", label: "VS Code", file: d("Code", "User", "mcp.json"), need: d("Code", "User"), root: "servers", extra: { type: "stdio" }, skills: [u(".copilot")] },
    { id: "cursor", label: "Cursor", file: u(".cursor", "mcp.json"), need: u(".cursor"), root: "mcpServers", skills: [u(".cursor")] },
    { id: "claude-desktop", label: "Claude Desktop", file: d("Claude", "claude_desktop_config.json"), need: d("Claude"), root: "mcpServers", skills: [] },
    { id: "gemini", label: "Gemini CLI", file: u(".gemini", "settings.json"), root: "mcpServers", skills: [u(".gemini")] },
    { id: "antigravity", label: "Antigravity", file: u(".gemini", "config", "mcp_config.json"), root: "mcpServers", skills: [u(".gemini", "antigravity")] },
    { id: "opencode", label: "OpenCode", file: u(".config", "opencode", "opencode.json"), root: "mcp", oneLine: true, skills: [u(".config", "opencode")] },
    { id: "windsurf", label: "Windsurf", file: u(".codeium", "windsurf", "mcp_config.json"), root: "mcpServers", skills: [u(".codeium", "windsurf")] },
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
const mine = (text) => slash(text).includes(slash(CLI));

const TOML = /^\[mcp_servers\.("?)([^\]".]+)\1\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/gm;

// name → mục của gói này hay không. Tệp không đọc được thì ném lỗi, không đoán.
function entries(app) {
  if (!fs.existsSync(app.file)) return new Map();
  const text = fs.readFileSync(app.file, "utf8").replace(/^\ufeff/, "");
  if (app.id === "codex") {
    return new Map([...text.matchAll(TOML)].map((m) => [m[2], mine(m[3])]));
  }
  const j = text.trim() ? JSON.parse(text) : {};
  return new Map(Object.entries(j[app.root] ?? {}).map(([k, v]) => [k, mine(JSON.stringify(v))]));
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
  constructor({ home, name = "zalo", user = os.homedir(), customHome = !!process.env.LP_ZALO_HOME, vars = user === os.homedir() ? process.env : {}, path: PATH = process.env }) {
    Object.assign(this, { home, name, user, vars, path: PATH, env: customHome ? { LP_ZALO_HOME: home } : null });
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
        names = [...e].filter(([, m]) => m).map(([n]) => n);
        state = names.length ? "connected" : e.has(this.name) ? "name_taken" : "none";
      } catch { state = "unreadable"; }
      const copies = a.skills.filter((d) => fs.existsSync(d)).map((d) => path.join(d, "skills", ID, "SKILL.md"));
      const same = (f) => fs.existsSync(f) && fs.readFileSync(f).equals(fs.readFileSync(SKILL));
      return { id: a.id, label: a.label, state, names, skill: !copies.length ? "unsupported" : copies.every(same) ? "current" : copies.some((f) => fs.existsSync(f)) ? "old" : "missing" };
    });
  }

  async connect(id) {
    const a = this.#app(id);
    this.#copySkill(a);
    const { state, names } = this.list().find((x) => x.id === id) ?? { state: "absent" };
    if (state === "absent") return { ok: false, message: "không thấy trên máy này" };
    if (state === "connected") return { ok: true, message: `đã nối từ trước, tên "${names[0]}"` };
    if (state === "name_taken") return { ok: false, message: `đã có máy chủ khác tên "${this.name}", giữ nguyên. Chọn tên khác bằng --mcp-name` };
    if (state === "unreadable") return { ok: false, message: `không đọc được ${a.file} (có thể có ghi chú trong tệp), chưa sửa gì` };
    const env = Object.entries(this.env ?? {});
    if (a.cli && has(a.cli, this.path)) {
      const flags = a.id === "claude" ? ["-s", "user", this.name, ...env.flatMap(([k, v]) => ["-e", `${k}=${v}`])] : [this.name, ...env.flatMap(([k, v]) => ["--env", `${k}=${v}`])];
      const r = await run(a.cli, ["mcp", "add", ...flags, "--", process.execPath, CLI, "mcp"]);
      if (!r.ok) return { ok: false, message: `chưa nối được: ${r.out.trim().split("\n").at(-1)}` };
    } else if (a.id === "codex") {
      const q = JSON.stringify; // chuỗi JSON cũng là chuỗi TOML hợp lệ
      rewrite(a, (t) => `${t.trimEnd()}\n\n[mcp_servers.${this.name}]\ncommand = ${q(process.execPath)}\nargs = [${q(CLI)}, "mcp"]\n${env.length ? `env = { ${env.map(([k, v]) => `${k} = ${q(v)}`).join(", ")} }\n` : ""}`.trimStart());
    } else {
      edit(a, (m) => {
        m[this.name] = a.oneLine ? { type: "local", command: [process.execPath, CLI, "mcp"], enabled: true, ...(this.env && { environment: this.env }) }
          : { ...a.extra, command: process.execPath, args: [CLI, "mcp"], ...(this.env && { env: this.env }) };
      });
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
    }
    else edit(a, (m) => { for (const n of names) delete m[n]; });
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
