// Nhúng vào ứng dụng đã giữ phiên Zalo: dùng chung `api` đang chạy, không đăng nhập thêm.
import { Core } from "./core.js";
import { Keys } from "./keys.js";
import { createServer } from "./server.js";

export function attachGateway(api, { dataDir, host = "127.0.0.1", port = 4930, hosts = [], ...limits }) {
  const core = new Core({ dataDir, ...limits });
  core.setApi(api);
  const server = createServer({ core, keys: new Keys(dataDir), hosts });
  server.on("error", (e) => console.error("[lp-zalo-mcp] cổng không mở được:", e.message));
  server.listen(port, host, () => console.log(`[lp-zalo-mcp] http://${host}:${port}`));
  return server;
}
