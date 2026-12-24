import test from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
import { nodeProblem } from "../src/node-version.js";

test("chỉ nhận Node đã vá", () => {
  for (const v of ["22.24.0", "22.25.0", "24.24.0", "24.24.1", "26.15.1", "26.16.0", "27.0.0", "28.1.0"]) assert.equal(nodeProblem(v), null, v);
  for (const v of ["18.20.8", "20.20.2", "22.15.0", "22.23.5", "23.11.1", "24.23.0", "25.9.0", "26.15.0", "26.5.1", "27.0.0-alpha.0.3.0"]) assert.match(nodeProblem(v) ?? "", /bản vá/, v);
});

test("engines khai cùng mốc ở package.json và npm-shrinkwrap.json", () => {
  const read = (f) => JSON.parse(fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8"));
  const pkg = read("package.json"), lock = read("npm-shrinkwrap.json");
  assert.equal(pkg.engines.node, "^22.24.0 || ^24.24.0 || >=26.15.1");
  assert.equal(lock.packages[""].engines.node, pkg.engines.node);
  assert.equal(lock.version, pkg.version);
});

test("--help, --version và tuỳ chọn sai không in vết lỗi", async () => {
  const { spawnSync } = await import("node:child_process");
  const cli = (...a) => spawnSync(process.execPath, [fileURLToPath(new URL("../src/cli.js", import.meta.url)), ...a], { encoding: "utf8" });
  const version = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  const [help, ver, bad] = [cli("--help"), cli("--version"), cli("logout", "--prge")];
  assert.equal(help.status, 0); assert.match(help.stdout, /setup/);
  assert.equal(ver.stdout.trim(), version);
  assert.equal(bad.status, 1); assert.match(bad.stderr, /--prge/); assert.doesNotMatch(bad.stderr, /at .*js:\d/);
});
