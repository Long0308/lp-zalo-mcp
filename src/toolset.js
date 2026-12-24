// Danh sách công cụ MCP. Agent phải đọc cả danh sách này trong mọi phiên, nên chỉ việc hay dùng có công cụ riêng;
// phần còn lại gom theo MỨC QUYỀN. Không trộn đọc với ghi: người dùng chọn "luôn cho phép" ở nhóm đọc thì không mở theo việc gửi hay xoá.
import { coerceQuery, validate } from "./validate.js";
import { asksFirst } from "./consent.js";

const OWN = new Set(["get_account", "list_threads", "list_messages", "search_messages", "view_image", "list_groups", "list_friends", "list_group_members", "list_group_history",
  "send_message", "send_files", "create_schedule", "create_reminder"]);
const GROUPS = { read: ["zalo_read", "Các việc chỉ đọc khác"], send: ["zalo_send", "Các việc gửi và sửa khác bằng tài khoản này"],
  admin: ["zalo_manage", "Quản lý nhóm, bạn bè, hồ sơ, cài đặt"], danger: ["zalo_danger", "Việc KHÔNG hoàn tác được"] };
const levelOf = Object.fromEntries(Object.entries(GROUPS).map(([level, [name]]) => [name, level]));

const err = (code, message) => Object.assign(new Error(message), { code });
const writes = (f) => f.method !== "GET";
const hints = (f) => ({ readOnlyHint: !writes(f), destructiveHint: f.method === "DELETE" || ["admin", "danger"].includes(f.level), openWorldHint: true });

const kind = (s) => (s.enum && s.type === "string" && s.enum.length <= 6 ? `:${s.enum.join("|")}` : "");
function line(f) {
  const { properties, required = [] } = f.inputSchema;
  const args = Object.entries(properties).filter(([k]) => !["confirm", "threadType"].includes(k)).map(([k, s]) => `${k}${required.includes(k) ? "" : "?"}${kind(s)}`);
  return `${f.name}(${args.join(", ")})${asksFirst(f) ? "!" : ""} ${f.summary}`;
}

export function tools(fns, all = false) {
  const own = fns.filter((f) => all || OWN.has(f.name)).map((f) => ({ name: f.name, description: f.summary, inputSchema: f.inputSchema, annotations: hints(f) }));
  if (all) return own;
  const grouped = Object.entries(GROUPS).flatMap(([level, [name, title]]) => {
    const list = fns.filter((f) => f.level === level && !OWN.has(f.name));
    if (!list.length) return [];
    return [{ name, description: `${title}. Chọn action, tham số để trong args.${list.some(asksFirst) ? " Dấu ! là cần args.confirm=true, chỉ đặt sau khi người dùng đồng ý rõ ràng." : ""}\n${list.map(line).join("\n")}`,
      inputSchema: { type: "object", additionalProperties: false, required: ["action"], properties: { action: { type: "string", description: "Tên một việc ở trên" }, args: { type: "object", description: "Tham số của việc đó. Thiếu hay sai thì được trả lại khuôn đầy đủ" } } },
      annotations: { readOnlyHint: level === "read", destructiveHint: level !== "read", openWorldHint: true } }];
  });
  return [...own, ...grouped];
}

// Tên công cụ và tham số agent gửi → hàm thật. Tên hàm gọi thẳng vẫn chạy như các bản trước.
export function resolve(name, args, fns) {
  const level = levelOf[name];
  if (!level) return { name, args, f: fns.find((x) => x.name === name) };
  const { action, args: inner = {}, ...rest } = args;
  const f = fns.find((x) => x.name === action);
  if (!f) throw err("unknown_tool", `Khoá này không dùng được "${String(action).slice(0, 60)}".`);
  if (f.level !== level) throw err("wrong_tool", `${f.name} nằm ở ${OWN.has(f.name) ? "công cụ riêng cùng tên" : GROUPS[f.level][0]}.`);
  let a = inner;
  if (typeof a === "string") try { a = JSON.parse(a); } catch { /* báo ở dưới */ } // có ứng dụng gửi object dưới dạng chữ
  if (!a || typeof a !== "object" || Array.isArray(a)) throw err("invalid_argument", `args phải là object. ${shape(f)}`);
  return { name: f.name, args: { ...rest, ...a }, f };
}

const shape = (f) => `Khuôn tham số của ${f.name}: ${JSON.stringify(f.inputSchema)}`;

// Kiểm ngay ở đây, trước khi hỏi người dùng hay gọi cổng. Sai thì trả cả khuôn để agent sửa trong một lượt.
export function checked(f, args) {
  const { properties } = f.inputSchema;
  const odd = Object.keys(args).some((k) => !Object.hasOwn(properties, k));
  if (odd) throw err("invalid_argument", `Có tham số lạ. ${shape(f)}`); // không để chữ lạ lọt vào câu hỏi
  const a = Object.fromEntries(Object.entries(coerceQuery(f.inputSchema, args)).map(([k, v]) => [k, properties[k].type === "string" && Number.isSafeInteger(v) ? String(v) : v]));
  try { validate(f.inputSchema, asksFirst(f) ? { ...a, confirm: true } : a, "args"); } catch (e) { throw err("invalid_argument", `${e.message}. ${shape(f)}`); }
  return a;
}
