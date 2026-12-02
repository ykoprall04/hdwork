# Performansi HD dari bot lama

Di Rekap → Performansi HD, Pengaturan Bot Lama tersedia untuk Super Admin
setelah fitur diaktifkan. MODOROSO tetap memakai jadwal dan pemetaan PIC
sendiri. Bot lama memakai satu pemetaan nama dan sinkronisasi manual.

| Sumber | Tanggal | Status yang dihitung | Nama HD | Kategori |
| --- | --- | --- | --- | --- |
| /order | B · Timestamp | M · ACTCOMP | N · DICEK OLEH | TIAL |
| /mo | B · TANGGAL | O · DONE | P · PETUGAS | LOGIC MO |
| /config_psb | A · Timestamp | S · SELESAI | X · Petugas Done | LOGIC PSB |

Baris pertama memuat header. Gunakan tanggal asli Google Sheets dengan zona
waktu spreadsheet Asia/Jakarta. Serial Sheets, `YYYY-MM-DD`, `DD/MM/YYYY`,
dan `DD-MM-YYYY` diterima, dengan waktu opsional. Teks tanpa offset dianggap
WIB. Timestamp ber-offset dikonversi ke WIB sebelum tanggal diambil. Periode
dan pilihan tahun dashboard mengikuti rentang Performansi HD yang sudah ada.

## Konfigurasi dan sinkronisasi

1. Pakai akun layanan Google Sheets dengan scope baca-saja. Bagikan spreadsheet
   yang disetujui sebagai **Viewer**. Simpan JSON kunci di direktori privat di
   luar checkout dan direktori Web, dengan ACL baca untuk identitas Web dan
   administrator yang berwenang. Isi `HDWORK2_PERFORMANCE_GOOGLE_KEY_FILE` dengan
   path file dalam konfigurasi backend terproteksi. Pengaturan ini sudah dipakai
   MODOROSO. Pastikan akses TLS ke `oauth2.googleapis.com` dan
   `sheets.googleapis.com`.
2. Di Pengaturan Bot Lama, isi ID atau URL spreadsheet dan nama tab masing-masing
   sumber. Jalankan **Tes Koneksi** untuk memeriksa header dan membaca sampel
   maksimal 2.000 baris, lalu **Simpan konfigurasi**. Sinkronisasi menggunakan
   konfigurasi yang sudah tersimpan.
3. Pilih **Sinkronisasi Manual** untuk satu sumber atau **Sinkronisasi Semua**
   untuk ketiganya secara berurutan. Setiap sumber memiliki status dan snapshot
   tersendiri. Periksa hasil dan jumlah baris valid, status lain, tanggal yang
   tidak valid, dan nama yang tidak valid. Jika browser terputus saat membaca
   spreadsheet besar, buka kembali pengaturan dan periksa hasil sebelum mencoba
   lagi.
4. Hubungkan nama di **Pemetaan nama HD bot lama** ke akun HD aktif. Satu alias
   berlaku di ketiga sumber. Kapitalisasi dan spasi dinormalisasi. Baris dengan
   alias yang belum dipetakan tetap ada di snapshot dan mulai dihitung setelah
   pemetaan disimpan.

Snapshot menyimpan jumlah selesai per jenis pekerjaan, tanggal WIB, dan nama
petugas. Snapshot lama tetap aktif selama pembacaan Google Sheets. MySQL
mengganti agregat satu sumber dalam satu transaksi setelah validasi. Baris
kosong diabaikan. Sheet dengan header valid dan tanpa baris yang memenuhi
syarat menghasilkan snapshot kosong. Kegagalan baca atau penulisan
mempertahankan snapshot yang terakhir berhasil. Penggantian sumber di
pengaturan juga mempertahankan snapshot aktif hingga sinkronisasi berikutnya
berhasil. Baris berulang dalam satu sheet dihitung apa adanya.

Data bot lama masuk ke kategori Web dengan bobot DONE terkini dan izin
modul yang sama. Grafik, ranking, Overview, Breakdown, rincian kontribusi, dan
total membaca hasil MySQL yang sama. Mengubah bobot atau pemetaan langsung
menghitung ulang periode historis. Aktivitas dari Web, MODOROSO, dan bot lama
dijumlahkan tanpa deduplikasi lintas sumber. Data impor hanya digunakan untuk
performansi.

## Deployment dan rollback

Gunakan updater Web dan prosedur validator-first di
[Performansi HD](hd-performance.md). Tahapan ini dilakukan di staging terlebih
dahulu dan memerlukan persetujuan sebelum dijalankan di produksi.

1. Siapkan backup paket, pin, konfigurasi Web, dan grant. Dengan
   `HDWORK2_LEGACY_PERFORMANCE_ENABLED` belum aktif, pasang dan pin validator
   grant Web yang kompatibel melalui jalur provisioning yang ditinjau. Verifikasi
   startup kedua pool Web.
2. Terapkan migrasi aditif
   [025](../database/manual/025_hdwork2_legacy_performance.sql) dan
   [grant Web](../database/manual/hdwork2-legacy-performance-grants.review.sql)
   melalui review database yang sudah ada. Startup Web tidak menjalankan SQL.
   Verifikasi tiga baris sumber, grant kedua pool, dan kompatibilitas akses
   staging dengan role Super Admin dan HD.
3. Jalankan dry-run updater Web dari target yang telah disetujui. Gunakan
   `-DatabasePrerequisitesVerified` hanya setelah prasyarat schema, grant, dan
   pin terbukti. Setelah persetujuan deploy, aktifkan
   `HDWORK2_LEGACY_PERFORMANCE_ENABLED=true` di konfigurasi backend
   terproteksi. Verifikasi READY, akses Super Admin, tes koneksi, sinkronisasi,
   pemetaan, dan perubahan poin pada staging sebelum konfigurasi produksi.

Untuk rollback, nonaktifkan flag tersebut melalui konfigurasi Web terproteksi
atau pulihkan paket dan pin Web sebelumnya lewat mekanisme rollback yang
tersedia. Simpan tiga tabel dan audit. Sebelum menjalankan validator lama yang
belum mengenali tabel ini, cabut hanya grant tambahan yang dicantumkan dalam
review SQL dan verifikasi kedua pool. Pertahankan konfigurasi MODOROSO dan
tugas Courier.

## Pengujian dengan fixture

```sh
node --test tests/legacy-performance.test.js tests/performance-sync.test.js tests/operations.test.js
HD_PERFORMANCE_DISPOSABLE_DOCKER=true node --test tests/hd-performance-mysql.test.cjs tests/performance-sync-mysql.test.cjs
```

Skenario browser di [Performansi HD](hd-performance.md) menguji pengaturan
ketiga sumber, sinkronisasi satu dan semua sumber, hasil gagal, pemetaan,
rincian kontribusi, dan role pada desktop serta mobile. Fixture mencegat API
dan screenshot memakai data sintetis.
