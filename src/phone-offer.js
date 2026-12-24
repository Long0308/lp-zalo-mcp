// Lúc xác nhận mã QR, Zalo trên điện thoại có ô đồng bộ tin nhắn. Người dùng chọn ô đó thì điện thoại gửi kèm một khoá ngắn hạn;
// đưa khoá này vào lệnh xin tin là điện thoại gửi luôn, không hỏi thêm lần nữa. Không có khoá thì điện thoại hỏi như thường.
// Khoá chỉ dùng ngay trong lượt ghép: không lưu, không ghi nhật ký, không đưa ra API.
const CONTROL = 603, FRESH_MS = 120_000, PAGE_MS = 10_000, TOTAL_MS = 25_000;
let n = 0;

// Kênh điều khiển trả lời đúng mã yêu cầu, nên dùng chung chỗ chờ trả lời của zca-js.
const page = (listener, subCmd, lastId, ms) => new Promise((resolve) => {
  const reqId = `offer_${++n}`;
  const end = (v) => { clearTimeout(timer); listener.pendingRequests.delete(reqId); resolve(v); };
  const timer = setTimeout(end, ms, null);
  listener.pendingRequests.set(reqId, { cmd: CONTROL, resolve: (r) => end(r.data), reject: () => end(null), timer });
  listener.sendWs({ version: 1, cmd: CONTROL, subCmd, data: { first: lastId === null, reqId, lastId, preIds: [] } }, false);
});

function keyIn(control, now) {
  const c = control?.content;
  if (c?.act !== "transfer_after_login" || !(now - Number(c.ts) <= FRESH_MS)) return null;
  let d = c.data;
  try { if (typeof d === "string") d = JSON.parse(d); } catch { return null; }
  return d?.pc === 0 && typeof d.temp_key === "string" && d.temp_key ? { key: d.temp_key, ts: Number(c.ts) } : null; // pc 1 = dành cho Zalo PC
}

export async function phoneOffer(listener, { pageMs = PAGE_MS, totalMs = TOTAL_MS } = {}) {
  if (!(listener.pendingRequests instanceof Map) || !listener.sendWs) return null; // zca-js đổi cách làm: thôi, điện thoại sẽ hỏi
  const until = Date.now() + totalMs;
  for (const subCmd of [1, 0]) {
    let best = null;
    for (let last = null; Date.now() < until;) {
      const d = await page(listener, subCmd, last, Math.min(pageMs, until - Date.now()));
      for (const c of d?.controls ?? []) { const k = keyIn(c, Date.now()); if (k && !(best?.ts > k.ts)) best = k; }
      const next = d?.lastActionId;
      if (!Number(d?.more) || !next || String(next) === last) break;
      last = String(next);
    }
    if (best) return best.key;
  }
  return null;
}
