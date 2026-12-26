// Máy chủ HTTP: REST /v1/*, MCP /mcp, trang ghép QR /pair. Mặc định chỉ nghe 127.0.0.1.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";

import { Clients } from "./clients.js";
import { VERSION } from "./common.js";
import { HttpError } from "./errors.js";
import { FUNCTIONS } from "./functions.js";
import { openapi } from "./openapi.js";
import { AGENT_KEY, cleanLabel } from "./places.js";
import { coerceQuery } from "./validate.js";

const MAX_BODY = 40 * 1024 * 1024; // 25 MB tệp sau base64 + phần bao
const SMALL_BODY = 256 * 1024;
const MAX_BIG_BODIES = 2; // số thân lớn nhận cùng lúc, để không ăn hết bộ nhớ của tiến trình chủ
let bigBodies = 0;
const PAGE = new URL("./pair.html", import.meta.url);
const ASK_MS = 5 * 60_000, CODE_MS = 60_000, PAGE_MS = 12 * 3600_000; // mã mở trang: một lần, 60 giây. Phiên của trang: 12 giờ, mất khi cổng khởi động lại

async function readJson(req, big) {
  const parts = [];
  let size = 0;
  let counted = false;
  try {
    for await (const c of req) {
      size += c.length;
      if (size > (big ? MAX_BODY : SMALL_BODY)) throw new HttpError(413, "body_too_large", "Yêu cầu quá lớn.");
      if (size > SMALL_BODY && !counted) {
        if (bigBodies >= MAX_BIG_BODIES) throw new HttpError(429, "too_many_uploads", "Đang nhận nhiều tệp lớn. Thử lại sau.");
        bigBodies++;
        counted = true;
      }
      parts.push(c);
    }
    if (!size) return {};
    try {
      const v = JSON.parse(Buffer.concat(parts).toString("utf8"));
      if (v && typeof v === "object" && !Array.isArray(v)) return v;
    } catch { /* rơi xuống lỗi chung */ }
    throw new HttpError(400, "invalid_json", "Thân yêu cầu phải là một object JSON.");
  } finally { if (counted) bigBodies--; }
}

// Chống DNS rebinding: chỉ nhận Host là địa chỉ IP, localhost, hoặc tên đã khai (vd tên máy trong tailnet).
function hostAllowed(host, allowed) {
  const name = URL.parse(`http://${host}`)?.hostname ?? "";
  return name === "localhost" || net.isIP(name.replace(/^\[|\]$/g, "")) > 0 || allowed.includes(name);
}

