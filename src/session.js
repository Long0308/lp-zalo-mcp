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
  #core; #file; #abort = null; #api = null; #gen = 0;
  state = "unpaired"; qr = null; scannedBy = null; account = null; message = null;

  constructor(core) {
    this.#core = core;
    this.#file = path.join(core.dataDir, "session.json");
  }

  status() {
    return { state: this.state, account: this.account, scannedBy: this.scannedBy, message: this.message, qrPng: this.state === "waiting_scan" ? this.qr : null };
  }

  async restore() {
    if (!fs.existsSync(this.#file)) return;
    const gen = this.#gen;
    let creds;
    try { creds = JSON.parse(fs.readFileSync(this.#file, "utf8")); } catch { // không in lỗi: thông báo của JSON.parse có thể kèm mẩu cookie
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

  startPairing() {
    if (this.state === "connected") throw new HttpError(409, "already_paired", "Đang có tài khoản ghép. Gỡ ra trước khi ghép tài khoản khác.");
    if (this.#abort) return this.status();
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
      try { before = JSON.parse(fs.readFileSync(this.#file, "utf8")).uid; } catch { /* lần ghép đầu */ }
      fs.writeFileSync(`${this.#file}.tmp`, JSON.stringify({ ...creds, uid }), { mode: 0o600 });
      fs.renameSync(`${this.#file}.tmp`, this.#file);
      if (before !== uid) this.#core.forget(); // tài khoản khác: không để lẫn tin và lịch cũ
      await this.#use(api);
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
  async logout() {
    this.cancelPairing();
    const api = this.#api;
    const had = fs.existsSync(this.#file);
    this.#gen++; // lượt nối lại đang chạy dở không được dựng phiên này dậy
    this.#api = null;
    this.#core.forget();
    fs.rmSync(this.#file, { force: true });
    Object.assign(this, { state: "unpaired", account: null, scannedBy: null, message: null });
    let zalo = false;
    if (api) {
      api.listener.start = () => {}; // zca-js hẹn giờ nối lại mà không huỷ được
      let t;
      zalo = await Promise.race([api.logout().then((r) => r?.status === true), new Promise((r) => { t = setTimeout(r, LOGOUT_MS, false); })])
        .catch((e) => { console.error("[lp-zalo-mcp] Zalo không nhận lệnh đăng xuất:", e?.message ?? e); return false; });
      clearTimeout(t);
      api.listener.stop();
    }
    return { done: true, zaloLoggedOut: zalo, ...(had && !zalo ? { note: "Đã xoá phiên khỏi máy này, nhưng Zalo chưa xác nhận huỷ. Mở Zalo trên điện thoại, phần thiết bị đăng nhập, đăng xuất phiên web cho chắc." } : {}) };
  }

  async #use(api) {
    this.#api = api;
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
    refill(api.listener);
    api.listener.start({ retryOnClose: true });
    const p = (await api.fetchAccountInfo().catch(() => null))?.profile;
    Object.assign(this, { state: "connected", message: null, account: { userId: api.getOwnId(), displayName: p?.displayName ?? null } });
  }
}
