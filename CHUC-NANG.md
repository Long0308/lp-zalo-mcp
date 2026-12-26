# Chức năng của lp-zalo-mcp

155 hàm. Tên hàm là tên công cụ MCP; cột REST là đường gọi tương ứng. Tệp này sinh tự động từ mã nguồn, đừng sửa tay.

Tham số có dấu `*` là bắt buộc. Cách cài và cách nối xem [README](README.md).

## Đọc (`read`, 50 hàm)

Không thay đổi gì. Khoá của agent có sẵn mức này.

| Hàm | Việc | Tham số | REST |
|---|---|---|---|
| `get_account` | Tài khoản Zalo đang ghép với cổng | không có | `GET /v1/account` |
| `list_friends` | Danh sách bạn bè | q, limit | `GET /v1/friends` |
| `get_user` | Hồ sơ công khai của một người | userId* | `GET /v1/users/{userId}` |
| `list_threads` | Các hội thoại đã có tin, mới nhất trước | limit | `GET /v1/threads` |
| `list_messages` | Tin của một nhóm hoặc chat riêng, mới nhất trước. Lọc theo chữ và khoảng thời gian | threadId*, q, limit, from, to | `GET /v1/threads/{threadId}/messages` |
| `search_messages` | Tìm tin trong mọi hội thoại được đọc, mới nhất trước. Gõ không dấu cũng ra tin có dấu | q*, threadId, senderId, from, to, limit | `GET /v1/messages` |
| `list_attachments` | Tệp, ảnh và link trong một hội thoại | threadId*, kind, q, limit | `GET /v1/threads/{threadId}/attachments` |
| `view_image` | Xem ảnh trong một tin. Dùng khi tin có attachment.kind là image và cần biết ảnh có gì | threadId*, msgId* | `GET /v1/threads/{threadId}/messages/{msgId}/image` |
| `list_sent_messages` | Tin do tài khoản này gửi trong một khoảng thời gian, còn khoá thu hồi. Gọi trước recall_messages để xem trước | threadId*, from*, to*, q | `GET /v1/threads/{threadId}/sent-messages` |
| `list_events` | Cảm xúc, thu hồi và thay đổi nhóm vừa xảy ra | threadId*, limit | `GET /v1/threads/{threadId}/events` |
| `list_documents` | Tệp, ảnh, link trong My Documents | kind, q, limit | `GET /v1/documents` |
| `list_reminders` | Nhắc hẹn trong hội thoại | threadId*, threadType, limit | `GET /v1/threads/{threadId}/reminders` |
| `list_schedules` | Các lịch gửi tin của cổng: gửi gì, vào đâu, lượt kế, kết quả lượt trước | threadId | `GET /v1/schedules` |
| `list_groups` | Các nhóm tài khoản đang ở: tên, mã, số người. total là tổng số nhóm; chỉ cần đếm thì đặt limit 1. Chi tiết: get_group | q, limit | `GET /v1/groups` |
| `get_group` | Thông tin và cài đặt một nhóm | groupId* | `GET /v1/groups/{groupId}` |
| `list_group_members` | Thành viên nhóm kèm vai trò | groupId*, q, limit | `GET /v1/groups/{groupId}/members` |
| `list_pending_members` | Người đang chờ duyệt vào nhóm | groupId* | `GET /v1/groups/{groupId}/pending-members` |
| `list_polls` | Bình chọn trong nhóm | groupId*, limit | `GET /v1/groups/{groupId}/polls` |
| `get_poll` | Chi tiết bình chọn, ai chọn gì | groupId*, pollId* | `GET /v1/groups/{groupId}/polls/{pollId}` |
| `list_notes` | Ghi chú trong nhóm | groupId*, limit | `GET /v1/groups/{groupId}/notes` |
| `list_pinned_messages` | Tin đã ghim trong nhóm | groupId*, limit | `GET /v1/groups/{groupId}/pinned-messages` |
| `check_group_security` | Soi điểm yếu trong cài đặt nhóm, không thay đổi gì | groupId* | `GET /v1/groups/{groupId}/security-check` |
| `list_blocked_members` | Người bị chặn khỏi nhóm | groupId*, limit | `GET /v1/groups/{groupId}/blocked-members` |
| `list_group_history` | Tin cũ của nhóm lấy từ máy chủ Zalo, kể cả trước lúc cổng khởi động. Gọi lại với next để lấy trang cũ hơn | groupId*, beforeMsgId, older | `GET /v1/groups/{groupId}/history` |
| `search_stickers` | Tìm sticker, lấy stickerId cho send_sticker | q*, limit | `GET /v1/stickers` |
| `list_sticker_categories` | Các bộ sticker | limit | `GET /v1/sticker-categories` |
| `list_category_stickers` | Sticker trong một bộ | categoryId*, limit | `GET /v1/sticker-categories/{categoryId}/stickers` |
| `search_gifs` | Tìm ảnh động; bỏ trống từ khoá thì trả ảnh thịnh hành | q, limit | `GET /v1/gifs` |
| `list_conversation_states` | Hội thoại đang tắt thông báo, ghim, lưu trữ, đánh dấu chưa đọc, tự xoá tin | không có | `GET /v1/conversation-states` |
| `list_labels` | Nhãn phân loại và các hội thoại mang nhãn | không có | `GET /v1/labels` |
| `get_reminder_responses` | Ai nhận lời, ai từ chối nhắc hẹn của nhóm | groupId*, reminderId* | `GET /v1/groups/{groupId}/reminders/{reminderId}/responses` |
| `find_user_by_username` | Tìm người theo tên tài khoản Zalo (username) | username* | `GET /v1/users` |
| `get_user_avatar` | Ảnh đại diện cỡ lớn | userId* | `GET /v1/users/{userId}/avatar` |
| `get_user_qr` | Ảnh QR kết bạn của một người | userId* | `GET /v1/users/{userId}/qr` |
| `get_business_profile` | Thông tin tài khoản kinh doanh | userId* | `GET /v1/users/{userId}/business` |
| `get_last_seen` | Lần trực tuyến gần nhất, nếu người đó cho xem | userId* | `GET /v1/users/{userId}/last-seen` |
| `list_friend_aliases` | Tên gợi nhớ đã đặt cho bạn bè | q, limit | `GET /v1/friends/aliases` |
| `list_shared_groups` | Nhóm chung với một người bạn | userId* | `GET /v1/friends/{userId}/shared-groups` |
| `list_received_friend_requests` | Lời mời kết bạn đang chờ mình trả lời | không có | `GET /v1/friend-requests` |
| `list_friend_suggestions` | Người Zalo gợi ý kết bạn | không có | `GET /v1/friend-suggestions` |
| `list_sent_friend_requests` | Lời mời kết bạn đã gửi, chưa được trả lời | không có | `GET /v1/sent-friend-requests` |
| `get_friend_status` | Đã là bạn chưa, có lời mời nào đang chờ | userId* | `GET /v1/friend-requests/{userId}` |
| `preview_group_link` | Xem nhóm sau một link mời trước khi vào | link* | `GET /v1/group-links/preview` |
| `list_group_invitations` | Lời mời vào nhóm đang chờ mình trả lời | không có | `GET /v1/group-invitations` |
| `list_quick_messages` | Tin mẫu | q, limit | `GET /v1/quick-messages` |
| `list_auto_replies` | Trả lời tự động đang khai | không có | `GET /v1/auto-replies` |
| `list_catalogs` | Danh mục sản phẩm | không có | `GET /v1/catalogs` |
| `list_products` | Sản phẩm trong danh mục | catalogId*, limit | `GET /v1/catalogs/{catalogId}/products` |
| `get_account_settings` | Cài đặt riêng tư của tài khoản | không có | `GET /v1/account/settings` |
| `list_avatars` | Các ảnh đại diện đã dùng | limit | `GET /v1/account/avatars` |

