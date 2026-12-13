# PJ202 × PJ215 — breakdown 7 game trùng bằng dữ liệu PJ215, so với kết quả PJ202 (13/12/2026)

Cách làm: lấy tab GDD (tổng quan + "Vòng chơi" AI đọc code, máy kiểm tên hàm) và tab Cơ chế (luật + phép kiểm chéo trên mọi màn) của PJ215; Claude tự quy sang các trường thẻ v4 của PJ202. **Không mù, không tiền-khoá** — đây là thăm dò, chưa phải đo. Phía PJ202 lấy từ: `read_cache/base_facts_human_2026-12-03.json` (HungDT), `base_facts_db_2026-12-04.json`, thẻ AI đọc video (`comp_t10v4`/`t10v4b`, `comp_sk31_base`, `comp_r28_baseflow`, `comp_r50a`/`r50b`), slide team (`g582_fixed`), `lib_profiles` (store). Bản sao dữ liệu PJ202 đã gom: ~/pj215cmp/pj202_side.json (trong VM, không lưu lâu).

## Độ phủ
| Game | PJ215 có luật từ code? | PJ202 có gì |
|---|---|---|
| Loop Sort | có (17 cơ chế, 1.299 màn; overview chưa có "Vòng chơi") | base: nhãn HungDT + DB + thẻ AI t10v4 a/b, r28 |
| Ball Loop | có, có "Vòng chơi" | base: nhãn HungDT + DB + AI sk31, r28 |
| Crowd Pickup Jam | có, có "Vòng chơi" (100 màn) | game test: slide team + gold (Ref1 = This Is Jam) + AI r50 a/b |
| Feed The Flock | có, có "Vòng chơi" (40 màn) | chỉ slide team |
| mytype | có, có "Vòng chơi" (33 màn) | chỉ slide team |
| Hexa Sort | có cơ chế (30), nhưng thắng/thua **PJ215 cũng chưa rõ** ("ghi chú không nêu") | chỉ profile store |
| Word Card Sort | **không** — PairIP, tab Cơ chế trống, chỉ có quảng cáo/meta | chỉ slide team |

## So trường thẻ (✓ = khớp PJ215, ✗ = lệch)
### Loop Sort
PJ215: chạm 1 xe → nhóm khối đầu xe sang **xe khác phù hợp** hoặc 1 ô băng chuyền (SlotCount 4–14); thắng khi mọi xe hoàn tất; thua khi băng chuyền đầy / không còn cách / hết giờ.
| Trường | PJ215 (quy) | HungDT | DB | AI t10v4 a=b | AI r28 |
|---|---|---|---|---|---|
| control | tap | tap ✓ | tap ✓ | tap ✓ | tap ✓ |
| take_from / board | nhóm đầu của xe bất kỳ | any ✓ | front-of-the-line ✓ (2 cách nói cùng ý) | stack ✓ | front ✓ |
| queue | băng chuyền có ô | – | conveyor-loop ✓ | loop ✓ | conveyor-loop ✓ |
| t_access | any (xe nào phù hợp) | – | any ✓ | **none ✗** | any ✓ |
| flow | sort (về lại cùng bộ xe) | – | – | sort ✓ | **deliver ✗** |
| lose/limit | queue-full (+ hết giờ, + kẹt) | – | – | queue-full ✓ (thiếu giờ) | – |

### Ball Loop
PJ215 (Vòng chơi): chỉ hạt có **đường thông ra ngoài** mới chạm được → khu chờ → ống chuyền có sức chứa → ống thoát bắt hạt nếu cùng màu **hộp đầu hàng**; thua khi ống đầy mà kẹt màu.
| Trường | PJ215 | HungDT | DB | AI sk31 | AI r28 |
|---|---|---|---|---|---|
| control | tap | tap ✓ | tap ✓ | – | tap ✓ |
| take_from | open-path | open-path ✓ | open-path ✓ | – | **front-of-the-line ✗** |
| queue | ống chuyền sức chứa giới hạn | – | conveyor-loop ✓ | conveyor-loop ✓ | conveyor-loop ✓ |
| t_access | front-of-the-line (hộp đầu hàng) | – | front ✓ | front ✓ | **open-path ✗** |
| lose | ống đầy + không khớp | – | – | – | – |

