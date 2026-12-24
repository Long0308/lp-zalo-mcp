// Bộ kiểm tham số nhỏ cho đúng tập JSON Schema mà functions.js dùng — không thêm phụ thuộc vào listener.
import { HttpError } from "./errors.js";

const bad = (at, why) => { throw new HttpError(400, "invalid_argument", `${at}: ${why}`); };

// Query string luôn là chữ ⇒ đổi sang số/bool theo schema trước khi kiểm.
export function coerceQuery(schema, raw) {
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const t = schema.properties[k]?.type;
    out[k] = t === "integer" && /^-?\d+$/.test(v) ? Number(v) : t === "boolean" && /^(true|false)$/.test(v) ? v === "true" : v;
  }
  return out;
}

export function validate(schema, value, at = "body") {
  switch (schema.type) {
    case "object": {
      if (value === null || typeof value !== "object" || Array.isArray(value)) bad(at, "phải là object");
      for (const k of schema.required ?? []) if (value[k] === undefined) bad(`${at}.${k}`, "bắt buộc");
      const out = {};
      for (const [k, v] of Object.entries(value)) {
        if (!Object.hasOwn(schema.properties, k)) bad(`${at}.${k}`, "tham số lạ");
        if (v !== undefined) out[k] = validate(schema.properties[k], v, `${at}.${k}`);
      }
      for (const [k, s] of Object.entries(schema.properties)) if (out[k] === undefined && s.default !== undefined) out[k] = s.default;
      return out;
    }
    case "array":
      if (!Array.isArray(value)) bad(at, "phải là mảng");
      if (value.length < (schema.minItems ?? 0) || value.length > (schema.maxItems ?? Infinity)) bad(at, `cần ${schema.minItems}–${schema.maxItems} phần tử`);
      return value.map((v, i) => validate(schema.items, v, `${at}[${i}]`));
    case "integer":
      if (!Number.isSafeInteger(value)) bad(at, "phải là số nguyên");
      if (value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity)) bad(at, `ngoài khoảng ${schema.minimum}–${schema.maximum ?? "∞"}`);
      return value;
    case "boolean":
      if (typeof value !== "boolean") bad(at, "phải là true/false");
      if (schema.enum && !schema.enum.includes(value)) bad(at, `phải là ${schema.enum.join("/")}`);
      return value;
    default:
      if (typeof value !== "string") bad(at, "phải là chuỗi");
      if (value.length < (schema.minLength ?? 0) || value.length > (schema.maxLength ?? Infinity)) bad(at, `dài ${schema.minLength ?? 0}–${schema.maxLength} ký tự`);
      if (schema.pattern && !new RegExp(schema.pattern).test(value)) bad(at, "sai định dạng");
      if (schema.enum && !schema.enum.includes(value)) bad(at, `phải là một trong: ${schema.enum.join(", ")}`);
      return value;
  }
}
