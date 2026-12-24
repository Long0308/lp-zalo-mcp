import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { Core } from "../src/core.js";
import { Keys } from "../src/keys.js";
import { createServer } from "../src/server.js";
import { latest, newer, place, REPO, trial, update, Updater } from "../src/update.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lpz-update-"));
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
const NOW = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const data = Buffer.from("goi moi"), sha = createHash("sha256").update(data).digest("hex");

const release = (x = {}, asset = {}) => ({ tag_name: "v99.0.0", assets: [{ name: "lp-zalo-mcp.tgz", size: data.length, digest: `sha256:${sha}`, browser_download_url: `https://github.com/${REPO}/releases/download/v99.0.0/lp-zalo-mcp.tgz`, ...asset }], ...x });
const github = (j = release(), body = data) => async (url) => (String(url).startsWith("https://api.github.com/") ? (j ? Response.json(j) : new Response("{}", { status: 404 })) : new Response(body));

// npm giả: ghi lại lệnh, "pack" thì tạo tệp như npm thật. setup không chạy tới vì CLI thật nằm ngoài npm giả ⇒ thay bằng bản cài giả.
function machine(name, { failInstall = false } = {}) {
  const home = path.join(dir, name), log = path.join(home, "npm.log"), npm = path.join(home, "npm.mjs");
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(npm, `import fs from "node:fs"; import path from "node:path"; const a = process.argv.slice(2); fs.appendFileSync(${JSON.stringify(log)}, a.join(" ") + "\\n");
if (a[0] === "pack") fs.writeFileSync(path.join(a[a.indexOf("--pack-destination") + 1], "lp-zalo-mcp-${NOW}.tgz"), "cu");
if (${failInstall} && a[0] === "install" && a.join(" ").includes("99.0.0")) { console.error("het cho trong"); process.exit(1); }`);
  return { home, at: { root: path.join(home, "goi"), prefix: home, npm }, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []), state: () => JSON.parse(fs.readFileSync(path.join(home, "update.json"), "utf8")) };
}

test("so số bản theo từng phần, không theo chữ; bản thử nghiệm và chuỗi lạ không bao giờ là mới hơn", () => {
  assert.ok(newer("0.10.0", "0.9.9") && newer("1.0.0", "0.99.99") && newer("0.9.1", "0.9.0"));
  for (const [a, b] of [["0.9.0", "0.9.0"], ["0.9.0", "0.10.0"], ["1.0.0-beta.1", "0.9.0"], ["x", "0.9.0"], [null, "0.9.0"], ["1.0.0", null]]) assert.ok(!newer(a, b), `${a} ${b}`);
});

test("hỏi GitHub: chưa phát hành thì null; thiếu mã băm, sai kho, quá cỡ hay tên lạ thì không nhận", async () => {
  assert.equal(await latest(github(null)), null);
  assert.deepEqual(await latest(github()), { version: "99.0.0", url: `https://github.com/${REPO}/releases/download/v99.0.0/lp-zalo-mcp.tgz`, sha256: sha, size: data.length });
  for (const bad of [release({}, { digest: null }), release({}, { digest: "md5:abc" }), release({}, { browser_download_url: "https://github.com/ke-khac/lp-zalo-mcp/releases/download/v99.0.0/lp-zalo-mcp.tgz" }), release({}, { size: 21e6 }), release({ tag_name: "v99.0.0-rc.1" }), release({ assets: [] })])
    await assert.rejects(latest(github(bad)), /thiếu tệp cài hoặc mã băm/);
  await assert.rejects(latest(async () => new Response("", { status: 403 })), /giới hạn lượt hỏi/);
  await assert.rejects(latest(async () => { throw new TypeError("fetch failed"); }), /Kiểm tra mạng/);
});

test("đang ở bản mới nhất thì không đụng gì; cài kiểu khác thì từ chối", async () => {
  const m = machine("moi");
  assert.deepEqual(await update({ ...m, get: github(release({ tag_name: `v${NOW}` }, { browser_download_url: `https://github.com/${REPO}/releases/download/v${NOW}/lp-zalo-mcp.tgz` })) }), { from: NOW, to: null });
  assert.deepEqual(m.calls(), []);
  assert.ok(place().why); // bản mã nguồn này
  await assert.rejects(update({ home: m.home, get: github() }), /không tự cập nhật|npm install -g/);
});

test("tệp tải về sai mã băm hay dài hơn đã khai thì không cài, không chạy", async () => {
  for (const [name, body] of [["bam", Buffer.from("goi gia")], ["dai", Buffer.concat([data, data])]]) {
    const m = machine(name);
    await assert.rejects(update({ ...m, get: github(release(), body), test: () => assert.fail("không được chạy thử"), say() {} }), /không khớp mã băm/);
    assert.deepEqual(m.calls(), []);
    assert.equal(m.state().state, "failed");
    assert.ok(!fs.existsSync(path.join(m.home, "update.lock")));
  }
});

test("bản mới cài hỏng hoặc không chạy lên thì cài lại đúng bản cũ và ghi lý do", async () => {
  for (const [name, opt, trialRun, why] of [["cai", { failInstall: true }, () => {}, /het cho trong/], ["chay", {}, () => { throw new Error("bản mới không chạy lên được"); }, /không chạy lên được/]]) {
    const m = machine(name, opt);
    await assert.rejects(update({ ...m, get: github(), test: trialRun, restart: async () => {}, say() {} }), (e) => why.test(e.message) && e.message.includes(`Đã quay về bản ${NOW}`));
    const c = m.calls();
    assert.match(c[0], /^pack /);
    assert.match(c[1], /^install -g --prefix .*99\.0\.0\.tgz .*--ignore-scripts/);
    assert.ok(c[2].startsWith("install -g") && c[2].includes(`lp-zalo-mcp-${NOW}.tgz`));
    assert.equal(m.state().state, "failed");
  }
});

