# Breakdown chi tiết 1 game (kiểu slide weekly report) + marker
File nhiệm vụ liệt kê từng game xNN: ảnh game im/xNN.jpg (hàng 1: 6 khung rải đều video; hàng 2, 3: hai chuỗi 6 khung liên tiếp cách 0,5 giây), hai dải clip strip/xNN_2.jpg và strip/xNN_3.jpg (mỗi dải là 8 khung liên tiếp của một clip 3,2 giây, trái sang phải, khung n (0-7) ở giây n*0,4, cách nhau vạch xám), thẻ đã đọc của game, và Ref 1 (cha) đã chọn kèm ảnh hàng của cha row/pNN.jpg (khung đầu ảnh tĩnh, 4 khung sau là clip) và thẻ của cha; có thể kèm Ref 2. Ref 1 = "none" thì bỏ phần so sánh, vẫn làm phần còn lại.
Mỗi lượt đọc tối đa 3 ảnh. Làm xong 1 game thì ghi file rồi mới sang game sau. Không đoán tên game, không tra mạng. Chỉ ghi điều THẤY.

Với mỗi game trả:
- clip: 2 hoặc 3 — dải nào thấy rõ gameplay hơn (không quảng cáo, không màn thắng thua, không menu).
- zones: {board:[x,y,w,h], queue:[x,y,w,h] hoặc null, target:[x,y,w,h] hoặc null} trên MỘT khung của dải đã chọn. x,y là góc trên trái, w,h là rộng cao, theo TỈ LỆ 0-1 của riêng một khung (không phải cả dải). Ôm sát từng zone. board = vùng chứa mảnh người chơi bấm. queue = nơi vật chờ hoặc chạy vòng trước khi tới target. target = nơi nhận. Game không có zone đó thì null.
- hl: điểm ăn tiền nhất của game so với Ref 1 (không có Ref 1 thì so với game puzzle thường thấy). {text: 1 câu tiếng Việt tối đa 14 từ, kind: "mech"|"vis", label: nhãn 2-4 từ tiếng Việt, show: "yes"|"part"|"no", box: [[khung,x,y,w,h],...] ít nhất 2 khung nếu show khác "no", box đi theo hiệu ứng, ôm sát}.
- breakdown: so với Ref 1 theo 5 dòng của slide, mỗi dòng {same: true|false, note: tối đa 10 từ tiếng Anh, giọng slide}: control, mechanic, board, theme, queue_target. Ref 1 none thì same=false hết và note tả chính game.
- feature: 0-3 cụm tiếng Anh ngắn, phần game có thêm ngoài Ref 1 và Ref 2 (vd "hidden box", "key and lock", "frozen item").
- ref2_ok: nếu file nhiệm vụ có Ref 2: "yes"|"no"|"unsure" — game có thật sự mượn zone đó không, nhìn hình; kèm ref2_note tối đa 10 từ tiếng Việt. Không có Ref 2 thì "".
- warn: "" | "ad" | "private" (thấy email, tên tài khoản).
Giữ English: board, queue, target, layer, loop, slot, tile, conveyor, control.
JSON {xNN: {clip, zones, hl, breakdown, feature, ref2_ok, ref2_note, warn}}
