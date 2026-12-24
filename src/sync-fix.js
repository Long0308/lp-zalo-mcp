// Từ 21/12/2026 Zalo Web dùng bản mới của mô-đun giải mã đồng bộ, zca-js 2.4.0 không nạp được: thiếu một hàm nhập, và số thứ tự
// của các hàm cấp phát bộ nhớ đã đổi (github.com/RFS-ADRENO/zca-js/issues/407). Vá đúng tệp đó lúc nạp, không sửa node_modules.
// Phải gọi trước khi nạp zca-js. Khi zca-js ra bản đã sửa thì mã không còn khớp, vá tự bỏ qua; lúc đó xoá tệp này.
import { registerHooks } from "node:module";

const EDITS = [
  // Số thứ tự đổi theo từng bản, số tham số thì không: cấp phát 2, giải phóng 3.
  ["    let lastLength = 0;\n", `    let lastLength = 0;
    const allocator = (arity) => {
        const found = Object.keys(wasm).filter((k) => /^__wbindgen_export_\\d+$/.test(k) && wasm[k].length === arity);
        if (found.length !== 1) throw unsupported("cannot identify the allocator exports");
        return wasm[found[0]];
    };
`],
  ["wasm.__wbindgen_export_2(data.length, 1)", "allocator(2)(data.length, 1)"],
  ["wasm.__wbindgen_export_1(ptr, len, 1)", "allocator(3)(ptr, len, 1)"],
  ["        __wbindgen_string_new:", "        __wbindgen_error_new: (ptr, len) => addHeapObject(new Error(getString(ptr, len))),\n        __wbindgen_string_new:"],
];

export function patch(source) {
  const s = source.replaceAll("\r\n", "\n");
  return EDITS.every(([a]) => s.split(a).length === 2) ? EDITS.reduce((t, [a, b]) => t.replace(a, () => b), s) : null;
}

export function fixSync() {
  registerHooks({ load(url, context, next) {
    const r = next(url, context);
    if (!/\/zca-js\/dist\/sync\/zproto\.js$/.test(url)) return r;
    const source = patch(String(r.source));
    if (!source) console.error("[lp-zalo-mcp] zca-js đã đổi phần đồng bộ, bản vá không còn dùng.");
    return source ? { ...r, source } : r;
  } });
}
