// Đóng gói skill thành ZIP để tải lên Claude Desktop: node scripts/skill-zip.mjs. Test so tệp với kết quả này nên không lệch được.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";

export const FILE = fileURLToPath(new URL("../docs/lp-zalo-mcp-skill.zip", import.meta.url));
const SKILL = fileURLToPath(new URL("../skill/SKILL.md", import.meta.url));

// ZIP không nén, giờ cố định: cùng nội dung thì ra cùng tệp.
export function render() {
  const name = Buffer.from("lp-zalo-mcp/SKILL.md"), data = Buffer.from(fs.readFileSync(SKILL, "utf8").replace(/\r\n/g, "\n"));
  const common = Buffer.alloc(26); // từ "phiên bản cần để giải nén" tới "độ dài phần thêm", giống nhau ở hai tiêu đề
  common.writeUInt16LE(20, 0);
  common.writeUInt16LE(0x5821, 8); // 01/01/2024
  common.writeUInt32LE(crc32(data), 10);
  common.writeUInt32LE(data.length, 14);
  common.writeUInt32LE(data.length, 18);
  common.writeUInt16LE(name.length, 22);
  const local = Buffer.concat([Buffer.from("PK\x03\x04"), common, name, data]);
  const central = Buffer.concat([Buffer.from("PK\x01\x02\x14\x00"), common, Buffer.alloc(14), name]);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(1, 4);
  end.writeUInt16LE(1, 6);
  end.writeUInt32LE(central.length, 8);
  end.writeUInt32LE(local.length, 12);
  return Buffer.concat([local, central, Buffer.from("PK\x05\x06"), end]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) fs.writeFileSync(FILE, render());
