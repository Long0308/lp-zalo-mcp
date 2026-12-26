// Mô-đun giả có đúng hình dạng bản Zalo đang phát: hàm nhập __wbindgen_error_new, và export_1 = cấp phát, 2 = đổi cỡ, 3 = giải phóng.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { test } from "node:test";

import { patch } from "../src/sync-fix.js";

const ZPROTO = new URL("../node_modules/zca-js/dist/sync/zproto.js", import.meta.url), FIX = new URL("../src/sync-fix.js", import.meta.url);

function wasm(order) {
  const str = (s) => [s.length, ...Buffer.from(s)], vec = (l) => [...uleb(l.length), ...l.flat()], sec = (id, body) => [id, ...uleb(body.length), ...body];
  function uleb(n) { const o = []; do { o.push((n & 127) | (n > 127 ? 128 : 0)); n >>= 7; } while (n); return o; }
  const TRAP = [0x00], NONE = [], num = (n) => [0x41, ...(n < 64 ? [n] : [(n & 127) | 128, n >> 7])];
  const fail = [0x20, 0, ...num(0), ...num(3), 0x10, 0, 0x36, 2, 4, 0x20, 0, ...num(1), 0x36, 2, 8]; // trả lỗi "abc" qua hàm nhập
  const alloc = { malloc: [2, 1, num(2048)], realloc: [4, 1, TRAP], free: [3, 0, NONE] };
  const fns = [["__wbindgen_add_to_stack_pointer", 1, 1, num(512)], ["__wbindgen_export_0", 1, 0, NONE], ...order.map((k, i) => [`__wbindgen_export_${i + 1}`, ...alloc[k]]),
    ["zprotoEd25519GenerateKeyPair", 1, 0, NONE], ["zprotoSync2DecryptMetadata", 13, 0, fail], ["zprotoSync2DecryptMessage", 5, 0, fail],
    ...["zprotoed25519keypair_publicKey", "zprotoed25519keypair_privateKey", ...["sessionId", "plaintext", "senderIdentity", "sessionRecord"].map((x) => `zprotosyncmetadatadecrypted_${x}`), "zprotosyncmessagedecrypted_sessionId", "zprotosyncmessagedecrypted_plaintext"].map((x) => [x, 1, 1, num(0)]),
    ...["ed25519keypair", "syncmetadatadecrypted", "syncmessagedecrypted"].map((x) => [`__wbg_zproto${x}_free`, 2, 0, NONE])];
  const type = (n, r) => [0x60, n, ...Array(n).fill(0x7f), r, ...(r ? [0x7f] : [])];
  return new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...sec(1, vec([type(2, 1), ...fns.map(([, n, r]) => type(n, r))])),
    ...sec(2, vec([[...str("wbg"), ...str("__wbindgen_error_new"), 0, 0]])), ...sec(3, vec(fns.map((_, i) => [i + 1]))), ...sec(5, [1, 0, 1]),
    ...sec(7, vec([[...str("memory"), 2, 0], ...fns.map(([n], i) => [...str(n), 0, i + 1])])),
    ...sec(10, vec(fns.map(([, , , body]) => [...uleb(body.length + 2), 0, ...body, 0x0b]))), ...sec(11, [1, 0, ...num(0), 0x0b, ...str("abc")])]);
}

function run(order, fixed) {
  const code = `if (${fixed}) (await import(${JSON.stringify(FIX.href)})).fixSync();
    const { instantiateZProto } = await import(${JSON.stringify(ZPROTO.href)}); const b = new Uint8Array(8);
    try { instantiateZProto(new Uint8Array([${wasm(order)}])).decryptMetadata(b, { publicKey: b, privateKey: b }, b); } catch (e) { console.log(e.message); }`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" });
  return r.stdout + r.stderr;
}

test("đồng bộ từ điện thoại: đọc được mô-đun Zalo đang phát, cả cách đánh số cũ", () => {
  assert.match(run(["malloc", "realloc", "free"], false), /unknown import wbg\.__wbindgen_error_new/); // lỗi gốc, để biết ca này thử đúng chỗ
  for (const order of [["malloc", "realloc", "free"], ["free", "malloc", "realloc"]]) assert.match(run(order, true), /^libzproto error: abc/);
});

test("bản vá khớp zca-js đang cài, và tự bỏ qua khi thư viện đổi", () => {
  const src = fs.readFileSync(ZPROTO, "utf8");
  assert.ok(patch(src));
  assert.equal(patch(src.replace("wasm.__wbindgen_export_2(data.length, 1)", "malloc(data.length, 1)")), null);
});

test("cổng bật bản vá trước khi nạp zca-js, và không tệp nào nạp lén trước đó", () => {
  const src = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8"), cli = src("cli.js");
  assert.ok(cli.indexOf("fixSync()") > 0 && cli.indexOf("fixSync()") < cli.indexOf('import("./accounts.js")'));
  const seen = new Set(), walk = (f) => { if (seen.has(f)) return; seen.add(f); for (const [, m] of src(f).matchAll(/^import [^;]*?"([^"]+)";/gm)) { assert.notEqual(m, "zca-js", `${f} nạp zca-js quá sớm`); if (m.startsWith("./")) walk(m.slice(2)); } };
  walk("cli.js"); assert.ok(seen.has("setup.js"));
});
