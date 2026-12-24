// Phiên Zalo của bản cài độc lập: ghép bằng QR trên web, giữ phiên, tự nối lại.
// Ở chế độ nhúng KHÔNG dùng tệp này: ứng dụng chủ đã giữ phiên.
import fs from "node:fs";
import path from "node:path";

import { LoginQRCallbackEventType, Zalo } from "zca-js";

import { HttpError } from "./errors.js";
import { imageSize } from "./files.js";

const DISPLACED = new Set([3000, 3003]); // bị phiên web khác chiếm chỗ ⇒ KHÔNG giành lại, tránh hai bên đá nhau
const options = { selfListen: true, logging: false, checkUpdate: false,
  imageMetadataGetter: async (p) => { const b = fs.readFileSync(p); return { size: b.length, ...imageSize(b) }; } };

const OLD_PAGES = 10;
const LOGOUT_MS = 15_000;
const DAY = 864e5, READY_MS = 30_000;

// Lý do điện thoại không gửi tin, theo mã rồi theo câu báo của zca-js.
const PHONE = { 6: "Bạn đã bấm từ chối trên điện thoại.", 7: "Việc đồng bộ đã bị huỷ trên điện thoại.", 8: "Điện thoại đang đồng bộ với máy khác, đợi xong rồi thử lại.", 9: "Điện thoại không đủ chỗ trống để đồng bộ.", 10: "Zalo trên điện thoại đang đăng xuất." };
const why = (e) => (e?.name === "ZcaApiError" && PHONE[e.code]) || [[/not confirmed/, "Chưa thấy bấm đồng ý trên điện thoại."], [/did not answer|come back online/, "Điện thoại không trả lời. Mở Zalo trên điện thoại, có mạng, rồi thử lại."], [/stopped sending/, "Điện thoại ngừng gửi giữa chừng. Giữ Zalo mở trên điện thoại rồi thử lại, hoặc chọn khoảng ngắn hơn."]]
  .find(([re]) => re.test(e?.message))?.[1] || "Đồng bộ không thành công, thử lại sau.";

// Sổ tin nằm trong bộ nhớ nên khởi động lại là trống: mỗi lần nối, xin Zalo gửi lại tin kể từ lúc thiết bị này đăng nhập.
export function refill(listener) {
  const page = [0, 0], cursor = [null, null];
  listener.on("cipher_key", () => {
    for (const type of [0, 1]) { page[type] = 1; cursor[type] = null; listener.requestOldMessages(type); }
  });
  listener.on("old_messages", (msgs, type) => {
    const oldest = msgs.reduce((a, m) => (!a || Number(m.data.ts) < Number(a.data.ts) ? m : a), null)?.data.msgId;
    if (!oldest || oldest === cursor[type] || page[type] >= OLD_PAGES) return;
    page[type]++; cursor[type] = oldest;
    listener.requestOldMessages(type, String(oldest));
  });
}

export class Session {
  #core; #vault; #file; #plain; #abort = null; #api = null; #gen = 0; #ready = null;
  sync = null; state = "unpaired"; qr = null; scannedBy = null; account = null; message = null;

  constructor(core) {
    this.#core = core;
    this.#vault = core.vault;
    this.#file = path.join(core.dataDir, "session.enc");
    this.#plain = path.join(core.dataDir, "session.json"); // bản trước 0.6.0
  }

