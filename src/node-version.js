// Bản đầu tiên đã vá của từng dòng Node.js còn được hỗ trợ. Nguồn: nodejs.org/en/blog/vulnerability (09/12 và 17/12/2026).
// Dòng 20, 21, 23, 25 đã hết hỗ trợ, không còn bản vá. Có đợt vá mới thì sửa ở đây và ở "engines" của package.json.
const PATCHED = { 22: [24, 0], 24: [24, 0], 26: [15, 1] };

/** Câu báo lỗi nếu bản Node này không an toàn, null nếu dùng được. */
export function nodeProblem(version) {
  const [major, minor, patch] = version.split(".").map((x) => parseInt(x, 10));
  const min = PATCHED[major];
  const ok = !version.includes("-") && (min ? minor > min[0] || (minor === min[0] && patch >= min[1]) : major > 26);
  return ok ? null : `Node.js ${version} thiếu bản vá bảo mật. Cần 24.24.0, 22.24.0 hoặc 26.15.1 trở lên. Tải bản LTS ở nodejs.org, cài xong mở cửa sổ lệnh mới rồi chạy: lp-zalo-mcp setup`;
}