## Gửi (`send`, 43 hàm)

Gửi và sửa nội dung của chính tài khoản. Chủ máy cấp theo từng hội thoại khi agent xin (`allow_sending`), hoặc trên trang quản lý. Thu hồi và xoá cần `confirm: true`.

| Hàm | Việc | Tham số | REST |
|---|---|---|---|
| `send_message` | Gửi tin chữ, có thể nhắc tên và trích dẫn | threadId*, threadType, text*, mentions, replyToMsgId | `POST /v1/threads/{threadId}/messages` |
| `send_files` | Gửi ảnh hoặc tệp | threadId*, threadType, files*, caption | `POST /v1/threads/{threadId}/files` |
| `send_link` | Gửi link kèm khung xem trước | threadId*, threadType, url*, text | `POST /v1/threads/{threadId}/links` |
| `send_sticker` | Gửi sticker theo từ khoá, hoặc đúng stickerId lấy từ search_stickers | threadId*, threadType, keyword, stickerId | `POST /v1/threads/{threadId}/stickers` |
| `set_reaction` | Thả cảm xúc vào một tin | threadId*, msgId*, icon* | `PUT /v1/threads/{threadId}/messages/{msgId}/reaction` |
| `remove_reaction` | Gỡ cảm xúc đã thả | threadId*, msgId* | `DELETE /v1/threads/{threadId}/messages/{msgId}/reaction` |
| `forward_message` | Chuyển tiếp nội dung chữ của một tin sang hội thoại khác | threadId*, msgId*, toThreadIds*, threadType | `POST /v1/threads/{threadId}/messages/{msgId}/forward` |
| `recall_message` | Thu hồi tin do chính tài khoản này gửi | threadId*, msgId*, confirm* | `DELETE /v1/threads/{threadId}/messages/{msgId}` |
| `recall_messages` | Thu hồi các tin của chính tài khoản này trong một khoảng thời gian, tối đa 20 tin mỗi lần | threadId*, from*, to*, q, expectedCount*, confirm* | `POST /v1/threads/{threadId}/recalls` |
| `add_document_note` | Lưu chữ hoặc link vào My Documents | text* | `POST /v1/documents/messages` |
| `add_document_files` | Lưu tệp vào My Documents | files*, caption | `POST /v1/documents/files` |
| `create_reminder` | Tạo nhắc hẹn của Zalo: Zalo tự báo tới mọi người trong hội thoại, máy tắt vẫn chạy, không gắn tên ai được | threadId*, threadType, title*, startTime*, repeat | `POST /v1/threads/{threadId}/reminders` |
| `delete_reminder` | Xoá nhắc hẹn | threadId*, reminderId*, threadType, confirm* | `DELETE /v1/threads/{threadId}/reminders/{reminderId}` |
| `create_schedule` | Đặt lịch để cổng tự gửi một tin chữ, gắn tên được. Một lần thì khai at; lặp lại thì khai time, kèm weekdays nếu không phải ngày nào cũng gửi. Máy phải bật lúc đó, trễ quá 15 phút thì bỏ lượt | threadId*, threadType, text*, mentions, at, time, weekdays | `POST /v1/threads/{threadId}/schedules` |
| `delete_schedule` | Xoá một lịch gửi tin | threadId*, scheduleId*, confirm* | `DELETE /v1/threads/{threadId}/schedules/{scheduleId}` |
| `create_poll` | Tạo bình chọn | groupId*, question*, options*, multiChoice, allowAddOption, anonymous, expiredTime | `POST /v1/groups/{groupId}/polls` |
| `vote_poll` | Bỏ phiếu bằng tài khoản này | groupId*, pollId*, optionIds* | `PUT /v1/groups/{groupId}/polls/{pollId}/vote` |
| `create_note` | Tạo ghi chú nhóm | groupId*, title*, pin | `POST /v1/groups/{groupId}/notes` |
| `update_note` | Sửa ghi chú nhóm | groupId*, noteId*, title*, pin | `PATCH /v1/groups/{groupId}/notes/{noteId}` |
| `send_video` | Gửi video mp4 phát được trong khung chat | threadId*, threadType, video*, thumbnail*, caption, durationMs, width, height | `POST /v1/threads/{threadId}/videos` |
| `send_voice` | Gửi tin thoại từ tệp âm thanh | threadId*, threadType, audio* | `POST /v1/threads/{threadId}/voices` |
| `send_contact_card` | Gửi danh thiếp Zalo của một người, không kèm số điện thoại | threadId*, threadType, userId* | `POST /v1/threads/{threadId}/contact-cards` |
| `send_typing` | Hiện trạng thái đang soạn tin | threadId*, threadType | `POST /v1/threads/{threadId}/typing` |
| `mark_read` | Báo đã xem các tin gần đây cổng đã nhận | threadId* | `PUT /v1/threads/{threadId}/read` |
| `preview_link` | Tiêu đề và mô tả của một link, do Zalo đọc | url* | `GET /v1/links/preview` |
| `check_link_safety` | Zalo có xếp link này vào loại nguy hiểm không. An toàn theo Zalo vẫn có thể là lừa đảo | url* | `GET /v1/links/safety` |
| `mute_conversation` | Tắt thông báo | threadId*, threadType, minutes | `PUT /v1/threads/{threadId}/mute` |
| `unmute_conversation` | Bật lại thông báo | threadId*, threadType | `DELETE /v1/threads/{threadId}/mute` |
| `pin_conversation` | Ghim hội thoại lên đầu | threadId*, threadType | `PUT /v1/threads/{threadId}/pin` |
| `unpin_conversation` | Bỏ ghim hội thoại | threadId*, threadType | `DELETE /v1/threads/{threadId}/pin` |
| `archive_conversation` | Đưa hội thoại vào lưu trữ | threadId*, threadType | `PUT /v1/threads/{threadId}/archive` |
| `unarchive_conversation` | Đưa hội thoại ra khỏi lưu trữ | threadId*, threadType | `DELETE /v1/threads/{threadId}/archive` |
| `mark_unread` | Đánh dấu chưa đọc | threadId*, threadType | `PUT /v1/threads/{threadId}/unread-mark` |
| `clear_unread_mark` | Bỏ dấu chưa đọc | threadId*, threadType | `DELETE /v1/threads/{threadId}/unread-mark` |
| `set_label` | Gắn nhãn cho hội thoại, thay nhãn cũ | threadId*, threadType, labelId* | `PUT /v1/threads/{threadId}/labels/{labelId}` |
| `remove_label` | Gỡ nhãn khỏi hội thoại | threadId*, threadType, labelId* | `DELETE /v1/threads/{threadId}/labels/{labelId}` |
| `add_poll_options` | Thêm phương án vào bình chọn, giữ nguyên phiếu đã bỏ | groupId*, pollId*, options* | `POST /v1/groups/{groupId}/polls/{pollId}/options` |
| `share_poll` | Đưa bình chọn lên lại khung chat của nhóm | groupId*, pollId* | `POST /v1/groups/{groupId}/polls/{pollId}/shares` |
| `update_reminder` | Sửa nhắc hẹn, phần không nêu được giữ nguyên | threadId*, threadType, reminderId*, title, startTime | `PATCH /v1/threads/{threadId}/reminders/{reminderId}` |
| `set_friend_alias` | Đặt tên gợi nhớ, chỉ mình thấy | userId*, alias* | `PUT /v1/friends/{userId}/alias` |
| `remove_friend_alias` | Bỏ tên gợi nhớ | userId* | `DELETE /v1/friends/{userId}/alias` |
| `create_quick_message` | Thêm tin mẫu | keyword*, text*, image | `POST /v1/quick-messages` |
| `update_quick_message` | Sửa tin mẫu, phần không nêu được giữ nguyên | itemId*, keyword, text, image | `PATCH /v1/quick-messages/{itemId}` |

