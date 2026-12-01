# Pengelolaan Courier

Super Admin membuka **Pengelolaan Courier** dari sidebar Web HD Work. Monitoring menunjukkan lease worker, antrean aktif, penahanan FIFO/routing, dan keberhasilan pengiriman terakhir. Riwayat memisahkan hasil historis dari status worker saat ini.

## Deployment dan rollback Web

1. Verifikasi skema dan profil Web `chatRead` dan `chatWriteFifo`. Terapkan SQL 024 untuk menambah kolom JSON nullable pada inbox jika masih belum ada. SQL memakai `ALGORITHM=INSTANT` dan tidak mengubah baris antrean. Jika operasi instan ditolak, hentikan sebelum handoff dan tinjau penyebabnya.
2. Dari checkout `main` yang bersih, jalankan `hdwork-update.cmd -DryRun -DatabasePrerequisitesVerified`, lalu `hdwork-update.cmd -DatabasePrerequisitesVerified -KeepPrevious`. Ini memasang Web dengan Pengelolaan Courier masih nonaktif. Pastikan Web READY dan order, Live Chat, serta Performansi HD dapat dibaca. Pertahankan paket rollback.
3. Terapkan hanya delta pada `hdwork2-courier-management-grants.review.sql` untuk dua akun Web. Kandidat Web dengan fitur nonaktif menerima profil lama atau perluasan yang tepat per tabel, termasuk bila baru sebagian pernyataan selesai. Verifikasi `SHOW GRANTS` kedua akun sebelum mengaktifkan fitur. Akun Courier tidak berubah.
4. Gunakan updater yang sama dengan `-DatabasePrerequisitesVerified -KeepPrevious -CourierManagementRetryNotBefore <ISO-UTC>` untuk mengaktifkan fitur. Jalankan dry-run dengan parameter yang sama lebih dulu. Gunakan batas aktivasi dari rencana Courier yang dipin. Jika terdapat beberapa batas bot, gunakan yang terbaru. Updater memerlukan kode dan validator kandidat sudah aktif sebelum mengubah flag. Verifikasi Monitoring dan Detail melalui pembacaan, serta kesehatan Web dan lease Courier.
5. Jika aktivasi gagal, rollback updater memulihkan konfigurasi Web dengan fitur nonaktif. Versi ini menerima grant yang sudah diperluas. Untuk kembali lebih jauh ke rilis sebelum perubahan, pulihkan grant terlebih dahulu dengan me-revoke hanya kolom dan hak yang ditambahkan oleh file grant, berdasarkan snapshot `SHOW GRANTS` sebelum perubahan. Biarkan kolom aditif, audit, antrean, journal, dan offset tetap tersimpan.

Retry menerima penolakan Telegram 429 terkonfirmasi jika routing dan kepala FIFO mengizinkan. Pengiriman yang belum pasti, baris berlease, dan pesan sebelum batas aktivasi ditolak. Retry mengaktifkan kembali ID pengiriman yang sama dengan anggaran percobaan baru. Riwayat menyimpan jumlah percobaan sebelum tindakan.

Penutupan incoming menandai baris terminal dan menyimpan update ID untuk deduplikasi. Penutupan outgoing menandai disposisi administratif. Untuk kepala FIFO yang memiliki penerus, **Release FIFO** menampilkan dampaknya dan memverifikasi ulang isi lane dalam transaksi konfirmasi. Operator dapat menutup penerus yang belum pernah dicoba dalam transaksi yang sama.

## Uji integrasi

Siapkan MySQL 8.4 sekali pakai di loopback port 43306. Tes membuat database kosong dan berhenti jika schema `hdwork2` sudah ada. Gunakan instance terpisah untuk setiap pengulangan. Chromium terpasang di cloud dan bisa ditentukan lewat `HD_CHROMIUM_PATH`.

```sh
VITE_API_BASE_URL=http://localhost:5193 VITE_HDWORK2_AUTH_COOKIE=true VITE_HDWORK2_OPERATIONS=true VITE_HDWORK2_LIVE_CHAT=true npm --prefix frontend run build
HDWORK_SCREENSHOTS=/tmp/hdwork-courier-screenshots node tests/courier-management.integration.cjs --disposable
```