  status() {
    return { state: this.state, account: this.account, scannedBy: this.scannedBy, message: this.message, qrPng: this.state === "waiting_scan" ? this.qr : null,
      ...(this.#core.archive && { history: this.#core.archive.status(), sync: this.sync }) };
  }

  #has() { return [this.#file, this.#plain].some((f) => fs.existsSync(f)); }
  #read() {
    const at = (f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    // Tệp chưa mã hoá mà mới hơn: người dùng vừa lùi về bản cũ rồi ghép lại ở đó.
    if (at(this.#file) >= at(this.#plain)) return JSON.parse(this.#vault.open(fs.readFileSync(this.#file), "session"));
    const creds = JSON.parse(fs.readFileSync(this.#plain, "utf8"));
    this.#write(creds); // tệp cũ chưa mã hoá: mã hoá lại rồi xoá
    return creds;
  }
  #write(creds) {
    fs.writeFileSync(`${this.#file}.tmp`, this.#vault.seal(JSON.stringify(creds), "session"), { mode: 0o600 });
    fs.renameSync(`${this.#file}.tmp`, this.#file);
    for (const f of [this.#plain, `${this.#plain}.tmp`]) fs.rmSync(f, { force: true });
  }

  async restore() {
    if (!this.#has()) return;
    const gen = this.#gen;
    let creds;
    try { creds = this.#read(); } catch (e) { // không in lỗi: thông báo của JSON.parse có thể kèm mẩu cookie
      if (e.code === "vault_locked") { // có thể chỉ là máy vừa bật, chưa kịp mở khoá
        Object.assign(this, { state: "disconnected", message: e.message });
        this.#retryLater(60_000);
        return;
      }
      Object.assign(this, { state: "expired", message: "Tệp phiên bị hỏng, hãy ghép lại bằng QR." });
      return;
    }
    try {
      const api = await this.connect(creds);
      if (gen !== this.#gen) return; // đã đăng xuất trong lúc đang nối
      await this.#use(api);
    } catch (e) {
      if (gen !== this.#gen) return;
      const refused = e?.name === "ZcaApiError"; // Zalo từ chối thật; còn lại là lỗi mạng ⇒ thử lại
      this.state = refused ? "expired" : "disconnected";
      this.message = refused ? "Phiên cũ không dùng được nữa, hãy ghép lại bằng QR." : "Chưa nối được tới Zalo, sẽ thử lại.";
      if (!refused) this.#retryLater(60_000);
      console.error("[lp-zalo-mcp] không khôi phục được phiên:", e?.message ?? e);
    }
  }

  connect(creds) { return new Zalo(options).login(creds); }

  #retryLater(ms) {
    setTimeout(() => { if (!this.#api && this.state === "disconnected") this.restore(); }, ms).unref();
  }

  // syncDays: ghép xong thì xin điện thoại gửi luôn tin của chừng ấy ngày.
  startPairing({ syncDays = 0 } = {}) {
    if (this.state === "connected") throw new HttpError(409, "already_paired", "Đang có tài khoản ghép. Gỡ ra trước khi ghép tài khoản khác.");
    if (this.#abort) return this.status();
    this.#vault.unlock(); // không mở được khoá thì báo ngay, đừng để quét xong mới hỏng
    Object.assign(this, { state: "requesting_qr", qr: null, scannedBy: null, message: null });
    let creds = null;
    new Zalo(options).loginQR({}, (ev) => {
      if (ev.actions?.abort) this.#abort = ev.actions.abort;
      switch (ev.type) {
        case LoginQRCallbackEventType.QRCodeGenerated:
          this.qr = String(ev.data.image).replace(/^data:image\/\w+;base64,/, "");
          this.state = "waiting_scan";
          break;
        case LoginQRCallbackEventType.QRCodeScanned:
          Object.assign(this, { state: "waiting_confirm", scannedBy: ev.data?.display_name ?? null });
          break;
        case LoginQRCallbackEventType.QRCodeExpired:
          this.state = "requesting_qr";
          ev.actions.retry();
          break;
        case LoginQRCallbackEventType.QRCodeDeclined:
          this.message = "Bạn đã bấm từ chối trên điện thoại.";
          ev.actions.abort();
          break;
        case LoginQRCallbackEventType.GotLoginInfo:
          creds = { cookie: ev.data.cookie, imei: ev.data.imei, userAgent: ev.data.userAgent };
          break;
        default:
      }
    }).then(async (api) => {
      if (!creds) throw new Error("Zalo không trả thông tin phiên");
      const uid = String(api.getOwnId());
      let before = null;
      try { before = this.#read().uid; } catch { /* lần ghép đầu */ }
      this.#write({ ...creds, uid });
      if (before !== uid) this.#core.forget(); // tài khoản khác: không để lẫn tin và lịch cũ
      await this.#use(api);
      if (syncDays && this.#core.archive?.ready) this.startSync({ days: syncDays });
    }).catch((e) => {
      this.state = "unpaired";
      this.message ??= "Ghép không thành công, hãy thử lại.";
      console.error("[lp-zalo-mcp] ghép QR dừng:", e?.message ?? e);
    }).finally(() => { this.#abort = null; this.qr = null; });
    return this.status();
  }

  cancelPairing() {
    this.#abort?.();
    return { done: true };
  }

  // Đăng xuất: báo Zalo huỷ phiên rồi xoá khỏi máy này. Điện thoại và Zalo Desktop là phiên khác, không bị đụng.
  // Zalo không trả lời thì máy này vẫn phải sạch, và nói rõ là phiên phía Zalo có thể còn.
  // purge: xoá luôn tin đã lưu của mọi tài khoản từng ghép ở đây, sổ kiểm và khoá mã hoá.
  async logout({ purge = false } = {}) {
    this.cancelPairing();
    const api = this.#api;
    const had = this.#has();
    this.#gen++; // lượt nối lại đang chạy dở không được dựng phiên này dậy
    this.#api = null;
    this.#core.forget();
    for (const f of [this.#file, this.#plain]) fs.rmSync(f, { force: true });
    if (purge) this.#core.purge();
    Object.assign(this, { state: "unpaired", account: null, scannedBy: null, message: null, sync: null });
    let zalo = false;
    if (api) {
      api.listener.start = () => {}; // zca-js hẹn giờ nối lại mà không huỷ được
      let t;
      zalo = await Promise.race([api.logout().then((r) => r?.status === true), new Promise((r) => { t = setTimeout(r, LOGOUT_MS, false); })])
        .catch((e) => { console.error("[lp-zalo-mcp] Zalo không nhận lệnh đăng xuất:", e?.message ?? e); return false; });
      clearTimeout(t);
      api.listener.stop();
    }
    return { done: true, zaloLoggedOut: zalo, ...(purge && { purged: true }), ...(had && !zalo ? { note: "Đã xoá phiên khỏi máy này, nhưng Zalo chưa xác nhận huỷ. Mở Zalo trên điện thoại, phần thiết bị đăng nhập, đăng xuất phiên web cho chắc." } : {}) };
  }

  // Xin điện thoại gửi tin cũ sang, như nút đồng bộ của Zalo Web. Chạy nền; xem tiến độ ở status().sync.
  startSync({ days = 30 } = {}) {
    if (!Number.isInteger(days) || days < 1 || days > 3650) throw new HttpError(400, "invalid_argument", "days phải là số ngày, từ 1 đến 3650.");
    if (this.state !== "connected") throw new HttpError(409, "not_paired", "Chưa đăng nhập Zalo.");
    const { archive, store } = this.#core;
    if (!archive?.ready) throw new HttpError(409, "history_off", archive?.error ?? "Đang tắt lưu tin trên máy này. Bật lại rồi mới lấy tin cũ được.");
    if (this.sync?.state === "running") return this.sync;
    const api = this.#api, s = this.sync = { state: "running", step: "asking", days: Math.min(days, archive.options.days), conversations: 0, doneConversations: 0, messages: 0, startedAt: Date.now() };
    const alive = () => this.sync === s && this.#api === api;
    (async () => {
      await this.#ready;
      const r = await api.syncMessages({ from: s.startedAt - s.days * DAY, confirmTimeout: 180_000, batchTimeout: 60_000, onProgress: (p) => {
        if (p.type === "device_status") { if ([4, 5].includes(p.status)) s.step = "receiving"; }
        else if (p.type === "conversations") Object.assign(s, { step: "receiving", conversations: p.total });
        else Object.assign(s, { doneConversations: p.conversations, messages: p.messages });
      } });
      s.step = "saving";
      const added = await store.addSynced(r.conversations, String(api.getOwnId()), alive);
      if (!alive()) { Object.assign(s, { state: "failed", step: null, added, finishedAt: Date.now(), message: `Mất kết nối giữa chừng, mới lưu được ${added} tin. Lấy lại một lần nữa; tin đã lưu không bị trùng.` }); return; }
      const skipped = r.errors.length + r.conversations.filter((c) => !c.threadId).length;
      Object.assign(s, { state: "done", step: null, added, finishedAt: Date.now(), message: `Đã lấy ${added} tin mới từ ${r.conversations.length} hội thoại trong ${s.days} ngày.${skipped ? ` ${skipped} phần điện thoại không gửi được.` : ""}` });
    })().catch((e) => {
      console.error("[lp-zalo-mcp] đồng bộ từ điện thoại:", e?.message ?? e);
      Object.assign(s, { state: "failed", step: null, finishedAt: Date.now(), message: why(e) });
    });
    return s;
  }

  async #use(api) {
    this.#api = api;
    this.#core.openHistory(String(api.getOwnId())); // trước khi nhận tin
    this.#core.setApi(api);
    api.listener.on("error", (e) => console.error("[lp-zalo-mcp] listener:", e?.message ?? e));
    api.listener.on("closed", (code) => {
      if (this.#api !== api) return;
      this.#api = null;
      this.#core.clearApi();
      this.state = DISPLACED.has(code) ? "displaced" : "disconnected";
      this.message = DISPLACED.has(code) ? "Tài khoản này vừa mở Zalo trên trình duyệt nên cổng bị ngắt. Đóng tab đó rồi khởi động lại cổng." : "Mất kết nối Zalo, đang nối lại.";
      if (this.state === "disconnected") this.#retryLater(15_000);
    });
    this.#ready = new Promise((ok, no) => {
      const t = setTimeout(no, READY_MS, new Error("listener chưa sẵn sàng")); t.unref();
      api.listener.once("cipher_key", () => { clearTimeout(t); ok(); });
    });
    this.#ready.catch(() => {});
    refill(api.listener);
    api.listener.start({ retryOnClose: true });
    const p = (await api.fetchAccountInfo().catch(() => null))?.profile;
    Object.assign(this, { state: "connected", message: null, account: { userId: api.getOwnId(), displayName: p?.displayName ?? null } });
  }
}
