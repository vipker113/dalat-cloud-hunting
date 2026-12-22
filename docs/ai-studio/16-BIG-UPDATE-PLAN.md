# Big Update: đẹp hơn, tải nhanh hơn, chạy mượt hơn

Ngày lập: 2026-12-22. Trạng thái: xong giai đoạn 1–4 và phần đo trên máy tính của giai đoạn 5; còn đo điện thoại thật và phát hành.

## 1. Mục tiêu

| Chỉ số | Hiện tại | Mục tiêu |
|---|---|---|
| Điện thoại: chờ đến khi bấm được nút vào game | 7,4 giây | tối đa 3 giây |
| Máy tính: chờ đến khi bấm được nút vào game | 2,4 giây | tối đa 1,2 giây |
| Dung lượng tải trước khi vào game | 8,2 MB (tải hết mọi thứ) | tối đa 2,5 MB, phần còn lại tải ngầm |
| Lần đơ dài nhất khi tải (điện thoại) | 3,2 giây | tối đa 0,2 giây |
| Lần đơ dài nhất khi đang chơi | 0,25–0,4 giây lúc đổi mức đồ họa | tối đa 0,1 giây |
| Thời gian vẽ một khung, M2 Pro, 2560×1300, mức cao | 7,2 ms | tối đa 8 ms **sau khi** đã nâng hình ảnh |

Cách đo: bản production chạy trên máy local bằng Chrome. "Điện thoại" là giả lập, CPU chậm 4 lần, mạng 9 Mbps, trễ 150 ms.
Chưa có số đo trên điện thoại thật; giai đoạn 0 sẽ bổ sung.

## 2. Đang tốn ở đâu

**Tải trang**
- Server game gửi 2,1 MB JavaScript không nén. Nén Brotli còn khoảng 0,5 MB.
  Đây là khi server game tự phục vụ web; nếu trang đã deploy đi qua Vercel hay CDN thì có thể đã được nén sẵn, giai đoạn 0 sẽ kiểm tra.
- Lúc mở trang, trình duyệt tự tính nhiễu mây, địa hình và khối va chạm ngay trên luồng chính. Đây là phần gây đơ 3,2 giây trên điện thoại.
- Tải đủ 4 mẫu nhân vật (1,8 MB) dù chỉ cần 1 mẫu để vào game.
- Quán cà phê và cầu gỗ chứa cùng một bộ texture gỗ, bị tải hai lần (khoảng 0,8 MB thừa).
- Cây cỏ (`ph_botanicals.glb`) còn dùng ảnh PNG, khoảng 0,8 MB.
- Model quán và cầu chỉ bắt đầu tải sau khi tính xong địa hình, nên chờ nối tiếp nhau.

**Vẽ hình** (tắt thử từng phần để xem tiết kiệm được bao nhiêu trên tổng 7,2 ms)

| Phần | Tiết kiệm khi tắt |
|---|---|
| Địa hình, bầu trời, nhà, nhân vật | 2,9 ms |
| Cây, hoa, đá | 0,9 ms |
| Khử răng cưa và xuất hình | 0,6 ms |
| Hiệu ứng tỏa sáng (bloom) | 0,5 ms |
| Cỏ (920 nghìn tam giác) | 0,2 ms trên M2 Pro; máy yếu sẽ tốn hơn nhiều |
| Bóng đổ, mây | dưới 0,1 ms tại góc nhìn đã đo |

Mây chưa được đo ở góc nhìn đầy mây, nên con số trên chưa phản ánh trường hợp nặng nhất.

**Hình ảnh** (nhìn từ ảnh chụp trong game)
- Sương mây phủ trắng lên cả nhân vật đứng gần camera.
- Buổi trưa ánh sáng phẳng, đồi xa là một mảng xanh trơn.
- Cây thông ít chi tiết, nhìn rõ mảng tam giác.
- Bóng đổ chỉ có trong khoảng 42 m quanh người chơi.
- Ở mức đồ họa nhẹ, rìa mây bị lấm tấm.

## 3. Các giai đoạn

Mỗi giai đoạn là một nhánh và một PR riêng, chơi thử được ngay, và phải đạt mục 4 mới sang giai đoạn sau.

### Giai đoạn 0: chốt nền
1. Chơi thử với OpenKey thật, commit và deploy bản sửa trên `fix/movement-stutter`.
2. Đưa các bài đo (tải trang, FPS, đơ hình, phát lại phím OpenKey) vào `tools/` để giai đoạn nào cũng đo giống nhau.
3. Đo thêm trên một điện thoại Android thật, một iPhone thật và trang đã deploy.

### Giai đoạn 1: tải nhanh (hiệu quả lớn nhất)
1. Nén sẵn Brotli/gzip khi build, server gửi bản đã nén. **Cần duyệt: sửa server.**
2. Tính sẵn nhiễu mây, địa hình, dữ liệu cỏ và khối va chạm lúc build, lưu thành file nhị phân để trình duyệt chỉ việc tải.
   Phần nào còn phải tính thì chuyển sang luồng phụ (Web Worker).