### Crowd Pickup Jam (chỗ PJ215 giá trị nhất)
PJ215 (Vòng chơi): chạm cột → nhóm 4 người đầu cột ra đường, giữ tay thì ra liên tục; tới cuối đường khớp màu xe đầu làn thì lên, không thì đứng ô chờ; xe đủ 4 thì đi. **Thua khi số nhóm chờ chạm sức chứa HOẶC đồng hồ về 0** (99/100 màn có giờ; đồng hồ chạy từ lần chạm đầu).
| Trường | PJ215 | Slide team | AI r50 a=b |
|---|---|---|---|
| board | front-of-the-line (cột) | ✓ | front-of-the-line ✓ |
| control | tap, giữ = liên tục | "tap and hold" ✓ | hold (≈, thiếu tap) |
| queue | đường cong + ô chờ đếm | "move in a loop" (?) | loop (?) |
| t_access | front-of-the-line | ✓ | ✓ |
| flow | deliver | ✓ | ✓ |
| limit/lose | **space + time** | chỉ space ✗(thiếu) | chỉ time ✗(thiếu) |
| sức chứa xe | 4 | – | AI ghi "10/10" ✗ (có thể khác bản game) |
→ Cả team lẫn AI đều thiếu 1 nửa điều kiện thua; code nói rõ cả hai. Queue "loop" hay "đường một chiều" thì PJ215 chưa đủ chắc (chỉ nói "đường cong ... tới điểm cuối").

### Feed The Flock / mytype (so với slide team)
- Feed The Flock: khung khớp slide team (chạm trứng/bao rơi; bao vào máy xay thành thức ăn; chim ở tổ ăn cùng màu; ăn no bay đi). PJ215 thêm điều kiện slide không có: **trứng chỉ rơi khi còn tổ trống & không bị khoá**, tối đa 6 tổ, chim ăn 296 hạt = 2 bao, thua cần đủ 3 điều kiện (máy xay dừng vì khay đầy + không chim nào bay/ăn + mọi tổ có chim) kéo dài 3 s. Slide team viết thua là "ground is full of food with no matching-colored birds" — gần đúng, thiếu điều kiện tổ đầy.
- mytype: khớp slide (gõ chữ, chữ rơi, đoán hình). PJ215 thêm: **không có trạng thái thua**, gợi ý + bỏ qua màn (từ màn 6 phải xem quảng cáo), từ gần đúng đổi vàng, xoá bỏ chữ cũ nhất. Thẻ PJ202 "limit/lose" sẽ là none — video khó thấy điều này.

### Hexa Sort / Word Card Sort
- Hexa Sort: PJ215 chỉ chắc phần thao tác (kéo chồng từ khay thả vào ô trống, đỉnh cùng màu tự dồn sang ô kề, 10 miếng thì ăn) và "không màn nào giới hạn giờ/lượt"; thắng = mục tiêu (suy ra), thua = **chưa biết**. Profile store PJ202 ghi "thua khi bàn đầy" — PJ215 không xác nhận được.
- Word Card Sort: PJ215 kẹt PairIP → không có gì để so.

## Kết luận
1. Trên 2 base có nhãn người (Loop Sort, Ball Loop): đọc từ code **khớp nhãn HungDT ở mọi trường có nhãn** (control, take_from) và khớp DB ở t_access; các lỗi AI-video lộ rõ: t10v4 t_access=none (Loop Sort), r28 flow=deliver (Loop Sort), r28 take_from/t_access đảo nhau (Ball Loop). Đây đúng nhóm trường mà các vòng r46–r50 chấm hay trượt (t_access, flow).
2. Điểm mạnh riêng: **điều kiện thua/giới hạn** (Crowd Pickup: space+time; mytype: không thua; Loop Sort: thêm hết giờ) — video và slide team hay thiếu.
3. Giới hạn: 1/7 kẹt PairIP; 1/7 (Hexa Sort) luật thua chưa có; tổng quan PJ215 vẫn có câu "chưa kiểm bằng code"; nhãn "queue loop" vs "đường" không suy chắc từ text; nhãn PJ215 → trường PJ202 do Claude quy, chưa ai duyệt.
4. Cỡ mẫu 3 game có số so được → chỉ là tín hiệu, không phải kết quả. Muốn đo thật: tiền-khoá luật quy đổi PJ215→thẻ v4 (bảng ánh xạ cố định), cho 1 agent mù quy đổi, chấm với nhãn HungDT; mở rộng bằng cách nhờ Tiến trích thêm base PJ202 (Knit Out, This Is Jam, Blasty Stack, Gecko Out…).