// accounts: nhiều tài khoản trên một cổng (accounts.js). Không có thì cổng chỉ giữ một tài khoản, như khi nhúng.
export function createServer({ core, keys, session = null, hosts = [], stop = null, agents = null, updater = null, accounts = null, remotes = null }) {
  const main = accounts?.get("") ?? { id: "", label: null, core, keys, session, agents };
  const all = () => accounts?.all() ?? [main];
  const clients = new Clients();
  let working = 0; // yêu cầu đang xử lý: dừng cổng hay cập nhật thì đợi chúng xong
  const fails = new Map(); // ip → { n, until }

  // Mã và phiên của trang quản lý: chỉ nằm trong bộ nhớ, gắn với khoá chủ đã mở trang.
  const passes = new Map(); // chuỗi → { keyId, until }
  const issue = (prefix, keyId, ms) => {
    for (const [k, v] of passes) if (v.until <= Date.now()) passes.delete(k);
    if (passes.size >= 200) passes.delete(passes.keys().next().value);
    const s = `${prefix}${randomBytes(32).toString("base64url")}`;
    passes.set(s, { keyId, until: Date.now() + ms });
    return s;
  };
  const holder = (prefix, s) => {
    const v = typeof s === "string" && s.startsWith(prefix) ? passes.get(s) : null;
    return v && v.until > Date.now() ? main.keys.get(v.keyId) : null;
  };

  // Câu hỏi chờ chủ trả lời trên trang quản lý, dùng khi ứng dụng AI không hiện được hộp hỏi. Mỗi câu trả lời một lần.
  const asks = new Map(); // id → { text, account, action, until }
  let looked = 0, answered = 0; // trang quản lý hỏi cổng lần cuối, chủ bấm trả lời lần cuối
  const pending = () => { for (const [id, a] of asks) if (a.until <= Date.now()) asks.delete(id); return [...asks].filter(([, a]) => !a.action).map(([id, { text, account }]) => ({ id, text, account })); };
  async function question(req, id, at) {
    if (req.method === "POST" && !id) {
      const { text } = await readJson(req);
      if (typeof text !== "string" || !text || text.length > 4000) throw new HttpError(400, "invalid_argument", "text phải là câu hỏi, tối đa 4000 ký tự.");
      if (pending().length >= 10) throw new HttpError(429, "too_many_asks", "Đang có quá nhiều câu hỏi chờ trả lời.");
      const key = randomBytes(12).toString("hex");
      asks.set(key, { text, account: all().length > 1 ? at.label : null, action: null, until: Date.now() + ASK_MS });
      return { id: key, watching: Date.now() - looked < 10_000 && Date.now() - answered < 60_000 }; // vừa trả lời xong câu trước, trang còn mở: khỏi mở thêm thẻ
    }
    const a = asks.get(id);
    if (req.method === "GET" && a) return { action: a.action ?? (a.until <= Date.now() ? "cancel" : null) };
    if (req.method === "DELETE" && a) { asks.delete(id); return { done: true }; }
    if (req.method === "PUT") {
      const { action } = await readJson(req);
      if (!["accept", "decline"].includes(action)) throw new HttpError(400, "invalid_argument", "action phải là accept hoặc decline.");
      if (asks.get(id) !== a || !a || a.action || a.until <= Date.now()) throw new HttpError(409, "ask_closed", "Câu hỏi này đã hết hạn, chưa làm gì");
      a.action = action; answered = Date.now();
      return { action };
    }
    throw new HttpError(404, "not_found", "Không có câu hỏi này.");
  }

  function authenticate(req) {
    const h = req.headers.authorization;
    const secret = h?.startsWith("Bearer ") ? h.slice(7).trim() : req.headers["x-api-key"];
    // khoá đúng luôn qua: mọi agent trên máy chung một IP, kẻ gõ sai không được chặn lây
    for (const at of all()) {
      const key = at.keys.verify(secret);
      if (key) return at === main ? { key, at } : { key: { ...key, levels: key.levels.filter((l) => l !== "owner") }, at }; // chủ máy chỉ có một, ở tài khoản chính
    }
    const page = holder("zmp_", secret);
    return page ? { key: page, at: main } : refuse(req);
  }

  // Khoá thường chỉ dùng cho tài khoản sinh ra nó. Chỉ khoá chủ chọn được tài khoản, bằng header x-lp-account.
  function pick(req, { key, at }) {
    const id = req.headers["x-lp-account"];
    if (id === undefined || id === at.id) return at;
    if (!key.levels.includes("owner")) throw new HttpError(403, "account_not_allowed", "Khoá này không thuộc tài khoản đó.");
    const to = all().find((a) => a.id === id);
    if (!to) throw new HttpError(404, "account_not_found", "Cổng này không giữ tài khoản đó.");
    return to;
  }

  function refuse(req) {
    const ip = req.socket.remoteAddress ?? "?";
    const f = fails.get(ip);
    if (f && f.n >= 10 && f.until > Date.now()) throw new HttpError(429, "too_many_failures", "Sai khoá quá nhiều lần, thử lại sau 5 phút.");
    if (fails.size > 1000) fails.clear();
    fails.set(ip, { n: (f && f.until > Date.now() ? f.n : 0) + 1, until: Date.now() + 300_000 });
    throw new HttpError(401, "unauthorized", "Thiếu khoá hoặc khoá không còn hiệu lực.");
  }

  async function mcp(req, res, key, signal, allTools, { core, session }) {
    const [{ StreamableHTTPServerTransport }, { createMcpServer }] = await Promise.all([
      import("@modelcontextprotocol/sdk/server/streamableHttp.js"), import("./mcp.js")]);
    if (req.method !== "POST") throw new HttpError(405, "method_not_allowed", "MCP ở đây không giữ phiên, chỉ nhận POST.");
    const server = createMcpServer({
      allTools, list: () => core.functionsFor(key), call: (n, a) => core.call(n, a, key, signal),
      pairing: session && key.levels.includes("owner") ? () => (session.state === "connected" ? session.status() : session.startPairing()) : null,
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, await readJson(req, key.levels.some((l) => ["send", "admin"].includes(l))));
  }

  // Trang quản lý trên máy của chủ: ứng dụng nào đã nối, khoá nào gửi được vào đâu, lịch nhắc nào đang chạy.
  async function manage(req, p, { id: account, core, keys, session, agents }) {
    const [, , what, id, sub, item] = p.split("/").map(decodeURIComponent);
    const is = (m, w, s) => req.method === m && what === w && sub === s;
    if (is("GET", "overview") && !id && req.headers.authorization?.startsWith("Bearer zmp_")) looked = Date.now();
    if (is("GET", "overview") && !id) return { version: VERSION, account, accounts: accounts?.list() ?? null, clients: clients.list(), remotes: remotes?.list() ?? [], session: session.status(), asks: pending(), update: updater?.status() ?? null, agents: await agents.check(), keys: keys.list(), schedules: core.schedules?.list() ?? [] };
    if (accounts && is("POST", "accounts") && !id) return accounts.create((await readJson(req)).label);
    if (accounts && is("DELETE", "accounts") && id) return accounts.remove(id);
    if (remotes && is("POST", "remotes", "check")) return remotes.check(id);
    if (is("PUT", "agents") && id) return agents.connect(id);
    if (is("DELETE", "agents") && id) return agents.disconnect(id);
    if (is("POST", "agents", "restart")) return agents.restart(id);
    if (is("DELETE", "schedules") && id) return core.schedules.remove(id);
    if (is("PUT", "keys", "send-threads")) {
      const { threads } = await readJson(req);
      if (!Array.isArray(threads) || threads.length > 50 || threads.some((t) => !/^\d{5,25}$/.test(t))) throw new HttpError(400, "invalid_argument", "threads phải là danh sách ID hội thoại, tối đa 50.");
      const k = keys.setWriteThreads(id, [...new Set(threads)]);
      if (!k) throw new HttpError(404, "key_not_found", "Không có khoá này, hoặc đó là khoá chủ.");
      return k;
    }
    if (is("PUT", "keys", "read-threads") || is("DELETE", "keys", "read-threads")) { // từng nơi một, để hai ứng dụng cùng xin không đè lên nhau
      if (!/^\d{5,25}$/.test(item)) throw new HttpError(400, "invalid_argument", "Cần ID một hội thoại ở cuối đường dẫn.");
      const k = keys.setRead(id, item, req.method === "PUT");
      if (!k) throw new HttpError(404, "key_not_found", "Không có khoá này, hoặc khoá này không hạn chế nơi đọc.");
      return k;
    }
    // Khoá cho chương trình khác, tạo trên trang: chưa đọc hay gửi được vào đâu cho tới khi chủ thêm từng nơi, và luôn có hạn.
    if (is("POST", "keys") && !id) {
      const { name, days } = await readJson(req), clean = cleanLabel(name);
      if (!clean || clean.toLowerCase() === AGENT_KEY) throw new HttpError(400, "invalid_argument", "name phải là tên để bạn nhận ra khoá, tối đa 40 ký tự.");
      if (!Number.isInteger(days) || days < 1 || days > 365) throw new HttpError(400, "invalid_argument", "days phải từ 1 đến 365.");
      if (keys.list().length >= 50) throw new HttpError(409, "too_many_keys", "Đang có 50 khoá. Thu hồi bớt khoá không dùng.");
      const k = keys.add({ name: clean, levels: ["read"], days });
      keys.limitRead(k.id);
      return { id: k.id, name: k.name, expiresAt: k.expiresAt, secret: k.secret };
    }
    if (is("DELETE", "keys") && id) {
      if (keys.get(id)?.levels.includes("owner")) throw new HttpError(409, "owner_key", "Không thu hồi khoá chủ ở đây: trang này đang dùng nó.");
      if (!keys.revoke(id)) throw new HttpError(404, "key_not_found", "Không có khoá này.");
      return { done: true };
    }
    throw new HttpError(404, "not_found", "Không có đường dẫn này.");
  }

  async function route(req, res) {
    const url = URL.parse(req.url, "http://localhost");
    if (!url) throw new HttpError(400, "invalid_path", "Đường dẫn không hợp lệ.");
    if (!hostAllowed(req.headers.host, hosts)) throw new HttpError(403, "host_not_allowed", "Tên máy này chưa được khai trong LP_ZALO_HOSTS.");
    const gone = new AbortController();
    res.on("close", () => { if (!res.writableFinished) gone.abort(); });
    const p = url.pathname.length > 1 ? url.pathname.replace(/\/$/, "") : url.pathname;
    if (req.headers.origin && URL.parse(req.headers.origin)?.host !== req.headers.host) throw new HttpError(403, "origin_not_allowed", "Không nhận yêu cầu từ trang web khác.");
    if (p === "/healthz") return { status: "ok" };
    if ((p === "/pair" || p === "/") && req.method === "GET" && main.session) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-frame-options": "DENY",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'self'" });
      res.end(fs.readFileSync(PAGE));
      return undefined;
    }
    if (p === "/v1/page-tokens" && req.method === "POST" && main.session) { // đổi mã lấy phiên cho trang quản lý
      const { code } = await readJson(req), k = holder("zmc_", code);
      if (!k) return refuse(req);
      passes.delete(code);
      return { token: issue("zmp_", k.id, PAGE_MS) };
    }
    const who = authenticate(req), { key } = who, at = pick(req, who), { core, keys, session } = at;
    if (!key.levels.includes("owner")) clients.seen({ header: req.headers["x-lp-client"], key, account: at.id, via: p === "/mcp" ? "MCP qua HTTP" : req.headers["x-lp-client"] ? "MCP" : "REST", call: p !== "/v1/functions" });
    if (p === "/v1/page-codes" && req.method === "POST" && session) {
      if (!key.levels.includes("owner")) throw new HttpError(403, "level_not_allowed", 'Mở trang quản lý cần khoá mức "owner".');
      return { code: issue("zmc_", key.id, CODE_MS) };
    }
    if (p === "/mcp") return mcp(req, res, key, gone.signal, url.searchParams.get("tools") === "all", at);
    if (p === "/v1/openapi.json" && req.method === "GET") return openapi();
    if (p === "/v1/functions" && req.method === "GET") {
      return { items: core.functionsFor(key).map(({ name, level, method, path, summary, inputSchema }) => ({ name, level, method, path, summary, inputSchema })), owner: key.levels.includes("owner") && !!session, keyId: key.id, version: VERSION, account: { id: at.id, label: all().length > 1 ? at.label : null } };
    }
    if (["/v1/session", "/v1/session/pairing", "/v1/session/sync"].includes(p)) {
      if (!session) throw new HttpError(409, "managed_by_host", "Phiên Zalo do ứng dụng chủ giữ, không ghép ở đây được.");
      if (!key.levels.includes("owner")) throw new HttpError(403, "level_not_allowed", 'Ghép tài khoản cần khoá mức "owner".');
      const action = { "GET /v1/session": "status", "DELETE /v1/session": "logout", "GET /v1/session/pairing": "status", "POST /v1/session/pairing": "startPairing", "DELETE /v1/session/pairing": "cancelPairing", "POST /v1/session/sync": "startSync", "DELETE /v1/session/sync": "cancelSync" }[`${req.method} ${p}`];
      if (!action) throw new HttpError(405, "method_not_allowed", "Không hỗ trợ phương thức này.");
      if (req.method === "POST") return session[action](await readJson(req)); // { syncDays } khi ghép, { days } khi đồng bộ
      if (action !== "logout") return session[action]();
      const purge = url.searchParams.get("purge") === "true", out = await session.logout({ purge });
      if (purge) keys.clearThreads();
      return out;
    }
    if (p === "/v1/history" && core.archive) {
      if (!key.levels.includes("owner")) throw new HttpError(403, "level_not_allowed", 'Đổi việc lưu tin cần khoá mức "owner".');
      if (req.method === "GET") return core.archive.status();
      if (req.method !== "PUT") throw new HttpError(405, "method_not_allowed", "Không hỗ trợ phương thức này.");
      const { on, days, images } = await readJson(req);
      if ([on, images].some((x) => x !== undefined && typeof x !== "boolean") || (days !== undefined && !(Number.isInteger(days) && days >= 1 && days <= 3650))) throw new HttpError(400, "invalid_argument", "on và images phải là true/false, days từ 1 đến 3650.");
      return core.setHistory({ on, days, images });
    }
    if (session && (p === "/v1/asks" || p.startsWith("/v1/asks/"))) {
      if (!key.levels.includes("owner")) throw new HttpError(403, "level_not_allowed", 'Hỏi và trả lời thay chủ cần khoá mức "owner".');
      return question(req, p.split("/")[3], at);
    }
    if (p === "/v1/gateway" && req.method === "DELETE" && stop) {
      if (!key.levels.includes("owner")) throw new HttpError(403, "level_not_allowed", 'Dừng cổng cần khoá mức "owner".');
      res.on("finish", () => { // việc đang dở (vd đang gửi tin) được tối đa 10 giây để xong
        const until = Date.now() + 10_000, wait = () => (working > 0 && Date.now() < until ? setTimeout(wait, 100) : stop());
        wait();
      });
      return { done: true };
    }
    if (p === "/v1/update" && updater) {
      if (!key.levels.includes("owner")) throw new HttpError(403, "level_not_allowed", 'Cập nhật cần khoá mức "owner".');
      if (req.method === "GET") return updater.status();
      if (req.method === "POST") return updater.now();
      if (req.method !== "PUT") throw new HttpError(405, "method_not_allowed", "Không hỗ trợ phương thức này.");
      const { auto } = await readJson(req);
      if (typeof auto !== "boolean") throw new HttpError(400, "invalid_argument", "auto phải là true hoặc false.");
      return updater.setAuto(auto);
    }
    if (at.agents && (["/v1/overview", "/v1/agents", "/v1/keys", "/v1/accounts", "/v1/remotes"].some((x) => p === x || p.startsWith(`${x}/`)) || p.startsWith("/v1/schedules/"))) {
      if (!key.levels.includes("owner")) throw new HttpError(403, "level_not_allowed", 'Trang quản lý cần khoá mức "owner".');
      return manage(req, p, at);
    }
    const same = FUNCTIONS.filter((f) => f.regex.test(p));
    const f = same.find((x) => x.method === req.method);
    if (!f) {
      if (!same.length) throw new HttpError(404, "not_found", "Không có đường dẫn này.");
      res.setHeader("allow", same.map((x) => x.method).join(", "));
      throw new HttpError(405, "method_not_allowed", `Đường này chỉ nhận: ${same.map((x) => x.method).join(", ")}.`);
    }
    core.authorize(f.name, key);
    const inPath = Object.fromEntries(p.match(f.regex).slice(1).map((v, i) => [f.pathParams[i], decodeURIComponent(v)]));
    const rest = ["GET", "DELETE"].includes(req.method) ? coerceQuery(f.inputSchema, Object.fromEntries(url.searchParams)) : await readJson(req, f.takesFiles);
    return core.call(f.name, { ...rest, ...coerceQuery(f.inputSchema, inPath) }, key, gone.signal);
  }

  const server = http.createServer((req, res) => {
    working++;
    let open = true;
    for (const ev of ["finish", "close"]) res.on(ev, () => { if (open) working--; open = false; });
    route(req, res).then((out) => {
      if (out === undefined || res.headersSent) return;
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify(out));
    }).catch((e) => {
      const err = e instanceof HttpError ? e : new HttpError(e instanceof URIError ? 400 : 500, e instanceof URIError ? "invalid_path" : "internal_error", "Yêu cầu không xử lý được.");
      if (err.status === 500) console.error("[lp-zalo-mcp]", e?.stack ?? e);
      if (res.headersSent) { res.end(); return; }
      res.writeHead(err.status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify({ error: { code: err.code, message: err.message } }));
    });
  });
  Object.defineProperty(server, "busy", { get: () => working > 0 || pending().length > 0 });
  server.pageCode = (keyId, ms) => issue("zmc_", keyId, ms);
  return server;
}
