# lp-zalo-mcp

[![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-3E8914)](https://nodejs.org)
[![MCP stdio và HTTP](https://img.shields.io/badge/MCP-stdio%20%C2%B7%20HTTP-0B4FD9)](#-tích-hợp-ai-agent-mcp)
[![REST OpenAPI 3.1](https://img.shields.io/badge/REST-OpenAPI%203.1-0B4FD9)](#rest)
[![153 hàm Zalo](https://img.shields.io/badge/Zalo-153%20h%C3%A0m-5B9BF5)](CHUC-NANG.md)
[![zca-js 2.4.0](https://img.shields.io/badge/zca--js-2.4.0-5C6795)](https://github.com/RFS-ADRENO/zca-js)
[![Windows, Linux](https://img.shields.io/badge/ch%E1%BA%A1y%20tr%C3%AAn-Windows%20%C2%B7%20Linux-5C6795)](#cài-đặt)
[![Giấy phép MIT](https://img.shields.io/badge/gi%E1%BA%A5y%20ph%C3%A9p-MIT-0A2540)](LICENSE)

Cho Claude, Codex, VS Code, Cursor, Hermes hoặc chương trình của bạn dùng tài khoản Zalo cá nhân của bạn: đọc và tóm tắt tin, gửi tin, @nhắc tên, đặt lịch nhắc việc, quản lý nhóm, tệp, bình chọn. Ghép tài khoản bằng mã QR. Cùng một bộ 153 hàm được mở ra theo hai chuẩn: MCP (`/mcp`) và REST (`/v1/...`).

> **Đọc trước khi dùng.** Gói này chạy trên [zca-js](https://github.com/RFS-ADRENO/zca-js), một API **không chính thức**. Zalo có thể khoá tài khoản. Hãy dùng tài khoản phụ, gửi ít và đều.

**[Cài đặt](#cài-đặt)** · **[Đăng nhập](#đăng-nhập-zalo)** · **[Cách sử dụng](#cách-sử-dụng)** · **[Tích hợp AI Agent](#-tích-hợp-ai-agent-mcp)** · **[Kiến trúc](#kiến-trúc)** · **[Công nghệ](#công-nghệ)** · **[Cập nhật và gỡ](#quản-lý-và-cập-nhật)** · **[REST](#rest)** · **[An toàn](#an-toàn)**

Hướng dẫn từng bước có hình: [docs/HUONG-DAN.pdf](docs/HUONG-DAN.pdf). Danh sách đủ 153 hàm: [CHUC-NANG.md](CHUC-NANG.md).

## Cài đặt

Cần Node.js 22 trở lên, không cần Git.

```bash
npm install -g https://github.com/Long0308/lp-zalo-mcp/archive/refs/tags/v0.5.1.tar.gz
lp-zalo-mcp setup
```

PowerShell báo "running scripts is disabled" thì gõ `npm.cmd` và `lp-zalo-mcp.cmd`.

Mỗi người chạy hai lệnh này **trên máy của mình** và quét QR bằng **tài khoản của mình**. Cổng, khoá và phiên Zalo nằm trong thư mục người dùng đó, không dùng chung với ai. `setup` không cần quyền quản trị và làm các việc sau:

1. Chọn cổng trống từ 4930, bật cổng và cho tự chạy mỗi khi đăng nhập máy.
2. Tạo một khoá **chỉ đọc**, hạn 365 ngày.
3. Nối vào các ứng dụng AI tìm thấy trên máy và chép skill cho chúng ([bảng bên dưới](#-tích-hợp-ai-agent-mcp)). Tệp cấu hình được sao lưu thành `.bak-lp-zalo-mcp` trước khi sửa. Tên `zalo` đã thuộc máy chủ khác thì giữ nguyên mục đó; đặt tên khác bằng `--mcp-name`.
4. Mở trang quản lý trong trình duyệt để quét QR.

| Hệ điều hành | Tự chạy bằng | Đã thử |
|---|---|---|
| Windows | thư mục Startup | trên máy thật |
| Linux | systemd của người dùng; không có systemd thì khởi động lại máy phải chạy lại `setup` | trong Docker, không có systemd |
| macOS | LaunchAgent | chưa |

## Đăng nhập Zalo

1. Trên trang quản lý, bấm **Lấy mã QR**. Trang không tự mở thì chạy `lp-zalo-mcp login`.
2. Mở Zalo trên điện thoại, quét mã, rồi bấm xác nhận trên điện thoại.
3. Trang hiện **Đang đăng nhập** kèm tên bạn. Mở lại ứng dụng AI để dùng.

![Mã QR đăng nhập trên trang quản lý](docs/trang-qr.png)

Cổng không hỏi mật khẩu hay OTP. Phiên được giữ trong `~/.lp-zalo-mcp`, nên khởi động lại máy không phải quét lại.

Cổng giữ chỗ của Zalo trên **trình duyệt**, tách với điện thoại và Zalo Desktop. Khi cổng đang chạy, đừng mở `chat.zalo.me` bằng tài khoản đó: bên mở sau sẽ ngắt bên mở trước. Nếu bị ngắt, cổng dừng lại chứ không giành lại phiên.

## Cách sử dụng

Nói với AI bằng lời thường. Không cần nhớ tên hàm.

| Muốn | Nói |
|---|---|
| Tóm tắt | "Tóm tắt nhóm Dự án từ sáng tới giờ, ai đang chờ tôi trả lời?" |
| Tìm | "Ai trong nhóm Dự án gửi bản vẽ tầng 3, lúc nào?" |
| Gửi và gắn tên | "Gửi vào nhóm Dự án: @An nộp báo cáo giúp nhé." |
| Gửi tệp | "Gửi tệp bao-cao.pdf vào nhóm Dự án." |
| Nhắc định kỳ | "16:30 thứ Hai đến thứ Sáu, nhắc @An trong nhóm Dự án nộp báo cáo ngày." |
| Bình chọn | "Tạo bình chọn trong nhóm Dự án: họp thứ Tư hay thứ Năm?" |
| Thu hồi | "Thu hồi các tin tôi vừa gửi nhầm từ 15:40 tới 16:00." |
| Kiểm bảo mật | "Cài đặt nhóm Dự án có chỗ nào hở không?" |

### Cho phép gửi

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

### Nhắc việc

Có hai kiểu nhắc:

| | Lịch gửi tin (`create_schedule`) | Nhắc hẹn của Zalo (`create_reminder`) |
|---|---|---|
| Ai gửi | cổng gửi một tin thường từ tài khoản của bạn | Zalo tự báo cho mọi người trong hội thoại |
| @nhắc tên | được | không |
| Máy tắt | bỏ lượt đó (trễ quá 15 phút thì không gửi bù) | vẫn chạy |
| Lặp lại | mỗi ngày hoặc các thứ đã chọn, giờ Việt Nam | mỗi ngày, tuần, tháng |

Lịch dùng quyền của khoá đã đặt nó: bỏ quyền gửi, thu hồi khoá hoặc đăng xuất thì lịch ngừng gửi. Tối đa 50 lịch.

## 🤖 Tích hợp AI Agent (MCP)

`setup` tự nối các ứng dụng dưới đây khi tìm thấy trên máy. Bạn chỉ cần mở lại ứng dụng. Mọi ứng dụng dùng chung một cổng, một phiên Zalo.

| Ứng dụng | MCP được ghi vào | Skill được chép vào |
|---|---|---|
| Claude Code | `~/.claude.json` | `~/.claude/skills/lp-zalo-mcp` |
| Claude Desktop | `claude_desktop_config.json` | tải lên bằng tay, xem [bên dưới](#claude-desktop) |
| Codex | `~/.codex/config.toml` | `~/.codex/skills/lp-zalo-mcp` |
| VS Code (Copilot) | `mcp.json` của người dùng | `~/.copilot/skills/lp-zalo-mcp` |
| Cursor | `~/.cursor/mcp.json` | `~/.cursor/skills/lp-zalo-mcp` |
| Gemini CLI | `~/.gemini/settings.json` | `~/.gemini/skills/lp-zalo-mcp` |
| Antigravity | `~/.gemini/config/mcp_config.json` | `~/.gemini/antigravity/skills/lp-zalo-mcp` |
| OpenCode | `~/.config/opencode/opencode.json` | `~/.config/opencode/skills/lp-zalo-mcp` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` | `~/.codeium/windsurf/skills/lp-zalo-mcp` |
| Hermes | `config.yaml` của Hermes | `skills/lp-zalo-mcp` của Hermes; **không tự nối**, xem [bên dưới](#hermes) |

MCP cho AI công cụ để làm việc với Zalo. Skill dạy nó dùng cho đúng: hỏi trước khi gửi, tìm đúng nhóm, chọn đúng kiểu nhắc. Không có skill thì công cụ vẫn chạy.

Cài thêm ứng dụng sau này thì chạy lại `lp-zalo-mcp setup`, hoặc mở trang quản lý và bấm **Nối**.

### Claude Code

Đã được `setup` nối cho mọi dự án. Trong phiên đang mở, gõ `/mcp` để kết nối lại.

Muốn khai bằng tay:

```bash
claude mcp add -s user zalo -- lp-zalo-mcp mcp          # macOS, Linux
claude mcp add -s user zalo -- cmd /c lp-zalo-mcp mcp   # Windows
```

Muốn khai cho riêng một dự án thì đặt tệp `.mcp.json` ở gốc dự án. Trên Windows:

```json
{ "mcpServers": { "zalo": { "command": "cmd", "args": ["/c", "lp-zalo-mcp", "mcp"] } } }
```

Trên macOS và Linux:

```json
{ "mcpServers": { "zalo": { "command": "lp-zalo-mcp", "args": ["mcp"] } } }
```

Tệp này không chứa khoá nên đưa vào Git được. Mỗi người trong nhóm vẫn tự cài và dùng Zalo của mình.

### Claude Desktop

**Phần MCP** do `setup` nối. Thoát hẳn Claude Desktop rồi mở lại.

**Phần skill** phải tải lên bằng tay, một lần:

1. Tải [lp-zalo-mcp-skill.zip](https://github.com/Long0308/lp-zalo-mcp/raw/main/docs/lp-zalo-mcp-skill.zip), không cần giải nén.
2. Trong Claude, mở **Settings → Capabilities**, bật **Code execution and file creation**.
3. Mở **Plugins → Add → Upload plugin** và chọn tệp ZIP. Bản Claude cũ hơn: **Customize → Skills → + → Create skill → Upload a skill**.

Skill tải lên gắn với tài khoản Claude của bạn. Công cụ Zalo thì chỉ có trên máy đã cài, nên Claude trên web và điện thoại không dùng được Zalo qua gói này.

### Codex

Đã được `setup` nối. Muốn khai bằng tay:

```bash
codex mcp add zalo -- lp-zalo-mcp mcp          # macOS, Linux
codex mcp add zalo -- cmd /c lp-zalo-mcp mcp   # Windows
```

### Hermes

Hermes nối được, nhưng `setup` cố ý không tự nối: Hermes trò chuyện với người khác qua Telegram, WhatsApp…, nên nối rồi thì **ai nhắn được cho Hermes cũng hỏi được tin Zalo của bạn**. Giới hạn người được nhắn cho Hermes trước, rồi chạy `lp-zalo-mcp open` và bấm **Nối** ở dòng Hermes. Trang ghi mục này vào `config.yaml` (giữ nguyên ghi chú, có sao lưu) và chép skill. Khởi động lại Hermes để nhận.

Đây là đường một chiều: Hermes đọc và gửi Zalo khi được yêu cầu. Gói này chưa có bộ chuyển để người khác nhắn Zalo rồi Hermes tự trả lời.

### Ứng dụng khác

Ứng dụng nào nhận MCP kiểu stdio thì khai lệnh `lp-zalo-mcp mcp`; lệnh tự đọc cổng và khoá của `setup`. Trên Windows, ứng dụng không chạy được tệp `.cmd` thì khai `cmd` với tham số `/c lp-zalo-mcp mcp` như ở trên.

Ứng dụng chỉ nhận MCP qua HTTP thì dùng `http://127.0.0.1:4930/mcp` với một [khoá riêng](#tạo-khoá-cho-từng-nơi-dùng) trong header `Authorization: Bearer …`. Đường này không có hộp hỏi trên trang quản lý, nên chỉ cấp mức `read` cho agent bạn chưa tin:

```bash
codex mcp add zalo --url http://127.0.0.1:4930/mcp --bearer-token-env-var LP_ZALO_KEY
```

## Kiến trúc

```mermaid
flowchart TB
  subgraph PC["Máy của bạn"]
    direction TB
    A["Claude Code · Claude Desktop · Codex<br/>VS Code · Cursor · Windsurf<br/>Gemini CLI · Antigravity · OpenCode · Hermes"]
    B["Chương trình của bạn"]
    W["Trang quản lý<br/>QR · quyền gửi · ứng dụng · lịch"]
    M["lp-zalo-mcp mcp<br/>(stdio, mỗi ứng dụng một tiến trình)"]
    subgraph G["Cổng 127.0.0.1:4930, chạy một bản duy nhất"]
      direction TB
      K["Kiểm khoá, mức quyền, hội thoại được phép"]
      H["Hỏi chủ tài khoản<br/>khi xin quyền, xoá, thu hồi"]
      Q["Xếp hàng lệnh ghi · sổ tin · lịch nhắc"]
      Z["zca-js: một phiên Zalo"]
      K --> H --> Q --> Z
    end
    A -->|MCP| M
    M -->|HTTP nội bộ| K
    B -->|REST /v1 hoặc MCP /mcp| K
    W <--> G
  end
  P["Zalo trên điện thoại"] -.->|quét QR một lần| W
  Z <--> S["Máy chủ Zalo"]

  classDef app fill:#F7FAFD,stroke:#5B9BF5,color:#0A2540
  classDef core fill:#FFFFFF,stroke:#0B4FD9,color:#0A2540
  classDef out fill:#FFFFFF,stroke:#5C6795,color:#0A2540
  class A,B,W,M app
  class K,H,Q,Z core
  class P,S out
```

- **Một phiên, nhiều agent.** Zalo chỉ cho một phiên web mỗi tài khoản. Cổng giữ phiên đó, các ứng dụng nối vào cổng chứ không tự đăng nhập.
- **Một sổ hàm.** REST, OpenAPI, công cụ MCP và `CHUC-NANG.md` đều sinh ra từ `src/functions.js` và `src/functions-more.js`, nên không lệch nhau.
- **Agent không tự duyệt cho mình.** Câu hỏi đi từ cổng tới bạn, câu trả lời đi thẳng về cổng.
- **Không có máy chủ trung gian.** Cổng chỉ nói chuyện với Zalo. Gói này không gửi dữ liệu về cho tác giả.

| Tệp trong `src/` | Vai trò |
|---|---|
| `server.js`, `openapi.js` | HTTP: REST, MCP qua HTTP, trang quản lý |
| `mcp.js`, `consent.js` | công cụ MCP, câu hỏi xin đồng ý |
| `core.js`, `keys.js`, `validate.js` | kiểm quyền, kiểm tham số, xếp hàng lệnh ghi, lọc số điện thoại |
| `functions.js`, `functions-more.js` | 153 hàm Zalo |
| `session.js`, `store.js`, `sent.js` | phiên Zalo, sổ tin trong bộ nhớ, khoá thu hồi |
| `schedules.js` | lịch gửi tin |
| `setup.js`, `agents.js` | cài đặt, tự chạy, nối các ứng dụng AI |
| `embed.js` | nhúng vào ứng dụng Node.js đã có sẵn phiên zca-js |

## Công nghệ

| Phần | Dùng | Ghi chú |
|---|---|---|
| Nền | Node.js 22+, JavaScript (ES modules) | không có bước build |
| Zalo | [zca-js](https://github.com/RFS-ADRENO/zca-js) 2.4.0 | API không chính thức, giấy phép MIT |
| MCP | [@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk) 1.32.3 | stdio và Streamable HTTP; hộp hỏi dùng *elicitation* |
| REST | `node:http`, OpenAPI 3.1 | không dùng framework |
| Trang quản lý | một tệp HTML | không tải gì từ bên ngoài |
| Lưu trữ | tệp JSON trong `~/.lp-zalo-mcp` | không cần cơ sở dữ liệu; khoá lưu dạng SHA-256 |
| Kiểm thử | `node --test` | không cần tài khoản Zalo thật |

Chỉ có hai phụ thuộc trực tiếp là zca-js và MCP SDK. Phiên bản của mọi thư viện được khoá trong `npm-shrinkwrap.json`.

## Trang quản lý

`lp-zalo-mcp open` mở trang này. Trang chỉ vào được từ chính máy đó.

![Trang quản lý: tài khoản, quyền gửi, ứng dụng AI, lịch nhắc](docs/trang-quan-ly.png)

| Phần | Làm được |
|---|---|
| Tài khoản | quét QR để đăng nhập, xem đang dùng tài khoản nào, đăng xuất |
| Quyền gửi | chọn nhóm hoặc người mà agent được gửi vào; bỏ quyền có hiệu lực ngay |
| Ứng dụng AI | ứng dụng nào đã nối, skill mới hay cũ; nối, gỡ, cập nhật skill |
| Lịch nhắc | lịch đang chạy, lượt kế, kết quả lượt trước; xoá lịch |

## Quản lý và cập nhật

| Muốn | Lệnh | Sau đó |
|---|---|---|
| Xem tình trạng | `lp-zalo-mcp status` | tài khoản, ứng dụng đã nối, tự chạy hay không |
| Mở trang quản lý | `lp-zalo-mcp open` | trong trình duyệt của máy đó |
| Cập nhật | `npm install -g <địa chỉ bản mới>`, rồi `lp-zalo-mcp setup` | giữ nguyên phiên, quyền gửi, lịch; skill được chép lại |
| Khoá hết hạn (365 ngày) | `lp-zalo-mcp setup` | không phải quét lại QR |
| Đăng xuất, đổi tài khoản | `lp-zalo-mcp logout` (hoặc nút trên trang), rồi `login` | Zalo huỷ phiên; phiên, sổ tin và lịch nhắc trên máy bị xoá. Lần quét mới chỉ xem được tin từ lúc quét |
| Ngừng dùng, giữ phiên | `lp-zalo-mcp uninstall` | dừng cổng, gỡ khỏi mọi ứng dụng; cài lại không phải quét QR |
| Bỏ hẳn | `lp-zalo-mcp uninstall --logout`, rồi `npm uninstall -g lp-zalo-mcp` | xoá thêm thư mục `~/.lp-zalo-mcp` và các thư mục skill nếu muốn |
| Mất máy | đăng xuất phiên web trong Zalo trên điện thoại | phiên trên máy đó hết dùng được |

Địa chỉ của từng bản nằm ở trang [Tags](https://github.com/Long0308/lp-zalo-mcp/tags): bản `vX.Y.Z` là `https://github.com/Long0308/lp-zalo-mcp/archive/refs/tags/vX.Y.Z.tar.gz`. Gói này không có trên npm; gói trùng tên ở nơi khác không phải của dự án này.

Gỡ MCP khỏi một ứng dụng **không** đăng xuất Zalo: cổng vẫn chạy và vẫn nhận tin. Lỗi khi chạy ngầm ghi ở `~/.lp-zalo-mcp/gateway.log`. Không muốn cài tự động thì chạy `lp-zalo-mcp start` rồi mở địa chỉ nó in ra (mở được một lần, trong 10 phút).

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