## Quản lý (`admin`, 51 hàm)

Đụng tới người khác, cài đặt nhóm, hồ sơ. Mỗi lần thay đổi cần `confirm: true`.

| Hàm | Việc | Tham số | REST |
|---|---|---|---|
| `send_friend_request` | Gửi lời mời kết bạn | userId*, message*, confirm* | `POST /v1/friend-requests` |
| `accept_friend_request` | Chấp nhận lời mời kết bạn | userId*, confirm* | `PUT /v1/friend-requests/{userId}` |
| `close_poll` | Khoá bình chọn, không mở lại được | groupId*, pollId*, confirm* | `PUT /v1/groups/{groupId}/polls/{pollId}/closed` |
| `create_group` | Tạo nhóm mới | name*, memberIds*, confirm* | `POST /v1/groups` |
| `rename_group` | Đổi tên nhóm | groupId*, name*, confirm* | `PATCH /v1/groups/{groupId}` |
| `update_group_settings` | Đổi cài đặt nhóm, cài đặt không nêu được giữ nguyên | groupId*, joinAppr, lockSendMsg, lockCreatePost, lockCreatePoll, lockViewMember, enableMsgHistory, confirm* | `PATCH /v1/groups/{groupId}/settings` |
| `add_group_members` | Thêm thành viên | groupId*, memberIds*, confirm* | `POST /v1/groups/{groupId}/members` |
| `remove_group_member` | Mời một người ra khỏi nhóm | groupId*, userId*, confirm* | `DELETE /v1/groups/{groupId}/members/{userId}` |
| `review_pending_members` | Duyệt hoặc từ chối người chờ vào nhóm | groupId*, memberIds*, approve*, confirm* | `POST /v1/groups/{groupId}/pending-members` |
| `add_deputy` | Đặt phó nhóm | groupId*, userId*, confirm* | `PUT /v1/groups/{groupId}/deputies/{userId}` |
| `remove_deputy` | Gỡ phó nhóm | groupId*, userId*, confirm* | `DELETE /v1/groups/{groupId}/deputies/{userId}` |
| `get_group_link` | Xem link mời của nhóm | groupId* | `GET /v1/groups/{groupId}/invite-link` |
| `enable_group_link` | Bật link mời | groupId*, confirm* | `PUT /v1/groups/{groupId}/invite-link` |
| `disable_group_link` | Tắt link mời | groupId*, confirm* | `DELETE /v1/groups/{groupId}/invite-link` |
| `list_devices` | Thiết bị đang đăng nhập tài khoản này, để phát hiện máy lạ | không có | `GET /v1/security/devices` |
| `list_audit_log` | Các lệnh ghi đã chạy qua cổng: khoá nào, hàm nào, vào đâu, kết quả | limit | `GET /v1/security/audit-log` |
| `block_user` | Chặn một người nhắn tới tài khoản này | userId*, confirm* | `PUT /v1/security/blocked-users/{userId}` |
| `unblock_user` | Bỏ chặn một người | userId*, confirm* | `DELETE /v1/security/blocked-users/{userId}` |
| `block_group_member` | Mời ra và chặn vào lại nhóm | groupId*, userId*, confirm* | `PUT /v1/groups/{groupId}/blocked-members/{userId}` |
| `unblock_group_member` | Bỏ chặn, cho phép vào lại nhóm | groupId*, userId*, confirm* | `DELETE /v1/groups/{groupId}/blocked-members/{userId}` |
| `hide_message` | Xoá một tin chỉ ở phía mình, người khác vẫn thấy | threadId*, msgId*, confirm* | `DELETE /v1/threads/{threadId}/messages/{msgId}/copy` |
| `report_conversation` | Báo cáo một người hoặc một nhóm với Zalo | threadId*, threadType, reason*, content, confirm* | `POST /v1/threads/{threadId}/reports` |
| `hide_conversation` | Ẩn hội thoại (mở lại cần mã PIN trên điện thoại) | threadId*, threadType, confirm* | `PUT /v1/threads/{threadId}/hidden` |
| `unhide_conversation` | Bỏ ẩn hội thoại | threadId*, threadType, confirm* | `DELETE /v1/threads/{threadId}/hidden` |
| `list_hidden_conversations` | Hội thoại đang ẩn. Không trả mã PIN | không có | `GET /v1/hidden-conversations` |
| `find_users_by_phone` | Tìm tài khoản Zalo theo số điện thoại người dùng đưa ra. Kết quả theo thứ tự đã gửi, không nhắc lại số | phones*, confirm* | `POST /v1/users/phone-lookups` |
| `hide_timeline_from` | Không cho người này xem nhật ký | userId*, confirm* | `PUT /v1/friends/{userId}/timeline-block` |
| `show_timeline_to` | Cho người này xem lại nhật ký | userId*, confirm* | `DELETE /v1/friends/{userId}/timeline-block` |
| `reject_friend_request` | Từ chối lời mời kết bạn | userId*, confirm* | `DELETE /v1/friend-requests/{userId}` |
| `cancel_friend_request` | Huỷ lời mời kết bạn đã gửi | userId*, confirm* | `DELETE /v1/sent-friend-requests/{userId}` |
| `set_group_avatar` | Đổi ảnh nhóm | groupId*, image*, confirm* | `PUT /v1/groups/{groupId}/avatar` |
| `invite_to_group` | Gửi lời mời vào nhóm cho một người | groupId*, userId*, confirm* | `POST /v1/groups/{groupId}/invitations` |
| `join_group_by_link` | Vào nhóm bằng link mời | link*, confirm* | `POST /v1/group-links/joins` |
| `accept_group_invitation` | Nhận lời vào nhóm | groupId*, confirm* | `PUT /v1/group-invitations/{groupId}` |
| `decline_group_invitation` | Từ chối lời mời vào nhóm | groupId*, blockFuture, confirm* | `DELETE /v1/group-invitations/{groupId}` |
| `delete_quick_message` | Xoá tin mẫu | itemId*, confirm* | `DELETE /v1/quick-messages/{itemId}` |
| `create_auto_reply` | Tạo trả lời tự động: Zalo tự gửi cho người nhắn tới | text*, enabled*, startTime*, endTime*, scope*, userIds, confirm* | `POST /v1/auto-replies` |
| `update_auto_reply` | Sửa trả lời tự động, phần không nêu được giữ nguyên | itemId*, text, enabled, startTime, endTime, scope, userIds, confirm* | `PATCH /v1/auto-replies/{itemId}` |
| `delete_auto_reply` | Xoá trả lời tự động | itemId*, confirm* | `DELETE /v1/auto-replies/{itemId}` |
| `create_catalog` | Tạo danh mục | name*, confirm* | `POST /v1/catalogs` |
| `rename_catalog` | Đổi tên danh mục | catalogId*, name*, confirm* | `PATCH /v1/catalogs/{catalogId}` |
| `set_catalog_feature` | Bật hoặc tắt tính năng cửa hàng | enabled*, confirm* | `PUT /v1/catalog-feature` |
| `create_product` | Thêm sản phẩm | catalogId*, name*, price*, description*, photos, confirm* | `POST /v1/catalogs/{catalogId}/products` |
| `update_product` | Sửa sản phẩm, phần không nêu (kể cả ảnh) được giữ nguyên | catalogId*, productId*, name, price, description, photos, confirm* | `PATCH /v1/catalogs/{catalogId}/products/{productId}` |
| `update_account_setting` | Đổi một cài đặt riêng tư. view_birthday: 0 ẩn, 1 đủ, 2 chỉ ngày tháng · receive_message: 1 mọi người, 2 bạn bè · accept_stranger_call: 2 bạn bè, 3 mọi người, 4 bạn bè và người từng liên hệ · còn lại: 0 tắt, 1 bật | name*, value*, confirm* | `PATCH /v1/account/settings` |
| `set_online_status` | Hiện hoặc tắt trạng thái đang hoạt động | online*, confirm* | `PUT /v1/account/online-status` |
| `set_language` | Đổi ngôn ngữ của tài khoản | language*, confirm* | `PUT /v1/account/language` |
| `update_profile` | Đổi tên, ngày sinh, giới tính. Zalo nhận cả ba một lần nên phải khai đủ | name*, dob*, gender*, confirm* | `PUT /v1/account/profile` |
| `set_bio` | Đổi dòng giới thiệu | bio*, confirm* | `PUT /v1/account/bio` |
| `set_avatar` | Đổi ảnh đại diện | image*, confirm* | `PUT /v1/account/avatar` |
| `reuse_avatar` | Dùng lại một ảnh đại diện cũ | photoId*, confirm* | `POST /v1/account/avatars/{photoId}/uses` |

