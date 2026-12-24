import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { Core } from "../src/core.js";
import { safeUrl } from "../src/images.js";
import { createMcpServer } from "../src/mcp.js";

const G = "2000000001", U = "1000000002";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAYAAAC56t6B", "base64"), JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(20).fill(0)]);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lpz-anh-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const seen = [];
let web = {}; // địa chỉ → thân ảnh, hoặc mã lỗi
const fake = async (url, o) => { seen.push([url, o.redirect]); const b = web[url]; return Buffer.isBuffer(b) ? new Response(b) : typeof b === "string" ? new Response("", { status: 301, headers: { location: b } }) : new Response("", { status: b ?? 404 }); };
const core = new Core({ dataDir: dir, fetch: fake });
core.setApi({ listener: new EventEmitter(), getOwnId: () => "1000000001" });
let n = 5000000000;
const add = (content, msgType = "chat.photo") => { const id = String(++n); core.store.addMessage({ threadId: G, type: 1, isSelf: false, data: { msgId: id, cliMsgId: `${id}9`, uidFrom: U, ts: String(Date.now()), msgType, content } }); return id; };
const K = { id: "k", name: "k", levels: ["read"], threads: null };
const view = (msgId, key = K) => core.call("view_image", { threadId: G, msgId }, key);
const at = (x) => `https://photo-stal-1.zdn.vn/${x}`;

test("ảnh trong tin tới được agent dưới dạng ảnh, không phải chữ base64", async () => {
  web = { [at("a.jpg")]: PNG };
  const id = add({ title: "", href: at("a.jpg"), thumb: at("nho.jpg") });
  const server = createMcpServer({ list: () => core.functionsFor(K), call: (f, a) => core.call(f, a, K) });
  const c = new Client({ name: "t", version: "1" }), [x, y] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(x), c.connect(y)]);
  try {
    assert.ok((await c.listTools()).tools.some((t) => t.name === "view_image" && t.annotations.readOnlyHint));
    const { content } = await c.callTool({ name: "view_image", arguments: { threadId: G, msgId: id } });
    assert.deepEqual(content[0], { type: "image", data: PNG.toString("base64"), mimeType: "image/png" });
    assert.deepEqual(JSON.parse(content[1].text), { mimeType: "image/png", bytes: PNG.length, width: 2, height: 3 });
  } finally { await c.close(); }
});

test("chỉ tải từ kho ảnh của Zalo", async () => {
  for (const u of ["http://a.zdn.vn/x", "https://zdn.vn.evil.com/x", "https://evilzdn.vn/x", "https://127.0.0.1/x", "https://a.zdn.vn@evil.com/x", "https://a.zdn.vn:8443/x", "https://u:p@a.zdn.vn/x", "file:///c:/x", "", null]) assert.equal(safeUrl(u), null, String(u));
  seen.length = 0;
  await assert.rejects(view(add({ href: "http://127.0.0.1:4930/v1/account" })), { code: "image_unavailable" });
  assert.equal(seen.length, 0);
  web = { [at("b.jpg")]: JPG };
  assert.equal((await view(add({ href: at("b.jpg") }))).mimeType, "image/jpeg");
  assert.deepEqual(seen, [[at("b.jpg"), "manual"]]);
});

test("Zalo chuyển ảnh sang kho khác thì đi theo; chuyển ra ngoài hoặc vòng quanh thì dừng, không gọi tới đích lạ", async () => {
  const moved = "https://photo-stal-1.zadn.vn/c.jpg";
  web = { [at("c.jpg")]: moved, [moved]: JPG };
  const r = await view(add({ href: at("c.jpg") }));
  assert.equal(r.mimeType, "image/jpeg"); assert.ok(!r.note);
  for (const to of ["http://127.0.0.1:4930/v1/account", "https://evil.com/c.jpg", "http://photo-stal-1.zadn.vn/c.jpg", "file:///c:/x"]) {
    web = { [at("d.jpg")]: to }; seen.length = 0;
    await assert.rejects(view(add({ href: at("d.jpg") })), { code: "image_unavailable" });
    assert.deepEqual(seen.map(([u]) => u), [at("d.jpg")], to);
  }
  web = { [at("e.jpg")]: at("e.jpg") }; seen.length = 0;
  await assert.rejects(view(add({ href: at("e.jpg") })), { code: "image_unavailable" });
  assert.ok(seen.length <= 4);
});

test("ảnh quá lớn thì đưa bản thu nhỏ và nói rõ; không có bản nhỏ thì báo quá lớn", async () => {
  const big = Buffer.concat([PNG, Buffer.alloc(800_000)]);
  web = { [at("to.jpg")]: big, [at("nho.jpg")]: PNG };
  const r = await view(add({ href: at("to.jpg"), thumb: at("nho.jpg") }));
  assert.equal(r.bytes, PNG.length); assert.match(r.note, /thu nhỏ/);
  await assert.rejects(view(add({ href: at("to.jpg") })), { status: 413 });
});

test("ảnh đã mất, thân không phải ảnh, tin không phải ảnh, tin đã thu hồi, khoá không được đọc nhóm này", async () => {
  web = { [at("trang.jpg")]: Buffer.from("<html>không phải ảnh</html>") };
  await assert.rejects(view(add({ href: at("mat.jpg") })), { code: "image_unavailable" });
  await assert.rejects(view(add({ href: at("trang.jpg") })), { code: "image_unavailable" });
  await assert.rejects(view(add("chữ thường", "webchat")), { code: "not_an_image" });
  await assert.rejects(view(add({ title: "bv.pdf", href: "https://file-stal-1.dlfl.vn/bv.pdf" }, "share.file")), { code: "not_an_image" });
  web = { "https://file-stal-1.dlfl.vn/x": JPG };
  const id = add({ title: "mat-bang.JPG", href: "https://file-stal-1.dlfl.vn/x" }, "share.file");
  assert.equal((await view(id)).mimeType, "image/jpeg"); // ảnh gửi dạng tệp
  await assert.rejects(view(id, { ...K, threads: ["2000000009"] }), { status: 403 });
  core.store.recalled(G, id);
  await assert.rejects(view(id), { status: 404 });
});
