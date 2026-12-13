# PJ202 — Research PJ215 Game Atlas + hướng dùng LDPlayer bot (13/12/2026)

Nguồn: https://pj-215-asset-ripper-to-web-editor.replit.app (đăng nhập tài khoản @athena.studio trong browser tích hợp). Đọc các trang: Tổng quan thiết kế (#/), Độ sâu 10 lớp (#/lop), Nguồn & giới hạn (#/nguon), Ma trận (#/ma-tran), trang game Ball Loop + tab Chơi thử. Chưa mở: Danh mục 379, Game kẹt, báo cáo Học/Đổi/Bỏ từng game, file L8 RULES-*.md trên Drive.

## 1. PJ215 là gì
App trích APK (máy Windows của Tiến) → 10 lớp/game, đẩy lên Drive, web đọc web.json. 171 game đã có dữ liệu (379 trong danh mục), 154/171 có cơ chế, 2.225 cơ chế (1.892 do AI đọc luật), 96/148 là Puzzle.
- L6 dữ liệu màn (đọc nhị phân theo dump.cs, 149 đủ), thứ tự chơi chứng minh được ở 133 game, đo độ khó cấu trúc, màn cân cung=cầu.
- L7 tên hàm (Il2CppInspector/Cpp2IL), L8 code giải mã (Ghidra) + AI viết luật ĐIỀU KIỆN→KẾT QUẢ, máy kiểm chéo từng luật trên mọi màn (vd Ball Loop 28/31 cơ chế duyệt).
- L9 Chơi thử: bot trên LDPlayer 9 lấy log, ảnh màn hình, quảng cáo hiện, PlayerPrefs (140 đủ / 15 một phần / 16 không có).
- Báo cáo thiết kế Học/Đổi/Bỏ: 85 game, ~1 USD/game.
- Quy tắc của họ: mọi số AI viết phải có trong file nguồn; chỗ chưa biết ghi "chưa biết".

## 2. Key insight
1. **Bot LDPlayer của PJ215 KHÔNG phải bot chơi giỏi.** Ví dụ Ball Loop: 8 phút, 14 bước, thấy 4 màn hình, tới màn 2, dừng vì hết giờ; "không đọc được trạng thái màn hình từ bộ nhớ lần nào (độ phủ màn hình không đáng tin)". Mục đích bot = chạy thật để bắt log/quảng cáo/PlayerPrefs/cấu hình máy chủ, không phải hiểu gameplay.
2. **Luật + dữ liệu màn lấy từ CODE, không từ nhìn video.** PJ215 đọc luật từ code rồi kiểm chéo với mọi màn. Đây đúng là chỗ PJ202 đang yếu: đọc board/control/queue/flow/target_access từ video bị nhiễu (r46: lệch A/B 8%, t_access 8/11; r47: đúng nhãn người ~88%; ghép base top1 chỉ ~22/35).
3. **Bất biến "cung = cầu" kiểm bằng script** xuất hiện trong gần như mọi báo cáo (Colony Flow, Meow Express, Crowd Pickup, Bus Pack, Category Sort...). Đó là chữ ký cấu trúc đo được, không phụ thuộc theme.
4. **93% tên cơ chế (1.724/1.854) chỉ gặp ở 1 game** → tên cơ chế trong code không so xuyên game được; phải chuẩn hoá về từ vựng riêng (PJ202 đã có vocab v5/breakdown-vocab) rồi mới so.
5. Level curve đo được: số vật/số cơ chế đầu→cuối, nhịp ra mắt cơ chế, nhịp 5/10 màn nhẹ-nặng, màn lặp. Dùng cho mô tả "độ khó/nhịp" trong report thay vì AI đoán.
6. Cách tự kiểm của PJ215 (nhãn Đo/AI/Giải mã/chưa kiểm, kiểm số trong file nguồn) giống triết lý tiền-khoá luật của PJ202.