## Không hoàn tác được (`danger`, 11 hàm)

Cần `confirm: true`, phần lớn cần thêm đúng tên nhóm hoặc người.

| Hàm | Việc | Tham số | REST |
|---|---|---|---|
| `delete_member_message` | Xoá tin của thành viên cho cả nhóm (cần là trưởng/phó nhóm). Tin của mình thì dùng recall_message | groupId*, msgId*, confirm* | `DELETE /v1/groups/{groupId}/messages/{msgId}` |
| `set_auto_delete` | Đặt tin tự xoá cho cả hội thoại, áp dụng với mọi người trong đó | threadId*, threadType, after*, confirm* | `PUT /v1/threads/{threadId}/auto-delete` |
| `delete_catalog` | Xoá danh mục cùng sản phẩm bên trong | catalogId*, expectedName*, confirm* | `DELETE /v1/catalogs/{catalogId}` |
| `delete_product` | Xoá sản phẩm | catalogId*, productId*, expectedName*, confirm* | `DELETE /v1/catalogs/{catalogId}/products/{productId}` |
| `delete_avatar` | Xoá hẳn một ảnh đại diện cũ | photoId*, confirm* | `DELETE /v1/account/avatars/{photoId}` |
| `delete_conversation` | Xoá toàn bộ tin của một hội thoại ở phía mình | threadId*, threadType, expectedName*, confirm* | `DELETE /v1/threads/{threadId}` |
| `remove_friend` | Huỷ kết bạn | userId*, expectedName*, confirm* | `DELETE /v1/friends/{userId}` |
| `leave_group` | Rời nhóm | groupId*, expectedName*, silent, confirm* | `DELETE /v1/groups/{groupId}/membership` |
| `change_group_owner` | Chuyển trưởng nhóm cho người khác. Không tự lấy lại được | groupId*, userId*, expectedName*, confirm* | `PUT /v1/groups/{groupId}/owner` |
| `upgrade_to_community` | Nâng nhóm thành cộng đồng. Không đổi ngược được | groupId*, expectedName*, confirm* | `PUT /v1/groups/{groupId}/community` |
| `disperse_group` | Giải tán nhóm: mọi thành viên mất nhóm, không khôi phục được | groupId*, expectedName*, confirm* | `DELETE /v1/groups/{groupId}` |