test("cài xong: chạy thử trước, đổi cổng sau; đang có một lượt chạy thì lượt hai dừng", async () => {
  const m = machine("xong"), order = [];
  let second;
  const run = () => update({ ...m, get: github(), say() {}, restart: async () => { order.push("đổi"); }, test: async (v) => { order.push(`thử ${v}`); second = await update({ ...m, get: github(), say() {} }).catch((e) => e.message); } });
  assert.deepEqual(await run(), { from: NOW, to: "99.0.0" });
  assert.deepEqual(order, ["thử 99.0.0", "đổi"]);
  assert.match(second, /một lượt cập nhật chạy rồi/);
  assert.equal(m.state().state, "done");
  assert.ok(!fs.existsSync(path.join(m.home, "update")) && !fs.existsSync(path.join(m.home, "update.lock")));
  fs.writeFileSync(path.join(m.home, "update.lock"), "999999999"); // lượt trước chết giữa chừng: khoá của tiến trình đã mất không chặn mãi
  assert.equal((await run()).to, "99.0.0");
});

test("chạy thử thật: mã hiện tại lên cổng ở thư mục trống và nhận MCP; sai số bản thì báo hỏng", async () => {
  const d = path.join(dir, "thu"), cli = fileURLToPath(new URL("../src/cli.js", import.meta.url)); fs.mkdirSync(d);
  await trial(NOW, d, cli);
  assert.deepEqual(fs.readdirSync(d), []);
  await assert.rejects(trial("99.0.0", d, cli), /không đúng số bản/);
});

test("tự cập nhật: chỉ khi bật, đang rảnh và bản đó chưa từng hỏng", async () => {
  const home = path.join(dir, "tu"); fs.mkdirSync(home); fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ port: 4999 }));
  let started = 0, quiet = false;
  const make = (get = github()) => new Updater({ home, version: NOW, get, at: { root: "x" }, quiet: () => quiet, start: () => { started++; } });
  assert.ok(await make().tick() <= 10 * 60_000); assert.equal(started, 0); // đang bận: hỏi lại sớm
  quiet = true;
  const u = make(); await u.tick(); assert.equal(started, 1); assert.equal(u.status().state, "running");
  await u.tick(); assert.equal(started, 1); // không bật hai lượt chồng nhau
  fs.writeFileSync(path.join(home, "update.json"), JSON.stringify({ state: "failed", to: "99.0.0", message: "hỏng" }));
  const f = make(); await f.tick(); assert.equal(started, 1); assert.equal(f.status().message, "hỏng");
  await f.now(); assert.equal(started, 2); // chủ tự bấm thì vẫn thử lại
  fs.writeFileSync(path.join(home, "update.json"), JSON.stringify({ state: "running", to: "99.0.0" }));
  assert.match(make().status().message, /ngắt giữa chừng/);
  fs.rmSync(path.join(home, "update.json"));
  const off = make(async () => assert.fail("đã tắt thì không hỏi GitHub")); off.setAuto(false); await off.tick();
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, "config.json"), "utf8")), { port: 4999, autoUpdate: false });
  assert.equal(off.status().auto, false);
});

test("đường /v1/update chỉ cho khoá chủ; dừng cổng thì đợi việc đang dở", async () => {
  const home = path.join(dir, "rest"), keys = new Keys(home), owner = keys.add({ name: "chủ", levels: ["owner", "read"] }).secret, read = keys.add({ name: "đọc", levels: ["read"] }).secret;
  let started = 0, stoppedAt = 0, finishedAt = 0, release_;
  const updater = new Updater({ home, version: NOW, get: github(), at: { root: "x" }, start: () => { started++; } });
  updater.check = async () => { if (release_ === undefined) return Updater.prototype.check.call(updater); await new Promise((r) => { release_ = r; }); finishedAt = Date.now(); return updater.status(); };
  const s = createServer({ core: new Core({ dataDir: home }), keys, updater, stop: () => { stoppedAt = Date.now(); } });
  await new Promise((r) => { s.listen(0, "127.0.0.1", r); });
  const http = (method, p, k, body) => fetch(`http://127.0.0.1:${s.address().port}${p}`, { method, headers: { authorization: `Bearer ${k}`, connection: "close" }, body: body && JSON.stringify(body) });
  for (const m of ["GET", "POST", "PUT"]) assert.equal((await http(m, "/v1/update", read, m === "PUT" ? { auto: false } : undefined)).status, 403);
  assert.equal((await http("PUT", "/v1/update", owner, { auto: "có" })).status, 400);
  assert.equal((await (await http("PUT", "/v1/update", owner, { auto: false })).json()).auto, false);
  assert.equal((await (await http("POST", "/v1/update", owner)).json()).state, "running");
  assert.equal(started, 1);
  release_ = null;
  const slow = http("POST", "/v1/update", owner);
  while (!release_) await new Promise((r) => { setTimeout(r, 10); });
  assert.ok(s.busy);
  await http("DELETE", "/v1/gateway", owner);
  await new Promise((r) => { setTimeout(r, 300); });
  assert.equal(stoppedAt, 0);
  release_(); await slow;
  for (let i = 0; i < 50 && !stoppedAt; i++) await new Promise((r) => { setTimeout(r, 50); });
  assert.ok(stoppedAt >= finishedAt && finishedAt > 0);
  s.closeAllConnections(); s.close();
});
