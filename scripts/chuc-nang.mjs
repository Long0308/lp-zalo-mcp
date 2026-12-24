// Sinh CHUC-NANG.md từ sổ hàm: node scripts/chuc-nang.mjs. Test so tệp với kết quả này nên không lệch được.
import fs from "node:fs";
import { fileURLToPath } from "node:url";

import { CONSENT_TOOLS } from "../src/consent.js";
import { FUNCTIONS } from "../src/functions.js";

export const FILE = fileURLToPath(new URL("../CHUC-NANG.md", import.meta.url));
const LEVELS = [["read", "Đọc", "Không thay đổi gì. Khoá của agent có sẵn mức này."],
  ["send", "Gửi", "Gửi và sửa nội dung của chính tài khoản. Chủ máy cấp theo từng hội thoại khi agent xin (`allow_sending`), hoặc trên trang quản lý. Thu hồi và xoá cần `confirm: true`."],
  ["admin", "Quản lý", "Đụng tới người khác, cài đặt nhóm, hồ sơ. Mỗi lần thay đổi cần `confirm: true`."],
  ["danger", "Không hoàn tác được", "Cần `confirm: true`, phần lớn cần thêm đúng tên nhóm hoặc người."]];

export function render() {
  const out = [`# Chức năng của lp-zalo-mcp`, "", `${FUNCTIONS.length} hàm. Tên hàm là tên công cụ MCP; cột REST là đường gọi tương ứng. Tệp này sinh tự động từ mã nguồn, đừng sửa tay.`, "",
    "Tham số có dấu `*` là bắt buộc. Cách cài và cách nối xem [README](README.md)."];
  for (const [level, name, note] of LEVELS) {
    const fs_ = FUNCTIONS.filter((f) => f.level === level);
    out.push("", `## ${name} (\`${level}\`, ${fs_.length} hàm)`, "", note, "", "| Hàm | Việc | Tham số | REST |", "|---|---|---|---|");
    for (const f of fs_) {
      const params = Object.keys(f.params).map((p) => `${p}${f.required.includes(p) ? "*" : ""}`).join(", ");
      out.push(`| \`${f.name}\` | ${f.summary.replace(/\|/g, "\\|")} | ${params || "không có"} | \`${f.method} ${f.path}\` |`);
    }
  }
  out.push("", `## Hỏi người dùng ngay trong ứng dụng AI (${CONSENT_TOOLS.length} công cụ, chỉ có ở MCP của bản cài trên máy)`, "", "Agent chỉ xin, người dùng tự bấm trong ứng dụng hoặc trên trang quản lý. Mọi hàm có `confirm` ở các bảng trên cũng hỏi như vậy, từng lần một.", "", "| Công cụ | Việc |", "|---|---|",
    ...CONSENT_TOOLS.map((t) => `| \`${t.name}\` | ${t.description} |`));
  return `${out.join("\n")}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) fs.writeFileSync(FILE, render());