## Hỏi người dùng ngay trong ứng dụng AI (5 công cụ, chỉ có ở MCP của bản cài trên máy)

Agent chỉ xin, người dùng tự bấm trong ứng dụng hoặc trên trang quản lý. Mọi hàm có `confirm` ở các bảng trên cũng hỏi như vậy, từng lần một.

| Công cụ | Việc |
|---|---|
| `allow_sending` | Xin người dùng cho gửi tin, tệp, @nhắc tên, nhắc hẹn, ghi chú, bình chọn và đặt lịch trong một nhóm hoặc chat riêng. Người dùng tự bấm đồng ý. Chỉ gọi khi người dùng muốn gửi vào đó |
| `stop_sending` | Bỏ quyền gửi vào một nhóm hoặc chat riêng, vẫn đọc được. Người dùng được hỏi lại, đồng ý thì có hiệu lực ngay |
| `sync_history` | Lấy tin cũ từ điện thoại về máy này, gồm mọi nhóm và chat riêng. Chỉ gọi khi người dùng muốn. Họ được hỏi ở máy tính trước, đồng ý thì Zalo hỏi tiếp trên điện thoại. Gọi lại để xem tiến độ |
| `sign_out` | Xin người dùng cho đăng xuất tài khoản Zalo khỏi máy này. Người dùng tự bấm đồng ý |
| `open_manager` | Mở trang quản lý trên máy người dùng: quét QR đăng nhập, đăng xuất, xem và bỏ quyền đọc, quyền gửi, ứng dụng đã nối, lịch nhắc |