3. Tách tài nguyên thành 3 đợt: màn hình chờ (1 nhân vật, quán) → khu vực xuất phát → phần còn lại tải ngầm.
4. Dùng chung texture gỗ giữa quán và cầu; chuyển PNG và JPEG sang WebP.
5. Tách tủ đồ, bản đồ, sổ tay, chụp ảnh ra khỏi gói JavaScript ban đầu, chỉ tải khi mở.
6. Tự lưu font trên trang thay vì chờ Google Fonts.
7. Thay màn sương che 0,78 giây bằng thanh tiến độ thật.

Hoàn thành khi: đạt cả 4 mục tiêu tải trang ở mục 1.

**Trạng thái 22/12/2026:** đã làm mục 1, 2, 3, 4, 5, 7. Còn mục 6 (chờ duyệt tải font; hiện trang không còn đứng đợi Google Fonts).

| Chỉ số | Trước | Hiện tại | Mục tiêu |
|---|---|---|---|
| Nút vào chơi, điện thoại giả lập | 7,4 s | 0,6 s | ≤ 3 s |
| Nút vào chơi, Mac | 2,4 s | 0,1 s | ≤ 1,2 s |
| Dữ liệu tải trước khi vào thế giới, điện thoại giả lập | 8,2 MB | 2,4 MB | ≤ 2,5 MB |
| Dữ liệu tải trước khi vào thế giới, Mac | 8,2 MB | 3,6 MB | ≤ 2,5 MB (chưa đạt) |
| Đoạn đơ dài nhất, điện thoại giả lập | 3,2 s | 0,19–0,20 s | ≤ 0,2 s |

Đoạn đơ còn lại là lúc trình duyệt trên Mac mở thiết bị âm thanh lần đầu (khoảng 0,19 s). Chưa đo trên điện thoại thật.

`bun run build` tạo sẵn bản `.br` và `.gz` cạnh mỗi file (`apps/web/precompressPlugin.ts`), server chọn bản hợp với trình duyệt (`apps/server/src/precompressed.ts`). Trình duyệt chỉ nhận Brotli qua HTTPS hoặc localhost; qua HTTP thường thì dùng gzip.

Khi sửa địa hình hoặc cỏ, chạy lại `bun tools/asset-pipeline/bakeWorldData.ts`. Khi sửa model trong `assets_src/web_glb/`, chạy lại `bun tools/asset-pipeline/packWebModels.ts`.

### Giai đoạn 2: chạy mượt
1. Nạp sẵn shader của mức đồ họa thấp hơn trong lúc ở màn hình chờ, để khi hạ mức không bị đơ.
2. Độ phân giải động: khi FPS giảm thì giảm nhẹ độ nét trước, chỉ đổi mức đồ họa khi vẫn không đủ.
3. Nhân vật và cây có 3 mức chi tiết theo khoảng cách. Hiện mỗi nhân vật luôn là 23–32 nghìn tam giác.
4. Cỏ thưa dần theo khoảng cách, ít tam giác hơn cho cỏ xa.
5. Gộp bloom, chỉnh màu và khử răng cưa vào ít lượt vẽ hơn.
6. Chia nhỏ HUD để không vẽ lại cả bảng khi chỉ một con số đổi.
7. Sửa nốt phím tắt X, F, J bị bộ gõ tiếng Việt nuốt khi đang đi.

Hoàn thành khi: không có khung nào quá 100 ms trong 60 giây đi, chạy, lái xe; cảnh cũ vẽ trong tối đa 5,5 ms trên M2 Pro.
Phần tiết kiệm được dùng để trả cho hình ảnh ở giai đoạn 3 và 4.

### Giai đoạn 3: nâng ánh sáng, mây, địa hình (thấy khác biệt rõ nhất)
1. Sửa sương để không phủ lên nhân vật và vật ở gần.
2. Ánh sáng theo giờ: bình minh ấm, trưa có tương phản, đêm có vùng sáng quanh đèn lồng và cửa sổ.
3. Bóng đổ hai tầng: nét ở gần, mềm và nhẹ ở xa, phủ khoảng 200 m.
4. Biển mây cộng dồn qua nhiều khung hình: mịn hơn, hết lấm tấm, ít bước tính hơn.
5. Địa hình: trộn nhiều lớp đất, cỏ, lối mòn; màu cỏ xa khớp cỏ gần; thêm chiều sâu cho đồi xa.

### Giai đoạn 4: nâng vật thể
1. Thông Đà Lạt mới làm trong Blender, 3 mức chi tiết, lay theo gió.
2. Hoa, bụi cây, đá: thêm biến thể để bớt lặp.
3. Quán cà phê: nội thất nhìn qua cửa sổ, vật dụng, đèn ấm.
4. Nhân vật: vải và tóc đẹp hơn; khách đi cùng có trang phục khác nhau.
5. Xe Cub: sơn bóng, phản chiếu, bụi và nước khi chạy đường ướt.

