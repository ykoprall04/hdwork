# Pengelolaan Courier

Super Admin membuka **Pengelolaan Courier** dari sidebar Web HD Work. Monitoring menunjukkan lease worker, antrean aktif, penahanan FIFO/routing, dan keberhasilan pengiriman terakhir. Riwayat memisahkan hasil historis dari status worker saat ini.

## Konfigurasi

- Selesaikan review schema Courier 012, FIFO 015 dan 016, penutupan 017, dan shared routing 014 bila digunakan. Tinjau `database/manual/024_hdwork2_courier_management.review.sql` untuk kolom penutupan incoming dan perubahan grant terbatas pada akun operasional Web.
- Aktifkan `HDWORK2_COURIER_MANAGEMENT_ENABLED=true` pada Web dengan auth cookie, workflow, Live Chat, dan writer fence V2 untuk bot yang dikelola. Pool Web memakai profil grant Courier Management selama flag aktif. Jadwalkan perubahan profil grant dan versi Web bersama-sama.
- Untuk retry, isi `HDWORK2_COURIER_MANAGEMENT_RETRY_NOT_BEFORE` dengan waktu ISO UTC yang sama dengan batas aktivasi worker. Jika bot memakai batas yang berbeda, gunakan waktu terbaru sebagai batas aman bersama.
- Perubahan antrean memakai worker dan routing yang sudah ada. Grant ini khusus Web. Proses Courier tidak memerlukan grant tambahan untuk tindakan operator.

Retry menerima penolakan Telegram 429 terkonfirmasi jika routing dan kepala FIFO mengizinkan. Pengiriman yang belum pasti, baris berlease, dan pesan sebelum batas aktivasi ditolak. Retry mengaktifkan kembali ID pengiriman yang sama dengan anggaran percobaan baru. Riwayat menyimpan jumlah percobaan sebelum tindakan.

Penutupan incoming menandai baris terminal dan menyimpan update ID untuk deduplikasi. Penutupan outgoing menandai disposisi administratif. Untuk kepala FIFO yang memiliki penerus, **Release FIFO** menampilkan dampaknya dan memverifikasi ulang isi lane dalam transaksi konfirmasi. Operator dapat menutup penerus yang belum pernah dicoba dalam transaksi yang sama.

## Uji integrasi

Siapkan MySQL 8.4 sekali pakai di loopback port 43306. Tes membuat database kosong dan berhenti jika schema `hdwork2` sudah ada. Gunakan instance terpisah untuk setiap pengulangan. Chromium terpasang di cloud dan bisa ditentukan lewat `HD_CHROMIUM_PATH`.

```sh
VITE_API_BASE_URL=http://localhost:5193 VITE_HDWORK2_AUTH_COOKIE=true VITE_HDWORK2_OPERATIONS=true VITE_HDWORK2_LIVE_CHAT=true npm --prefix frontend run build
HDWORK_SCREENSHOTS=/tmp/hdwork-courier-screenshots node tests/courier-management.integration.cjs --disposable
```