## 3. Hướng apply vào PJ202 (xếp theo giá trị/chi phí)
A. **Gold từ code cho phía base (ưu tiên 1).** Với game có trong PJ215: lấy thẻ base (board, control, queue, win/lose, flow, target_access) từ L8 RULES + L6 thay vì AI đọc video. Loại nhiễu phía base; đồng thời dùng làm nhãn chuẩn để đo độ lệch của việc đọc video phía target. Việc cần làm trước: đối chiếu tên 53 base + 43 game đo với 171 game PJ215 (grep sơ bộ handoff thấy ít nhất ~10 trùng: Ball Loop, Loop Sort, Crowd Pickup Jam, Card Puzzle 3D, Word Sort, Word Tiles, Pet Sort, Maze Out, Feed The Flock, Hexa Sort; Knit Out/This Is Jam/Blasty Stack/Gecko Out chưa thấy trong 171).
B. **Chữ ký cấu trúc từ level data** (cung=cầu, nhịp mở cơ chế, tăng khối lượng vs luật) làm trường phụ cho thẻ — chỉ khi game nằm trong PJ215; không bắt buộc cho flow weekly (game mới trend thường chưa có APK trích).
C. **Dùng PJ215 làm nguồn Feature cho Ref**: danh sách cơ chế + % màn có cơ chế cho base → gợi ý "Feature" của base (r50 nói Feature/Ref2 cần so bằng mô tả/hình, thẻ 6 trường chưa đủ).
D. Không kéo cả pipeline APK (Windows, Ghidra, ~1 USD/báo cáo, game kẹt PairIP/FairPlay) vào Weekly Report: trần giá/độ trễ không hợp batch tuần.

## 4. LDPlayer cho bot — đọc rule game hay phân tích gameplay/layout board?
Đánh giá theo 3 việc:
| Việc | LDPlayer bot có hợp? | Lý do |
|---|---|---|
| Đọc rule game | **Không**. Rule nên đọc từ code (PJ215 L8) hoặc từ tutorial/clip. | Bot không "hiểu" rule; PJ215 đạt 28/31 cơ chế nhờ code + kiểm chéo màn, không nhờ bot. |
| Phân tích layout board / quay màn hình | **Có, vai phụ**: LDPlayer chạy game thật, chụp/quay từng màn ổn định (độ phân giải cố định 900×1600 như PJ215), thay cho clip YouTube chất lượng không đều; nạp lại đúng màn 1–N. | Giảm nhiễu đầu vào cho bước "đọc nhiều màn + limit/win/lose" (r46 thấy màn thua chỉ 2/12). |
| Chơi tự động để thu gameplay | **Chỉ khi có tín hiệu thắng/thua**. Bot PJ215 hiện 14 bước/màn 2; muốn chơi thật phải có state hoặc vision-policy. | Không đọc được state từ memory; game Unity IL2CPP/anti-cheat khác nhau. |
Đề xuất thử (nhỏ, có tiền-khoá): (1) 10 game đã có nhãn người, chạy LDPlayer quay màn 1–5 + màn thua có chủ đích (bot cố tình bấm sai/hết lượt) → so với clip hiện tại về tỉ lệ thấy được màn thua (hiện 2/12) và độ lệch A/B; (2) nếu thấy màn thua tăng và t_access ổn → mới tính tích hợp. Không dùng bot để "đọc rule".
Rủi ro: Windows/LDPlayer chạy trên máy Tiến (không phải site Signal Playtest/Replit); game có PairIP/FairPlay/khoá vùng không chạy; cost/ thời gian mỗi game 8+ phút; phải hỏi Tiến về quyền dùng và việc đưa vào quy trình.

## 5. Chưa kiểm / cần hỏi
- Chưa mở RULES-*.md và báo cáo Học/Đổi/Bỏ → chưa biết định dạng luật có map được sang 6–8 trường thẻ PJ202 không.
- Overlap tên mới là grep sơ bộ.
- Chưa biết ai có quyền chạy lại bot/APK theo yêu cầu cho game mới (máy Tiến).

## 6. Sửa số overlap (13/12, đối chiếu package id)
So 158 package Android trong `audit-data/base_store_ids_2026-11-03.txt` (258 id: 159 Android + 99 iOS) với 171 game PJ215: **chỉ 7 trùng** — Loop Sort, Feed The Flock, mytype, Hexa Sort, Crowd Pickup Jam, Ball Loop, Word Card Sort: Solitaire. (Con số "~10" ở §3.A là grep tên trong handoff, không chính xác.) ~38% id store của PJ202 là iOS. Hệ quả: dùng PJ215 như hiện có thì gold từ code phủ ~3%; muốn thử phải chạy trích APK cho game PJ202 (xem test plan trong chat 13/12).