### Giai đoạn 5: kiểm tra và phát hành
1. Đo lại toàn bộ trên máy tính, Android, iPhone; so với mục 1.
2. Đi hết 5 địa danh, lái xe, chụp ảnh, chơi 2 người trở lên.
3. Phát hành cho một phòng thử trước, theo dõi lỗi, rồi mở cho mọi người.

**Trạng thái 22/12/2026:** giai đoạn 2, 3, 4 đã làm xong. Ở giai đoạn 5 đã làm mục 2 (với người chơi ảo) và phần máy tính của mục 1. Chưa đo trên điện thoại thật và chưa phát hành.

Thời gian vẽ một khung, M2 Pro, 2560×1300, mức cao (mục tiêu ≤ 8 ms sau khi nâng hình ảnh):

| Cảnh | Trước giai đoạn 2 | Hiện tại |
|---|---|---|
| Hiên quán, ban ngày | 5,9 ms | 5,0 ms |
| Hiên quán, sương sáng | 7,3–8,5 ms | 6,6 ms |
| Lối mòn, trưa | 8,3 ms | 5,7 ms |
| Sườn đồi | 8,4 ms | 5,5 ms |
| Bình minh trên cầu | 5,5 ms | 4,8 ms |
| Đồi thông, chiều tối | 6,3 ms | 4,7 ms |

Mức nhẹ (844×390, nét gấp đôi) giữ nguyên khoảng 2,1–2,2 ms một khung, cũng đo trên M2 Pro.

| Chỉ số khác, bản production chạy local | Hiện tại | Mục tiêu |
|---|---|---|
| Chạy liên tục 22 giây trên Mac | 60 FPS, khung chậm nhất 34 ms | không khung nào quá 100 ms |
| 4 người vào phòng cùng lúc, trình duyệt chưa có sẵn shader | đơ 0,14–0,15 s (trước khi sửa: 1,0 s) | ≤ 0,1 s (chưa đạt) |
| Đổi mức đồ họa bằng tay (bản dev) | đơ 0,08–0,2 s | ≤ 0,1 s (chưa đạt) |
| Dữ liệu tải trước khi vào thế giới, điện thoại giả lập | 2,6–2,7 MB | ≤ 2,5 MB (chưa đạt, model thông mới nặng hơn) |
| Đoạn đơ dài nhất khi tải, điện thoại giả lập | thường 0,19–0,22 s, lần đầu 0,28 s | ≤ 0,2 s (sát mốc) |

Còn lại: áo choàng và poncho bị tay áo xuyên qua, có từ trước. Người mới vào được chọn ngẫu nhiên trong các mẫu áo vừa người; ai muốn vẫn chọn được áo choàng trong tủ đồ.

Khi sửa cây thông: chạy `tools/blender_build_pines.py` trong Blender rồi `bun tools/asset-pipeline/packWebModels.ts dalat_pines.glb`.

## 4. Điều kiện để qua mỗi giai đoạn
- `bun run typecheck`, `bun test`, `bun run build` đều đạt; không có lỗi trong console.
- Số đo không tệ hơn giai đoạn trước. Hình ảnh mới làm vượt ngân sách khung hình thì phải tối ưu hoặc bỏ.
- Có ảnh trước/sau ở cùng vị trí, cùng giờ trong game.
- Bạn chơi thử và đồng ý.

## 5. Không làm trong đợt này
- **Chuyển sang WebGPU:** phải viết lại toàn bộ shader mây, cỏ, địa hình. Các vấn đề trên không cần đến nó.
- **Đổi server hay cách đồng bộ nhiều người:** chưa có số đo nào cho thấy đây là nguyên nhân lag.
- **Texture nén GPU (KTX2):** giảm bộ nhớ nhưng có thể làm file tải nặng hơn. Chỉ thử nếu điện thoại thật bị thiếu bộ nhớ.

## 6. Rủi ro
| Rủi ro | Cách xử lý |
|---|---|
| Địa hình tính sẵn lệch với server, nhân vật bị lún hoặc nổi | Tạo từ chính hàm `sampleGroundHeight`, thêm test so sánh |
| Tải ngầm làm vật thể hiện ra đột ngột | Tải theo khoảng cách, hiện dần, ưu tiên hướng camera |
| Mây cộng dồn để lại vệt khi xoay nhanh | Giữ cách cũ làm phương án dự phòng, so ảnh khi xoay camera |
| Đẹp trên M2 Pro nhưng nặng trên máy yếu | Mỗi hiệu ứng có ngân sách riêng và tắt được theo mức đồ họa |

## 7. Cần bạn quyết định
1. **Phong cách hình ảnh.** Đề xuất: giữ nét vẽ ấm áp hiện tại, tăng chi tiết và ánh sáng. Tả thực hoàn toàn sẽ phải làm lại gần hết model và nặng hơn.
2. **Máy yếu nhất cần chạy mượt.** Đề xuất: điện thoại Android tầm trung khoảng 3 năm tuổi, 60 FPS ở mức nhẹ.
