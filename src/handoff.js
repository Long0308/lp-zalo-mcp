// Nâng bản mà không phải mở lại ứng dụng AI. Ứng dụng giữ một tiến trình "lp-zalo-mcp mcp" suốt phiên, nên cài bản mới xong nó vẫn chạy mã cũ.
// Tiến trình cũ bật bản mới lên, đợi sẵn sàng, rồi chỉ còn chuyển dữ liệu qua lại; ứng dụng không thấy đứt.
import { spawn } from "node:child_process";
import fs from "node:fs";

const ID = "lp-zalo-handoff";
const line = (o) => `${JSON.stringify({ jsonrpc: "2.0", ...o })}\n`;

export const versionOnDisk = () => { try { return JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version; } catch { return null; } }; // đang cài dở

// Bật bản mới và chào thay cho ứng dụng, bằng đúng lời chào ứng dụng đã gửi lúc đầu.
export function startNew(cli, init, wait = 30_000, args = ["mcp"]) {
  const child = spawn(process.execPath, [cli, ...args], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  child.stdin.on("error", () => {}); // chết giữa chừng: đã có sự kiện exit
  return new Promise((ok, no) => {
    let got = Buffer.alloc(0);
    const end = (e) => {
      clearTimeout(t); child.stdout.off("data", onData); child.off("exit", dead); child.off("error", dead);
      if (e) { child.kill(); no(e); } else { child.stdout.pause(); ok(child); }
    };
    const dead = () => end(new Error("bản mới không chạy lên được"));
    const onData = (b) => {
      got = Buffer.concat([got, b]);
      const i = got.indexOf(10);
      if (i < 0) return;
      let m; try { m = JSON.parse(got.subarray(0, i)); } catch { return end(new Error("bản mới trả lời lạ")); }
      if (m.id !== ID || !m.result) return end(new Error("bản mới không nhận kết nối"));
      child.stdin.write(line({ method: "notifications/initialized" }));
      end();
    };
    const t = setTimeout(() => end(new Error("bản mới không trả lời")), wait);
    child.stdout.on("data", onData); child.once("exit", dead); child.once("error", dead);
    child.stdin.write(line({ id: ID, method: "initialize", params: init }));
  });
}

export function relay(child) {
  child.once("exit", (code) => process.exit(code ?? 1));
  process.stdin.pipe(child.stdin);
  process.stdout.write(line({ method: "notifications/tools/list_changed" }));
  child.stdout.pipe(process.stdout, { end: false });
}
