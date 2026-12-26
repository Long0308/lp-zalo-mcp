// Việc của chủ tài khoản mà agent chỉ được XIN: hộp hỏi hiện ngay trong ứng dụng AI, người dùng tự bấm.
// Câu trả lời đi thẳng từ ứng dụng về đây, agent không trả lời thay được. Ứng dụng không có hộp hỏi thì câu hỏi hiện trên trang quản lý.
const threadId = { type: "string", pattern: "^\\d{5,25}$", description: "ID nhóm hoặc người, lấy từ list_groups, list_friends" };
const tool = (name, description, properties = {}, hints = {}, required = Object.keys(properties)) => ({ name, description, inputSchema: { type: "object", properties, required, additionalProperties: false }, annotations: { openWorldHint: false, ...hints } });

export const CONSENT_TOOLS = [
  tool("allow_sending", "Xin người dùng cho gửi tin, tệp, @nhắc tên, nhắc hẹn, ghi chú, bình chọn và đặt lịch trong một nhóm hoặc chat riêng. Người dùng tự bấm đồng ý. Chỉ gọi khi người dùng muốn gửi vào đó", { threadId }),
  tool("stop_sending", "Bỏ quyền gửi vào một nhóm hoặc chat riêng, vẫn đọc được. Người dùng được hỏi lại, đồng ý thì có hiệu lực ngay", { threadId }),
  tool("sync_history", "Lấy tin cũ từ điện thoại về máy này, gồm mọi nhóm và chat riêng. Chỉ gọi khi người dùng muốn. Họ được hỏi ở máy tính trước, đồng ý thì Zalo hỏi tiếp trên điện thoại. Gọi lại để xem tiến độ", { days: { type: "integer", minimum: 1, maximum: 3650, description: "Số ngày gần đây, mặc định 30" }, again: { type: "boolean", description: "Lấy lượt nữa dù lượt trước vừa xong hoặc vừa hỏng, chỉ khi người dùng bảo" } }, {}, []),
  tool("sign_out", "Xin người dùng cho đăng xuất tài khoản Zalo khỏi máy này. Người dùng tự bấm đồng ý", { purge: { type: "boolean", description: "Xoá sạch cả tin đã lưu trên máy. Chỉ đặt khi người dùng nói muốn xoá dữ liệu" } }, { destructiveHint: true }, []),
  tool("open_manager", "Mở trang quản lý trên máy người dùng: quét QR đăng nhập, đăng xuất, xem và bỏ quyền đọc, quyền gửi, ứng dụng đã nối, lịch nhắc"),
];

