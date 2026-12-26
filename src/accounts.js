// Một cổng giữ nhiều tài khoản Zalo. Mỗi tài khoản có Core, Session, Keys riêng nên khoá của tài khoản này không đụng được tài khoản kia.
import fs from "node:fs";
import path from "node:path";

import { Agents } from "./agents.js";
import { Archive } from "./archive.js";
import { Core } from "./core.js";
import { HttpError } from "./errors.js";
import { Keys } from "./keys.js";
import { accountDir, accountIds, agentKey, cleanLabel, loadConfig, MAX_ACCOUNTS, mcpName, newId, saveConfig } from "./places.js";
import { Session } from "./session.js";
import { Vault } from "./vault.js";

export class Accounts {
  #removing = new Set(); // đang xoá thư mục: chưa xong thì không ai được dùng lại mã đó
  #all = new Map(); // mã → { id, label, core, keys, session, agents }; "" là tài khoản chính

  constructor({ home, makeSession = (core) => new Session(core), agents = {} }) {
    Object.assign(this, { home, makeSession, agentOptions: agents });
    for (const id of ["", ...accountIds(home)]) this.#open(id);
  }

  #open(id) {
    const dir = accountDir(this.home, id), vault = new Vault(dir);
    const archive = new Archive({ dir, vault, load: () => loadConfig(dir).history, save: (history) => saveConfig(dir, { history }) });
    const core = new Core({ dataDir: dir, vault, archive }), session = this.makeSession(core);
    const a = { id, core, session, keys: new Keys(dir), agents: new Agents({ home: this.home, account: id, name: mcpName(this.home, id), ...this.agentOptions }),
      get label() { return id ? loadConfig(dir).label ?? id : "Tài khoản chính"; } };
    session.holder = (uid) => this.all().find((x) => x.session !== session && x.session.uid === uid);
    this.#all.set(id, a);
    return a;
  }

  all() { return [...this.#all.values()]; }
  get(id) { return this.#all.get(id); }
  start() { return Promise.all(this.all().map((a) => { a.core.startSchedules(a.keys); return a.session.restore(); })); }

  list() {
    return this.all().map(({ id, label, session, keys }) => {
      const { state, account, message } = session.status();
      return { id, label, state, name: account?.displayName ?? null, message: message ?? null, places: new Set(keys.list().flatMap((k) => [...(k.readThreads ?? []), ...(k.writeThreads ?? [])])).size,
        sends: keys.list().some((k) => k.levels.includes("send")) };
    });
  }

  create(name) {
    const label = cleanLabel(name);
    if (!label) throw new HttpError(400, "invalid_argument", "label phải là tên để bạn nhận ra tài khoản, tối đa 40 ký tự.");
    if (this.#all.size >= MAX_ACCOUNTS) throw new HttpError(409, "too_many_accounts", `Một cổng giữ tối đa ${MAX_ACCOUNTS} tài khoản.`);
    if (this.all().some((a) => a.label.toLowerCase() === label.toLowerCase())) throw new HttpError(409, "label_taken", "Đã có tài khoản mang tên này.");
    const id = newId(label, [...this.#all.keys(), ...this.#removing, ...accountIds(this.home)]), dir = accountDir(this.home, id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    saveConfig(dir, { label });
    const a = this.#open(id);
    agentKey(dir, a.keys);
    a.core.startSchedules(a.keys);
    return { id, label };
  }

  // Bỏ hẳn một tài khoản thêm: đăng xuất, gỡ khỏi ứng dụng AI, xoá thư mục của nó. Tài khoản chính thì chỉ đăng xuất.
  async remove(id) {
    const a = id && this.#all.get(id);
    if (!a) throw new HttpError(404, "account_not_found", "Không có tài khoản này, hoặc đó là tài khoản chính.");
    const dir = accountDir(this.home, id), left = [];
    let note, kept = "";
    this.#removing.add(id);
    this.#all.delete(id); // khoá của nó hết tác dụng ngay
    a.core.schedules?.stop();
    try {
      for (const f of ["keys.json", "read.key"]) fs.rmSync(path.join(dir, f), { force: true }); // xoá dở dang thì khoá cũ cũng không sống lại
      ({ note } = await a.session.logout({ purge: true }));
      for (const x of a.agents.list()) if (x.state === "connected" && !(await a.agents.disconnect(x.id).catch(() => ({ ok: false }))).ok) left.push(x.label);
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { kept = `Thư mục ${dir} đang bị chương trình khác giữ, hãy tự xoá.`; }
    } finally { this.#removing.delete(id); }
    return { done: true, note: [note, kept, left.length ? `Chưa gỡ được khỏi ${left.join(", ")}, hãy tự gỡ "${a.agents.name}" ở đó.` : ""].filter(Boolean).join(" ") || null };
  }
}
