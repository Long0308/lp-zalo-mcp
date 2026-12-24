// Claude Desktop chỉ đọc cấu hình MCP lúc khởi động, mà bấm X chỉ ẩn cửa sổ: người dùng tưởng đã mở lại, ứng dụng vẫn là bản cũ.
import { execFile } from "node:child_process";

const run = (cmd, args) => new Promise((ok, no) => {
  execFile(cmd, args, { windowsHide: true, timeout: 40_000, env: { ...process.env, LC_ALL: "C" } }, (e, out, err) => (e ? no(new Error(String(err || e.message).trim().split("\n")[0])) : ok(out.trim())));
});
const ps = (script) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script]);
// Claude Code cũng tên claude.exe nên phải lọc theo thư mục cài: Microsoft Store hoặc bộ cài thường.
const MINE = "\\\\WindowsApps\\\\Claude_|\\\\AnthropicClaude\\\\";
const find = (mine) => `$p = @(Get-Process claude -ErrorAction SilentlyContinue | Where-Object { $_.Path -match '${mine}' } | Sort-Object StartTime)`;

export function parsePs(out) { // "Thu Dec 24 07:27:18 2026 /Applications/Claude.app/Contents/MacOS/Claude"
  const at = out.split("\n").map((l) => /^\s*(\w{3} \w{3}\s+\d+ [\d:]{8} \d{4})\s+\S*\/Claude\.app\/Contents\/MacOS\/Claude\s*$/.exec(l)).filter(Boolean).map((m) => Date.parse(m[1]));
  return at.length ? Math.min(...at) : null;
}

export const desktopApp = (mine = MINE) => ({
  canRestart: process.platform === "win32",
  // Mốc ứng dụng khởi động; null khi không chạy hoặc không xem được.
  async startedAt() {
    try {
      if (process.platform === "darwin") return parsePs(await run("ps", ["-axo", "lstart=,comm="]));
      if (process.platform !== "win32") return null;
      return Date.parse(await ps(`${find(mine)}; if ($p) { $p[0].StartTime.ToUniversalTime().ToString('o') }`)) || null;
    } catch { return null; }
  },
  // Chỉ gọi khi người dùng bấm nút. Tìm được cách mở lại rồi mới tắt.
  restart: () => ps(`$ErrorActionPreference = 'Stop'; ${find(mine)}
if (-not $p) { throw 'not running' }
$open = $p[0].Path
if ($open -match '\\\\WindowsApps\\\\(Claude)_[^\\\\]*__([^\\\\]+)\\\\') {
  $family = $Matches[1] + '_' + $Matches[2]
  $id = (Get-StartApps | Where-Object { $_.AppID -like "$family!*" } | Select-Object -First 1).AppID
  if (-not $id) { throw 'app id not found' }
  $open = "shell:AppsFolder\\$id"
}
$p | Stop-Process -Force -ErrorAction SilentlyContinue
for ($i = 0; $i -lt 40 -and ($p | Where-Object { -not $_.HasExited }); $i++) { Start-Sleep -Milliseconds 250 }
Start-Sleep -Seconds 1
Start-Process $open`),
});