const fail = (code, message) => Object.assign(new Error(message), { code });
const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
const clean = (s, n = 60) => cut(String(s ?? "").replace(/[\s\p{Cc}\p{Cf}"“”]+/gu, " ").trim(), n); // tên do người khác đặt, đừng để nó giả thành câu hỏi khác

const same = (a, b) => clean(a, 200).normalize("NFKC").toLowerCase() === clean(b, 200).normalize("NFKC").toLowerCase();
const tail = (id) => `mã …${String(id).slice(-4)}`;
const label = (p, id) => (p.own ? "My Documents của bạn" : p.members ? `nhóm “${clean(p.name)}” (${p.members} người, ${tail(id)})` : p.name ? `chat riêng với “${clean(p.name)}” (${tail(id)})` : `một hội thoại cũ không còn xem được tên (${tail(id)})`);

// Ai cũng đặt được tên giống nhau: nói rõ có chỗ trùng tên không, và người kia có phải bạn bè không.
async function warnings(id, place, host) {
  if (place.own || !place.name) return "";
  const q = `?limit=200&q=${encodeURIComponent(String(place.name).slice(0, 200))}`;
  const [g, f] = await Promise.all(["groups", "friends"].map((x) => host.get(`/v1/${x}${q}`).catch(() => null)));
  if (!g || !f) return " Chưa kiểm được có chỗ nào trùng tên không.";
  const twins = g.items.filter((x) => x.groupId !== id && same(x.name, place.name)).length + f.items.filter((x) => x.userId !== id && same(x.displayName, place.name)).length;
  return (twins ? ` Chú ý: còn ${twins} nhóm hoặc người khác trùng tên này.` : "") + (place.members || f.items.some((x) => x.userId === id) ? "" : " Người này không thấy trong danh sách bạn bè.");
}

// host = { get(đường dẫn), where(threadId) } để hỏi trước khi xoá; bản cài trên máy có thêm { keyId, overview(), setThreads(keyId, ids), allowRead(keyId, threadId), sync(days), signOut(purge), openPage(), askPage(câu hỏi) }.
// ask(câu hỏi) → "accept" | "decline" | "cancel" | "unsupported" (không có chỗ nào để hỏi) | "failed" (có, nhưng không hiện được)
const refused = (a) => ({ allowed: false, message: a === "decline" ? "Người dùng không đồng ý. Đừng hỏi lại trừ khi họ yêu cầu." : "Người dùng chưa trả lời. Hỏi họ trước khi thử lại." });

// Xin đọc một nơi: hỏi đúng một lần, đồng ý rồi thì nhớ. Agent hay gọi nhiều hàm một lúc: cùng một nơi thì chung một câu hỏi, khác nơi thì hỏi lần lượt.
export function readGate(host) {
  const asking = new Map();
  let last = Promise.resolve();
  const one = async (id, ask) => {
    const k = (await host.overview()).keys.find((x) => x.id === host.keyId);
    if (k?.readThreads?.includes(id)) return "accept"; // ứng dụng khác vừa xin xong
    const place = await host.where(id).catch(async (e) => {
      if ((await host.get("/v1/threads?limit=200")).items.some((t) => t.threadId === id)) return {}; // nhóm đã rời: còn tin cũ, hết tên
      throw e;
    });
    const a = await ask(`Cho agent đọc ${label(place, id)}? Gồm tin, ảnh, tệp${place.members ? ", thành viên và thông tin nhóm" : ""}. Nội dung đọc được sẽ tới hãng AI của ứng dụng bạn đang dùng. Nơi này chỉ hỏi một lần; bỏ quyền lúc nào cũng được trên trang quản lý.${await warnings(id, place, host)}`);
    if (a === "accept") await host.allowRead(host.keyId, id);
    return a;
  };
  return async (name, args, ask) => {
    const id = String(args.threadId ?? args.groupId ?? (name === "list_documents" ? (await host.get("/v1/account")).documentsThreadId : ""));
    if (!asking.has(id)) {
      const p = last.then(() => one(id, ask)).finally(() => asking.delete(id));
      asking.set(id, p); last = p.catch(() => {});
    }
    const a = await asking.get(id);
    if (a !== "accept") throw fail("read_not_allowed", refused(a).message);
  };
}

export async function runConsent(name, args, host, ask) {
  if (name === "open_manager") { await host.openPage(); return { message: "Đã mở trang quản lý trong trình duyệt của người dùng." }; }
  const me = async () => {
    const o = await host.overview(), k = o.keys.find((x) => x.id === host.keyId);
    if (!k || k.levels.includes("owner")) throw fail("not_managed", "Khoá của agent này không quản lý được ở đây.");
    return { o, k, to: k.writeThreads ?? [], free: !k.writeThreads && k.levels.some((l) => ["send", "admin", "danger"].includes(l)) };
  };

  if (name === "sign_out") {
    const { o } = await me();
    if (o.session.state !== "connected") return { message: "Không có tài khoản nào đang đăng nhập." };
    const purge = args.purge === true, n = o.session.history?.messages;
    const a = await ask(purge ? `Đăng xuất Zalo của ${clean(o.session.account?.displayName)} và XOÁ SẠCH dữ liệu trên máy này? Mất${n ? ` ${n} tin` : " mọi tin"} đã lưu, lịch nhắc, quyền đọc và gửi, nhật ký. Không lấy lại được. Tin trên điện thoại vẫn còn.`
      : `Đăng xuất Zalo của ${clean(o.session.account?.displayName)} khỏi máy này? Mọi lịch nhắc bị xoá.${n ? " Tin đã lưu vẫn nằm trên máy, mã hoá, đăng nhập lại mới xem được." : ""} Muốn dùng lại phải quét QR.`);
    if (a !== "accept") return refused(a);
    const r = await host.signOut(purge);
    return { signedOut: true, ...(purge && { purged: true }), message: r.note ?? (purge ? "Đã đăng xuất và xoá sạch dữ liệu trên máy này." : "Đã đăng xuất.") };
  }

  if (name === "sync_history") {
    const { o } = await me(), s = o.session.sync, days = args.days ?? 30;
    if (!Number.isInteger(days) || days < 1 || days > 3650) throw fail("invalid_argument", "days phải là số ngày, từ 1 đến 3650.");
    // Điện thoại chỉ hiện "Chrome - Windows xin đồng bộ", không nói ai xin và lấy gì. Phải hỏi ở máy tính trước thì người dùng mới biết yêu cầu đó từ đâu ra.
    // Vừa từ chối hay vừa xong thì không tự hỏi lại điện thoại.
    if (s?.state === "running" || (s?.finishedAt && !args.again && Date.now() - s.finishedAt < 10 * 60_000)) return s;
    if (o.session.state !== "connected") throw fail("not_paired", "Chưa đăng nhập Zalo.");
    if (!o.session.history?.on) throw fail("history_off", "Người dùng đang tắt lưu tin trên máy này. Bật lại ở trang quản lý rồi mới lấy tin cũ được.");
    const a = await ask(`Lấy tin cũ ${days} ngày gần đây từ điện thoại của ${clean(o.session.account?.displayName) || "bạn"} về máy này? Gồm mọi nhóm và chat riêng, lưu mã hoá trên máy; agent vẫn phải hỏi trước khi đọc từng nơi. Đồng ý thì mở Zalo trên điện thoại: Zalo sẽ hỏi thêm một lần ở đó.`);
    if (a !== "accept") return { state: "not_started", ...refused(a) };
    return { ...(await host.sync(days)), next: `Bảo người dùng ngay bây giờ: mở Zalo trên điện thoại, bấm đồng ý đồng bộ trong 10 phút, giữ Zalo mở tới khi xong. Lượt này lấy ${days} ngày, gồm mọi nhóm và chat riêng; tin lưu mã hoá trên máy này. Kết thúc câu trả lời ở đây; họ báo đã bấm thì gọi lại sync_history để xem tiến độ.` };
  }

  const id = args.threadId;
  if (typeof id !== "string" || !/^\d{5,25}$/.test(id)) throw fail("invalid_argument", "threadId phải là ID nhóm hoặc người.");
  const { o, k, to, free } = await me();
  if (free) return { message: "Quyền của khoá này cấp bằng dòng lệnh, không đổi ở đây." };
  if (name === "stop_sending" && !to.includes(id)) return { allowed: false, message: "Chỗ này vốn chưa được gửi." };
  if (name === "allow_sending" && to.includes(id)) return { allowed: true, message: "Chỗ này đã được gửi từ trước." };
  const place = await host.where(id);
  const where = label(place, id);
  if (name === "stop_sending") {
    const a = await ask(`Bỏ quyền gửi vào ${where}? Lịch nhắc ở đó cũng ngừng gửi. Agent vẫn đọc được nơi này.`);
    if (a !== "accept") return { allowed: true, message: refused(a).message };
    await host.setThreads(host.keyId, (await me()).to.filter((x) => x !== id));
    return { allowed: false, message: "Đã bỏ quyền gửi, vẫn đọc được. Lịch nhắc ở đó cũng ngừng gửi." };
  }
  const a = await ask(`Cho agent ${k.readThreads && !k.readThreads.includes(id) ? "đọc và gửi vào" : "gửi vào"} ${where}? Gửi gồm tin, tệp, @nhắc tên, nhắc hẹn, ghi chú, bình chọn và đặt lịch. Tin đi ra dưới tên ${clean(o.session.account?.displayName) || "tài khoản Zalo của bạn"}. Bỏ quyền lúc nào cũng được.${await warnings(id, place, host)}`);
  if (a !== "accept") return refused(a);
  const now = await me(); // người dùng có thể vừa đổi trên trang quản lý trong lúc chờ
  await host.setThreads(host.keyId, [...new Set([...now.to, id])]);
  return { allowed: true, message: `Đã được gửi vào ${where}.` };
}

// ── Thao tác xoá, thu hồi, quản lý: hỏi lại từng lần ─────────────────────
// Cổng đã đánh dấu bằng tham số confirm. Có hộp hỏi thì câu trả lời của người dùng quyết định, không phải confirm do agent tự điền.
export const asksFirst = (f) => Object.hasOwn(f?.inputSchema.properties ?? {}, "confirm");

const LABEL = { name: "Tên mới", text: "Nội dung", content: "Nội dung", message: "Lời nhắn", reason: "Lý do", expectedCount: "Số tin", from: "Từ", to: "Đến", q: "Chứa chữ", bio: "Giới thiệu", price: "Giá", description: "Mô tả", link: "Link", phones: "Số điện thoại" };
const SKIP = new Set(["confirm", "threadId", "groupId", "threadType", "expectedName", "silent"]);

// Nói bằng tên và nội dung thật lấy từ cổng, không dùng lời kể của agent.
export async function question(f, args, host) {
  const get = (p) => host.get(p).catch(() => null);
  const lines = [], id = args.threadId ?? args.groupId;
  if (id) {
    const p = await host.where(id).catch(() => null);
    lines.push(`Nơi: ${!p ? id : `${p.members ? "nhóm" : "chat riêng với"} “${clean(p.name)}” (${tail(id)})`}`);
  }
  const people = [args.userId, ...(args.memberIds ?? []), ...(args.userIds ?? [])].filter(Boolean);
  if (people.length) {
    const names = await Promise.all(people.slice(0, 5).map(async (u) => clean((await get(`/v1/users/${encodeURIComponent(u)}`))?.displayName) || u));
    lines.push(`Người: ${names.join(", ")}${people.length > 5 ? ` và ${people.length - 5} người nữa` : ""}`);
  }
  const t = encodeURIComponent(id ?? ""), type = args.threadType ? `&threadType=${encodeURIComponent(args.threadType)}` : "";
  const what = { msgId: [`/v1/threads/${t}/messages?limit=100`, "msgId", (m) => m.text || m.attachment?.name || "tin không có chữ", "Tin"],
    reminderId: [`/v1/threads/${t}/reminders?limit=50${type}`, "id", (r) => r.params?.title ?? r.title, "Nhắc hẹn"],
    scheduleId: ["/v1/schedules", "id", (s) => s.text, "Lịch"] };
  if (f.name === "recall_messages") { // cho xem chính những tin sắp mất
    const list = await get(`/v1/threads/${t}/sent-messages?${new URLSearchParams(["from", "to", "q"].filter((k) => args[k] !== undefined).map((k) => [k, String(args[k])]))}`);
    lines.push(list?.total === 0 ? "Không có tin nào trong khoảng này." : list ? `${list.total} tin đang có trong khoảng này: ${list.items.slice(0, 5).map((m) => `“${clean(m.text) || "không xem được nội dung ở đây"}”`).join(", ")}${list.total > 5 ? ` và ${list.total - 5} tin nữa` : ""}` : "Không xem trước được các tin này.");
  }
  for (const [k, v] of Object.entries(args)) {
    if (SKIP.has(k) || people.length && ["userId", "memberIds", "userIds"].includes(k) || v === undefined) continue;
    if (Object.hasOwn(what, k)) {
      const [p, key, show, label] = what[k], hit = (await get(p))?.items?.find((x) => String(x[key]) === String(v));
      lines.push(`${label}: ${hit ? `“${clean(show(hit), 200)}”` : `${clean(v)}, không xem được nội dung ở đây`}`);
    } else lines.push(`${LABEL[k] ?? k}: ${typeof v === "boolean" ? (v ? "có" : "không") : typeof v === "object" && !Array.isArray(v) ? "(kèm tệp)" : /Time$/.test(k) && typeof v === "number" ? new Date(v).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : clean(Array.isArray(v) ? (v.every((x) => typeof x !== "object") ? v.join(", ") : `${v.length} mục`) : v, 300)}`);
  }
  return [`${f.summary}?`, ...lines].join("\n");
}

// Trả về tham số để gọi tiếp. Người dùng chưa đồng ý, hoặc hộp hỏi không hiện lên được, thì báo lỗi và không làm gì.
export async function confirmed(f, args, host, ask) {
  const a = await ask(await question(f, args, host));
  if (a === "unsupported") return args; // không có hộp hỏi: cổng vẫn đòi confirm = true sau khi agent hỏi người dùng trong chat
  if (a === "accept") return { ...args, confirm: true };
  throw fail("not_confirmed", a === "failed" ? "Hộp hỏi không hiện lên được nên chưa làm gì. Báo người dùng tự làm trong Zalo, hoặc bảo bạn thử lại." : "Người dùng không đồng ý, chưa làm gì. Đừng thử lại trừ khi họ yêu cầu.");
}
