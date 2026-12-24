# lp-zalo-mcp

Cho Claude, Codex, VS Code, Cursor hoặc chương trình của bạn dùng tài khoản Zalo cá nhân của bạn: đọc và tóm tắt tin, gửi tin, @nhắc tên, đặt lịch nhắc việc, quản lý nhóm, tệp, bình chọn. Ghép tài khoản bằng mã QR. Cùng một bộ 153 hàm được mở ra theo hai chuẩn: MCP (`/mcp`) và REST (`/v1/...`). Danh sách đầy đủ ở [CHUC-NANG.md](CHUC-NANG.md).

> **Đọc trước khi dùng.** Gói này chạy trên [zca-js](https://github.com/RFS-ADRENO/zca-js), một API **không chính thức**. Zalo có thể khoá tài khoản. Hãy dùng tài khoản phụ, gửi ít và đều.

Hướng dẫn từng bước có hình: [docs/HUONG-DAN.pdf](docs/HUONG-DAN.pdf).

## Chạy lần đầu

Cần Node.js 22 trở lên, không cần Git.

```bash
npm install -g https://github.com/Long0308/lp-zalo-mcp/archive/refs/tags/v0.5.0.tar.gz
lp-zalo-mcp setup
```

Mỗi người chạy hai lệnh này **trên máy của mình** và quét QR bằng **tài khoản của mình**. Cổng, khoá và phiên Zalo nằm trong thư mục người dùng đó, không dùng chung với ai. `setup` không cần quyền quản trị và làm các việc sau:

1. Chọn cổng trống từ 4930, bật cổng và cho tự chạy mỗi khi đăng nhập máy (Windows: thư mục Startup; macOS: LaunchAgent; Linux: systemd của người dùng; máy không có systemd, ví dụ Docker, thì cổng vẫn chạy nhưng sau khi khởi động lại máy phải chạy lại `setup`).
2. Tạo một khoá **chỉ đọc**, hạn 365 ngày.
3. Nối vào các ứng dụng AI tìm thấy trên máy và chép skill cho chúng: Claude Code, Codex, VS Code, Cursor, Claude Desktop, Gemini CLI, Antigravity, OpenCode, Windsurf. Tệp cấu hình được sao lưu thành `.bak-lp-zalo-mcp` trước khi sửa. Tên `zalo` đã thuộc máy chủ khác thì giữ nguyên mục đó; đặt tên khác bằng `--mcp-name`.
4. Mở trang quản lý trong trình duyệt: bấm **Lấy mã QR**, quét bằng Zalo trên điện thoại rồi bấm xác nhận.

Xong thì mở lại ứng dụng AI và hỏi thử: "đọc tin mới nhất trong nhóm …". Chạy lại `setup` để nâng cấp hoặc khi khoá hết hạn, không phải quét lại QR.

## Trang quản lý

`lp-zalo-mcp open` mở trang này. Trang chỉ vào được từ chính máy đó.

![Trang quản lý: tài khoản, quyền gửi, ứng dụng AI, lịch nhắc](docs/trang-quan-ly.png)

| Phần | Làm được |
|---|---|
| Tài khoản | quét QR để đăng nhập, xem đang dùng tài khoản nào, đăng xuất |
| Quyền gửi | chọn nhóm hoặc người mà agent được gửi vào; bỏ quyền có hiệu lực ngay |
| Ứng dụng AI | ứng dụng nào đã nối, skill mới hay cũ; nối, gỡ, cập nhật skill |
| Lịch nhắc | lịch đang chạy, lượt kế, kết quả lượt trước; xoá lịch |

Khi chưa đăng nhập, trang hiện mã QR:

![Mã QR đăng nhập trên trang quản lý](docs/trang-qr.png)

## Gửi tin và nhắc việc

Mới cài thì agent chỉ đọc. Muốn agent gửi được vào đâu thì cấp quyền chỗ đó, bằng một trong hai cách:

- **Nói với agent:** "cho gửi vào nhóm Dự án". Câu hỏi hiện ra kèm tên nhóm, số người, bốn số cuối của mã nhóm, và báo nếu có chỗ khác trùng tên. Bạn bấm đồng ý.
- **Trên trang quản lý** (`lp-zalo-mcp open`): ở mục **Quyền gửi**, gõ tên nhóm hoặc tên bạn bè, bấm **Tìm**, rồi bấm **Cho gửi** ở đúng dòng. Khoảng 10 giây sau agent gửi được.

Agent vẫn đọc mọi hội thoại nhưng chỉ gửi được vào chỗ đã chọn. Tin đi ra dưới tên tài khoản của bạn.

### Việc nào hỏi lại bạn

| Việc | Hỏi |
|---|---|
| Cho gửi vào một chỗ mới, bỏ quyền gửi, đăng xuất | mỗi lần |
| Thu hồi tin, xoá nhắc hẹn, xoá lịch | mỗi lần |
| Thêm hoặc mời người ra, đổi cài đặt nhóm, giải tán, rời nhóm, huỷ bạn | mỗi lần; các mức này mặc định không cấp cho agent |
| Đọc tin; gửi tin, tệp, bình chọn, đặt lịch vào chỗ đã cho | cổng không hỏi; ứng dụng AI có thể hỏi theo cài đặt của nó |

Câu hỏi lấy tên nhóm và nội dung tin từ Zalo, không lấy từ lời kể của agent, và câu trả lời đi thẳng từ ứng dụng về cổng.

Câu hỏi hiện ở đâu:

| Ứng dụng AI | Bạn trả lời ở |
|---|---|
| Nối bằng `setup`, có hộp hỏi của MCP | ngay trong khung chat |
| Nối bằng `setup`, không có hộp hỏi, hoặc phần mềm bảo mật của công ty chặn hộp hỏi | trang quản lý tự mở, bấm **Đồng ý** hoặc **Không** |
| Nối bằng khoá khai tay hoặc từ máy khác, có hộp hỏi | trong khung chat; không xin được quyền gửi |
| Nối bằng khoá khai tay mà không có hộp hỏi, HTTP `/mcp`, REST | không ở đâu cả: cổng chỉ đòi `confirm: true`. Đừng cấp mức `send`, `admin`, `danger` theo đường này cho agent bạn chưa tin |

Không trả lời trong 5 phút thì cổng không làm gì.

Sau đó nói với agent bằng lời thường:

- "Gửi vào nhóm Dự án: @An nộp báo cáo giúp nhé."
- "16:30 thứ Hai đến thứ Sáu, nhắc @An trong nhóm Dự án nộp báo cáo ngày."
- "Xem các lịch nhắc đang chạy", "bỏ lịch nhắc An".

Có hai kiểu nhắc:

| | Lịch gửi tin (`create_schedule`) | Nhắc hẹn của Zalo (`create_reminder`) |
|---|---|---|
| Ai gửi | cổng gửi một tin thường từ tài khoản của bạn | Zalo tự báo cho mọi người trong hội thoại |
| @nhắc tên | được | không |
| Máy tắt | bỏ lượt đó (trễ quá 15 phút thì không gửi bù) | vẫn chạy |
| Lặp lại | mỗi ngày hoặc các thứ đã chọn, giờ Việt Nam | mỗi ngày, tuần, tháng |

Lịch dùng quyền của khoá đã đặt nó: bỏ quyền gửi, thu hồi khoá hoặc đăng xuất thì lịch ngừng gửi. Tối đa 50 lịch.

## Lệnh

| Muốn | Lệnh | Sau đó |
|---|---|---|
| Xem tình trạng | `lp-zalo-mcp status` | tài khoản, ứng dụng đã nối, tự chạy hay không |
| Đăng nhập | `lp-zalo-mcp login` | mở trang quản lý để quét QR |
| Đăng xuất, đổi tài khoản | `lp-zalo-mcp logout` (hoặc nút trên trang), rồi `login` | Zalo huỷ phiên; phiên, sổ tin và lịch nhắc trên máy bị xoá. Lần quét mới chỉ xem được tin từ lúc quét |
| Ngừng dùng, giữ phiên | `lp-zalo-mcp uninstall` | dừng cổng, gỡ khỏi mọi ứng dụng; cài lại không phải quét QR |
| Bỏ hẳn | `lp-zalo-mcp uninstall --logout`, rồi `npm uninstall -g lp-zalo-mcp` | xoá thêm thư mục `~/.lp-zalo-mcp` nếu muốn |
| Mất máy | đăng xuất phiên web trong Zalo trên điện thoại | phiên trên máy đó hết dùng được |

Gỡ MCP khỏi một ứng dụng **không** đăng xuất Zalo: cổng vẫn chạy và vẫn nhận tin. Lỗi khi chạy ngầm ghi ở `~/.lp-zalo-mcp/gateway.log`.

Không muốn cài tự động thì chạy `lp-zalo-mcp start` rồi mở địa chỉ nó in ra (mở được một lần, trong 10 phút). Mới chạy thật trên Windows; phần tự chạy của macOS và Linux chưa thử trên máy thật.

Cổng giữ chỗ của Zalo trên **trình duyệt**, tách với điện thoại và Zalo Desktop. Khi cổng đang chạy, đừng mở `chat.zalo.me` bằng tài khoản đó: bên mở sau sẽ ngắt bên mở trước. Nếu bị ngắt, cổng dừng lại chứ không giành lại phiên.

## Tạo khoá cho từng nơi dùng

Một người dùng trên một máy không cần phần này: `setup` và trang quản lý đã đủ. Phần này dành cho chương trình riêng, máy khác, hoặc khi cần mức `admin`.

```bash
lp-zalo-mcp key add --name claude --level read
lp-zalo-mcp key add --name bot-cua-toi --level read,send --threads 123456789 --days 30
lp-zalo-mcp key list
lp-zalo-mcp key revoke <id>
```

| Mức | Làm được |
|---|---|
| `read` (48 hàm) | đọc tin, tin cũ của nhóm, thành viên, bạn bè, bình chọn, tệp, ghi chú, cài đặt |
| `send` (43) | gửi tin, tệp, video, thoại, cảm xúc, bình chọn; đặt lịch gửi và nhắc hẹn; thu hồi tin của mình; ghim, tắt thông báo, lưu trữ, gắn nhãn; xem trước và kiểm link |
| `admin` (51) | thêm hoặc mời người ra, cài đặt nhóm, link mời, chặn, kết bạn, hồ sơ, trả lời tự động, cửa hàng, tìm theo số điện thoại, xem thiết bị và sổ kiểm |
| `danger` (11) | việc **không hoàn tác được**: giải tán, rời, chuyển trưởng nhóm, nâng thành cộng đồng, huỷ kết bạn, xoá hội thoại, xoá tin thành viên cho cả nhóm, đặt tin tự xoá, xoá danh mục, sản phẩm, ảnh đại diện |
| `owner` | ghép và gỡ tài khoản |

Các mức không bao gồm nhau: cần cả đọc lẫn gửi thì khai `read,send`. `--threads` giới hạn khoá trong vài hội thoại. Khoá chỉ hiện một lần; trên đĩa chỉ có mã băm.

## Nối vào agent

`setup` đã nối các ứng dụng nó tìm thấy. Với ứng dụng khác trên cùng máy, khai lệnh `lp-zalo-mcp mcp`; lệnh này tự đọc cổng và khoá của `setup`. Phần dưới dành cho khi tự nối bằng tay.

Đặt khoá vào biến môi trường `LP_ZALO_KEY` trước, đừng dán thẳng vào tệp cấu hình.

**Claude Code**
```bash
claude mcp add --transport http zalo http://127.0.0.1:4930/mcp --header "Authorization: Bearer $LP_ZALO_KEY"
```
Lệnh này ghi giá trị khoá vào cấu hình của Claude. Muốn tránh, dùng cách stdio bên dưới.

**Codex**
```bash
codex mcp add zalo --url http://127.0.0.1:4930/mcp --bearer-token-env-var LP_ZALO_KEY
```

**Hermes** (`~/.hermes/config.yaml`)
```yaml
mcp_servers:
  zalo:
    url: http://127.0.0.1:4930/mcp
    headers:
      Authorization: "Bearer ${LP_ZALO_KEY}"
```

**Chương trình chỉ hỗ trợ stdio**: chạy lệnh `lp-zalo-mcp mcp` với `LP_ZALO_URL` và `LP_ZALO_KEY`, hoặc `LP_ZALO_KEY_FILE` trỏ tới tệp chứa khoá để khoá không nằm trong cấu hình. Lệnh này chỉ nối tới cổng đang chạy, không mở thêm phiên Zalo, nên nhiều agent dùng chung một tài khoản được.

## REST

```bash
curl -H "Authorization: Bearer $LP_ZALO_KEY" http://127.0.0.1:4930/v1/groups
curl -X POST -H "Authorization: Bearer $LP_ZALO_KEY" -H "Content-Type: application/json" \
  -d '{"threadType":"user","text":"Xin chào"}' http://127.0.0.1:4930/v1/threads/<threadId>/messages
```

| Phương thức | Nghĩa |
|---|---|
| `GET` | đọc |
| `POST` | tạo mới (tin, tệp, nhóm, bình chọn, ghi chú) |
| `PUT` | đặt trạng thái (cảm xúc, bỏ phiếu, phó nhóm, chặn) |
| `PATCH` | sửa một phần (tên nhóm, cài đặt, ghi chú) |
| `DELETE` | xoá, thu hồi, bỏ chặn |

`GET /v1/functions` trả các hàm khoá đang dùng được; `GET /v1/openapi.json` trả tài liệu OpenAPI. Lỗi luôn có dạng `{"error":{"code","message"}}`. Hàm quản lý có thay đổi dữ liệu đòi `confirm: true`. Hàm `danger` trên nhóm, người, hội thoại, danh mục và sản phẩm còn đòi `expectedName`: khác tên thật thì cổng không làm gì.

### Thu hồi tin theo khoảng thời gian

```bash
T=http://127.0.0.1:4930/v1/threads/<threadId>
curl -H "Authorization: Bearer $LP_ZALO_KEY" "$T/sent-messages?from=2026-12-24T15:40&to=2026-12-24T16:00"
curl -X POST -H "Authorization: Bearer $LP_ZALO_KEY" -H "Content-Type: application/json" \
  -d '{"from":"2026-12-24T15:40","to":"2026-12-24T16:00","expectedCount":2,"confirm":true}' "$T/recalls"
```

Lệnh đầu để xem trước. `expectedCount` là số tin vừa thấy: khác số thật thì cổng không thu hồi tin nào. Mỗi lần tối đa 20 tin, chỉ tin do chính tài khoản gửi. Giờ không ghi múi giờ là giờ Việt Nam. Zalo có thể từ chối tin quá cũ; những tin đó nằm trong `failed`.

## Giới hạn

- Tin nhắn cổng nhận được giữ trong bộ nhớ, tối đa 500 tin mỗi hội thoại. Mỗi lần nối lại, bản cài độc lập xin Zalo gửi lại tin gần đây, nên khởi động lại không mất sổ. Zalo chỉ cho một thiết bị xem tin từ **lần đăng nhập đầu tiên trên thiết bị đó**: ghép QR xong thì chưa có tin cũ, cả nhóm lẫn chat riêng. Trích dẫn, thả cảm xúc và chuyển tiếp chỉ làm được với tin cổng đã thấy. Với nhóm, `list_group_history` lấy được tin cũ từ máy chủ Zalo và đưa vào sổ này. Chat riêng không có hàm tương tự. Riêng khoá thu hồi của tin mình gửi được giữ 30 ngày trong `sent.jsonl`, không kèm nội dung, nên khởi động lại vẫn thu hồi được.
- Lệnh ghi chạy lần lượt, cách nhau 1–3 giây, tối đa 15 lệnh mỗi phút và 5 lệnh chờ.
- Gửi tệp: tối đa 25 MB, bằng base64 hoặc đặt sẵn trong thư mục `outbox`. Cổng không nhận đường dẫn tuỳ ý.
- Số điện thoại không được trả ra, kể cả khi tìm người theo số.
- Cố ý không có: lấy cookie, đăng xuất qua khoá của agent, gọi API tuỳ ý, tài khoản và thẻ ngân hàng, mã PIN chat ẩn, đồng bộ lịch sử qua điện thoại. `test/more.test.js` ghi đủ danh sách hàm zca-js không bọc kèm lý do.

## An toàn

Cổng chỉ nghe ở `127.0.0.1`, nên máy khác trong mạng không vào được. Trong máy, mọi yêu cầu đều phải có khoá.

| Tình huống | Cổng xử lý |
|---|---|
| Máy khác trong LAN, Wi-Fi, Tailscale gọi vào | không kết nối được |
| Gọi mà thiếu khoá hoặc sai khoá | 401; sai 10 lần thì khoá 5 phút |
| Trang web lạ trong trình duyệt gọi vào cổng | 403, vì khác nguồn hoặc khác tên máy |
| Agent tự cấp quyền gửi | 403 với khoá của nó; gọi `allow_sending` thì bạn phải bấm đồng ý |
| Agent tự khai là bạn đã đồng ý xoá hoặc thu hồi | nối bằng `setup` thì vẫn hỏi bạn, câu trả lời của bạn mới tính. HTTP và REST thì cổng không phân biệt được |
| Chương trình khác xem dòng lệnh mở trình duyệt | chỉ thấy mã mở trang, dùng một lần, hết hạn sau 60 giây; không thấy khoá chủ |
| Đọc tệp khoá | chỉ tài khoản Windows, macOS hoặc Linux của bạn và quản trị viên của máy |

Ba điều cổng **không** chặn được:

- **Tin agent đọc sẽ đi tới nhà cung cấp AI** của ứng dụng đó (Anthropic, OpenAI, Google…), như mọi thứ khác bạn đưa cho nó xem. Cổng chỉ nói chuyện với Zalo, không gửi tin đi đâu khác.
- **Chương trình chạy dưới tài khoản máy của bạn** đọc được thư mục `~/.lp-zalo-mcp`, kể cả khoá chủ và phiên Zalo. Agent có quyền chạy lệnh cũng vậy, nên quyền gửi là rào chống nhầm, không phải tường chống phần mềm độc hại.
- **Ai có `session.json` là vào được tài khoản Zalo.** Đừng chép, gửi hay sao lưu tệp này lên mạng. Nghi bị lộ thì `lp-zalo-mcp logout` hoặc đăng xuất phiên web trên điện thoại.

Lệnh ghi được lưu ở `audit.jsonl`, không kèm nội dung tin. Lịch nhắc thì phải giữ nội dung, ở `schedules.json`.

Muốn dùng từ máy khác, đi qua mạng riêng (Tailscale, SSH) và HTTPS, đừng mở thẳng ra Internet. Vào bằng tên máy thì khai tên đó trong `LP_ZALO_HOSTS`. Cách gọn nhất là chạy stdio qua SSH, khoá không rời máy chủ:

```json
{ "command": "ssh", "args": ["user@may-chu", "LP_ZALO_KEY=$(cat ~/zalo.key) lp-zalo-mcp mcp"] }
```

## Giấy phép

MIT, xem `LICENSE`. Giấy phép của các thư viện đi kèm ở `NOTICE.md`. Dữ liệu của cổng nằm ở `~/.lp-zalo-mcp`, đổi bằng `LP_ZALO_HOME`.
