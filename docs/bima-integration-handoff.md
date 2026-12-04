# Integrasi BIMA HD Work 2.0

BIMA memantau order sejak ORDER MASUK dan menyediakan nomor serta status WO di PROSES CEK TIAL. Integrasi memakai hasil [Technical Discovery](bima-technical-discovery.md). Rilis awal perlu validasi staging Windows dengan konfigurasi UI dari PoC. Pada instalasi baru, flag backend dan pengaturan jadwal sama-sama nonaktif.

## Arsitektur

- `src/bima/runner.js` menjalankan loop serial dan heartbeat melalui API loopback versi 1. Chrome hidup dalam persistent context headed dengan sandbox aktif pada sesi Windows operator. Startup, perintah login, dan pemulihan sesi membuka `https://bima.telkom.co.id/` dan mengikuti redirect bawaan portal. Selama autentikasi, runner menunggu navigasi dan kontrol login/MFA selesai. Setelah **Welcome to New WFM** tampil pada origin portal BIMA atau WFM, runner mengeklik **WORKORDER** satu kali. Sinkronisasi dimulai setelah Workorder List dan kontrol pencarian siap. Jika handoff ditolak, status tetap **PERLU LOGIN ULANG** tanpa otomatis memulai ulang autentikasi. Profil menyimpan sesi secara lokal.
- `createBrowser().search()` mengisi filter dan memakai tombol pencarian atau halaman berikutnya pada UI. Intersepsi membatasi endpoint pencarian ke satu POST yang cocok dengan batch dan nomor halaman yang sedang diharapkan. Payload dari UI diteruskan apa adanya. Request otomatis ke endpoint ini diblokir, termasuk saat cakupan kosong. Default filter dan sort diperiksa konsisten antarhalaman pada batch yang sama. Batch maksimum 23 kunci, halaman berisi hingga 10 WO, dan jeda antarpencarian minimal 1,5 detik.
- `src/bima/contract.js` memuat `lookupKey()`, `windowFor()`, dan `collect()`. Pencocokan persis memakai `c_channelid_tsel`. Kunci polos DGPS/LP/FMC ditrim tanpa mengubah nilai asli. Format `DGPS` dengan 21 digit dan suffix `-AOi` diikuti 22 karakter sesuai pola tervalidasi memakai bagian sebelum suffix untuk lookup. Bentuk bersuffix selain pola itu tetap **Format belum didukung**. Banyak order dapat berbagi satu kunci dan satu kunci dapat memiliki banyak WO.
- `src/bima/coordinator.js` membatasi satu runner dan satu siklus pada proses Web aktif, dengan heartbeat kedaluwarsa 25 detik, batas siklus delapan menit, dan pemutusan saat jendela WIB berakhir. Web restart membatalkan lease yang sedang berjalan. Jadwal, waktu sukses terakhir, metrik, dan pembatasan 429 tersimpan di MySQL. Perintah manual menunggu poll runner dan hilang bila Web restart. Jendela harian bawaan 07.30–22.00 WIB, dengan interval 10 menit. Interval dapat diatur 1–240 menit dengan jam mulai sebelum jam berhenti pada hari yang sama.
- `src/bima/store.js` memakai pool Web existing. Cakupan mencakup order TIAL `/order` bertimestamp Telegram dengan status `WAITING` dan `IN_PROGRESS`, termasuk ESKALASI. DONE dan GAGAL keluar dari cakupan berikutnya. Status order tidak menjadi bagian kunci snapshot, sehingga hasil yang sudah tersedia untuk order antrean langsung tampil setelah PICK. `publish()` mengganti coverage dan metrik dalam satu transaksi setelah seluruh batch dan halaman valid. Snapshot sebelumnya tetap tersedia saat percobaan gagal. Tanggal status sumber disimpan sebagai string tanpa konversi zona waktu.
- `src/bima/routes.js` menyediakan kontrol khusus SUPER_ADMIN dengan sesi dan CSRF existing. Runner memakai bearer terpisah dan hanya mengakses `POST /internal/bima/v1/poll` serta `POST /internal/bima/v1/finish` pada API HTTP loopback. Reverse proxy Web mengecualikan path internal. READINESS Web tetap memakai pemeriksaan existing.
- `attachSnapshot()` menambahkan WO dan status secara bulk setelah kueri daftar menerapkan hak modul dan filter order. `BimaCell.tsx` menampilkan nomor yang dapat diseleksi, status per WO, dan simbol ↻ selama 10 menit setelah perubahan. `BimaIntegration.tsx` menampilkan pengaturan, status autentikasi/runner, cakupan saat ini dan metrik siklus sukses terakhir untuk Super Admin. Daftar PROSES CEK TIAL memakai status ringkas dari backend. Kolom WO tersedia ketika flag Web aktif. Snapshot gagal atau melewati dua interval ditandai **Data lama**.
- HTTP 403 dan kode aplikasi `ACCESS_DENIED` menjeda runner. Penolakan navigasi halaman utama juga menghentikan akses otomatis. Jeda tersimpan di MySQL dan bertahan saat Web restart atau jadwal diubah. Super Admin memeriksa akses lalu memilih **Izinkan lanjut setelah meninjau akses**. Setelah diizinkan, snapshot lama tetap bertanda **Data lama** sampai satu siklus sukses. HTTP 429 memakai `Retry-After`, termasuk saat navigasi yang dijalankan runner mendapat 429.
- Cakupan tanpa identifier valid dicatat sebagai siklus dilewati dengan nol request. Koordinator tidak memberi job ke runner, tidak memublikasikan snapshot, dan tidak menggeser waktu sukses terakhir. Hasil kosong dari pencarian yang benar-benar dilakukan tetap merupakan hasil sah. Panel juga menyembunyikan publikasi lama yang memiliki nol request dari bagian sinkronisasi berhasil.

## Database dan kontrol Web

1. Gunakan instance staging terisolasi. Pasang dan verifikasi validator grants Web yang mengenali tabel BIMA sebelum memberi hak baru pada identitas pool. Gunakan prosedur overlay yang sudah tercatat di [Deployment Status](DEPLOYMENT-STATUS.md) jika updater memerlukan pin validator yang sudah cocok.
2. Tinjau [migrasi 026](../database/manual/026_hdwork2_bima.sql) dan [grants BIMA](../database/manual/hdwork2-bima-grants.review.sql). Verifikasi identitas schema dan akun staging. Terapkan SQL hanya di staging terlebih dahulu, melalui proses review migrasi yang berlaku. `hd2_bima_state` menyimpan satu baris konfigurasi dan metadata. `hd2_bima_snapshot` menyimpan satu array WO berisi pasangan unik nomor/status/tanggal per kunci, termasuk array kosong untuk hasil sah.
3. Di konfigurasi Web yang diproteksi, siapkan `HDWORK2_BIMA_ENABLED=true` dan `HDWORK2_BIMA_RUNNER_TOKEN` berupa 32 byte acak dalam heksadesimal huruf kecil. Simpan nilai yang sama di konfigurasi privat runner. Web harus mengaktifkan sesi V2, operasi dan pool baca/tulis yang telah disetujui. Flag tetap mati untuk rollout awal sampai staging lulus.
4. Setelah Web siap, SUPER_ADMIN mengelola jadwal dan status dari **Pengelolaan → Integrasi BIMA**. Tombol login membuka portal BIMA di PC kantor. Aktifkan integrasi setelah operator dan runner tersedia. Status berubah menjadi offline setelah heartbeat hilang.

## Runner Windows

Gunakan checkout rilis yang sesuai dengan API Web dan Node.js 24. Pasang Playwright dari lockfile frontend dengan `npm ci --prefix frontend`. Runner memakai Chrome sistem melalui `channel: "chrome"`. Tidak perlu mengunduh paket browser Playwright untuk PC kantor.

Buat direktori privat akun operator dengan ACL terbatas di luar checkout. Buat direktori profil kosong yang didedikasikan untuk BIMA. Buat JSON privat pada direktori tersebut menggunakan bentuk berikut. Isi URL lengkap dan selector berdasarkan bukti PoC lokal atau DOM staging yang sah. Selector harus stabil dan mengidentifikasi satu kontrol. Simpan JSON dan profil di luar direktori yang dapat dijangkau server Web.

```json
{
  "apiUrl": "http://127.0.0.1:3090/",
  "runnerToken": "<token loopback privat>",
  "profile": "C:\\Users\\OPERATOR\\AppData\\Local\\HDWork2-BIMA\\chrome-profile",
  "entryUrl": "https://bima.telkom.co.id/",
  "workorderUrl": "https://wfm.telkom.co.id/jw/web/userview/new_wfm/v/_/workorderlist",
  "searchUrl": "https://<host-wfm>/<endpoint-POST-pencarian>",
  "selectors": {
    "landingReady": "text=\"Welcome to New WFM\"",
    "workorderOpen": "text=\"WORKORDER\"",
    "loginRequired": "<indikator login pada SSO dan WFM>",
    "searchInput": "<input filter SC order>",
    "searchSubmit": "<tombol pencarian>",
    "nextPage": "<tombol halaman berikutnya>"
  }
}
```

Jalankan sekali dari sesi operator, dengan path JSON privat sebagai argumen. Skrip mendaftarkan task `HDWork2-BIMA-Runner` dengan logon interaktif, akun yang sedang login, satu instance, dan working directory checkout. Untuk simulasi pada sesi yang sudah berjalan, gunakan `Start-ScheduledTask -TaskName HDWork2-BIMA-Runner` setelah registrasi. Task membuka Chrome hanya pada jam aktif saat Web mengirim izin.

```powershell
.\scripts\install-bima-runner.ps1 -ConfigPath 'C:\Users\OPERATOR\AppData\Local\HDWork2-BIMA\runner.json'
```

Ganti `ssoUrl` dan `landingUrl` dari konfigurasi runner lama dengan `entryUrl` serta tambahkan kedua selector landing di atas sebelum memulai runner versi baru. Jaga direktori privat dan profil di bawah akun operator yang sama. Perbarui token Web dan runner bersama saat rotasi. Password dan OTP dimasukkan manual setelah portal mengarahkan operator ke halaman login.

Log `bima-auth` mencatat fase serta label route SSO, WFM, atau redirect lainnya. Route WFM di namespace Workorder memakai pathname yang lolos pola terbatas. Query, fragmen, payload, header, dan nilai form dikeluarkan dari log.

Validasi live Windows staging mengikuti redirect portal BIMA melalui InserA hingga WFM `/jw/web/userview/new_wfm/v/_/welcome`. Runner mengenali **Welcome to New WFM**, mengeklik **WORKORDER**, dan membaca dua WO untuk dua identifier berizin dalam satu request. Kedua hasil tersimpan di MySQL staging dan tampil di PROSES CEK, termasuk order ESKALASI.

Pada uji siklus hidup, Windows terdeteksi terkunci saat runner menerima job dan selesai memublikasikan dua WO ke staging. Browser juga tertutup sekitar 3,2 detik setelah batas jadwal staging, dengan snapshot tetap utuh. Lock diuji terpisah dari logout dan login ulang.

Pada 4 Desember 2026, uji recovery staging memakai profil Chrome khusus dengan login dan OTP manual untuk sesi awal. Logout WFM mengarahkan halaman ke login WFM dan runner melaporkan `LOGIN_REQUIRED` dengan snapshot dua WO serta waktu publikasi sebelumnya tetap tersedia. Runner membuka portal BIMA kembali. Sesi InserA masih aktif, sehingga redirect bawaan mencapai **Welcome to New WFM** dan runner membuka **WORKORDER** tanpa OTP kedua. Satu request berikutnya membaca dua WO dan memublikasikan ulang snapshot dalam 244 ms. Kueri MySQL mengonfirmasi waktu publikasi baru, isi WO yang konsisten, dan status kegagalan kosong. Pemulihan setelah sesi InserA juga berakhir belum diuji secara terpisah. Jadwal dikembalikan ke 07.30–22.00 WIB dan Chrome staging ditutup.

## Penerimaan staging lokal dengan Codex CLI

1. Gunakan database staging dan fixture TIAL yang disetujui. Verifikasi profil dan task hanya dimiliki satu runner. Uji login manual/MFA dan navigasi otomatis ke Workorder List. Cocokkan selector dengan bukti discovery dan pastikan request awal otomatis yang diblokir tetap memungkinkan UI membuka kontrol pencarian.
2. Verifikasi satu siklus dari UI staging hingga snapshot, dan cocokkan jumlah coverage, WO, dan halaman dengan data fixture. Pastikan PROSES CEK order sendiri dan semua petugas mengikuti hak modul, termasuk ESKALASI pada TIAL dan pengecualian REQ. Ambil sampel multi-WO aktual hanya bila tersedia data yang diizinkan.
3. Uji expiry dan logout pada profil khusus. Pastikan **PERLU LOGIN ULANG** muncul, hasil lama tetap terlihat dengan label **Data lama**, dan pencarian lanjut setelah MFA. Simulasikan 403 pada staging untuk memastikan penolakan tidak memicu retry dan hanya Super Admin yang dapat mengizinkan kelanjutan. Uji respons 429 beserta Retry-After, kegagalan halaman terakhir, dan peluncuran ulang setelah browser crash.
4. Uji batas jam mulai/berhenti WIB, Windows lock dan sleep secara terpisah, lalu logout dan reboot terkontrol. Pastikan satu instance runner dan satu tab kerja, Web tetap READY, dan browser baru hidup setelah operator login. Uji penerimaan sebelum dan sesudah pembaruan Web.
5. Catat CPU dan RAM proses Chrome milik runner pada startup, idle, dan beberapa siklus dengan jumlah kunci serta halaman yang tercatat. Gunakan PID dari konteks khusus dan bandingkan dengan baseline discovery. Catat peak dan working set terpisah karena Chrome dapat berbagi halaman memori.
6. Verifikasi format suffix yang diterima dengan sampel TIAL berizin. Satu sampel DGPS dengan pola `^(DGPS[0-9]{21})-AOi[0-9][0-9a-f]{21}$` menghasilkan satu WO `COMPWORK` dengan kecocokan persis pada `c_channelid_tsel`. Bukti ini berlaku untuk pola DGPS tersebut. Perlu sampel terpisah sebelum menambah pola lain atau dukungan suffix LP/FMC.

## Deployment dan rollback

- Rollout Web mengikuti `hdwork-update.cmd` resmi dan review schema/grants existing. `src/bima` ikut payload Web. SQL, konfigurasi privat, profil, dan installer task diproses terpisah. Setelah prasyarat diverifikasi sesuai prosedur existing, jalankan updater dengan `-DatabasePrerequisitesVerified -KeepPrevious`. Opsi tersebut melewati pemaketan SQL dan menuntut pin validator grants cocok. Pastikan health dan READY, hak akses, serta versi API runner `v1` sebelum mengaktifkan jadwal.
- Runner mengacu pada checkout rilis dan lockfile yang telah diverifikasi, independen dari proses Web. Saat kode runner berubah, hentikan task runner, perbarui checkout/instalasi dependensi sesuai rilis, lalu mulai task lagi pada sesi operator. Profil dan konfigurasi privat tetap berada di direktori khusus.
- Untuk menghentikan sinkronisasi, nonaktifkan integrasi dari panel. Untuk menyembunyikan seluruh fitur, matikan flag Web dan gunakan handoff Web existing. Simpan snapshot saat rollback. Jika kembali ke Web dengan validator yang lebih lama, cabut hanya grants BIMA yang tercantum dalam file review **sebelum** start versi lama. Pulihkan pin dan konfigurasi melalui rollback resmi dan verifikasi READY. Tidak perlu menghapus tabel. Setiap perubahan Courier, PM2, atau integrasi lain berada di luar prosedur ini.

## Handoff Codex CLI untuk penyempurnaan operasional

1. Di checkout PR, jalankan `node --test tests/bima.test.js tests/batch3-workflow.test.js`. Verifikasi WAITING, PICK dengan snapshot yang sudah ada, ESKALASI, pengecualian terminal, akses modul, dan snapshot JSON lama. Kasus kompatibilitas dan kedaluwarsa metadata WO ada di `tests/bima.test.js`.
2. Untuk pemeriksaan browser fixture, build frontend dengan `VITE_API_BASE_URL=http://127.0.0.1:5192`, `VITE_HDWORK2_AUTH_COOKIE=true`, `VITE_HDWORK2_OPERATIONS=true`, dan `VITE_HDWORK2_LIVE_CHAT=true`. Jalankan `npm --prefix frontend run preview -- --host 127.0.0.1 --port 5192 --strictPort`. Jalankan `node frontend/tests/bima-ui.browser.cjs` dan `node frontend/tests/workflow.browser.cjs`. Atur `HD_CHROMIUM_PATH` ke executable Chromium serta `HD_BIMA_CAPTURE_DIR` dan `HD_B2C_UX_CAPTURE_DIR` ke folder bukti bila perlu. Kedua tes merutekan API dan SSE ke fixture. Periksa juga build TypeScript dan manifest dengan `npm run build:operational` memakai origin HTTPS yang sesuai lingkungan.
3. Setelah PR disetujui dan rollout diizinkan, ikuti updater Web pada bagian sebelumnya. Rilis ini memakai tabel, grants, API runner `v1`, task Windows, dan instalasi runner yang sudah ada. Setelah READY, cek status BIMA di PROSES CEK dan cocokkan snapshot untuk satu order WAITING yang baru di-PICK jika data uji yang diizinkan tersedia.
4. Untuk rollback ke baseline `1d22886`, pulihkan rilis Web sebelumnya melalui prosedur updater dan verifikasi READY. Snapshot lama tetap terbaca di versi baru. Snapshot baru dapat menyimpan kunci JSON opsional `change` pada WO. Web baseline membaca nomor dan status seperti biasa dan publikasi berikutnya pada baseline akan mengganti snapshot tanpa metadata itu. Skema dan grants dapat dipertahankan saat kembali ke baseline ini.

### Dampak performa

- Cakupan dibaca dengan kueri yang sama dan satu filter tambahan untuk `WAITING`. Deduplikasi tetap berjalan sebelum pembentukan batch. Batch tetap maksimal 23 kunci dengan maksimal 10 WO per halaman dan jeda pencarian existing. Jumlah request per siklus bisa bertambah bila antrean menambah kunci unik atau jumlah halaman. Kunci yang sudah dipantau tetap dihitung satu kali per siklus. Tidak ada pencarian BIMA saat petugas membuka tabel atau melakukan PICK.
- Publikasi sukses menambah satu SELECT bulk untuk snapshot sebelumnya. Penulisan tetap memakai transaksi dan insert batch yang sama. PROSES CEK memakai satu kueri gabungan untuk snapshot dan status operator, termasuk saat hasil filter kosong, melalui refresh yang sudah dipakai kolom BIMA. Jumlah query detail, alur Live Chat, dan frekuensi polling unread tetap sama.
- Perbandingan status memakai `Map` dengan biaya CPU dan memori linear terhadap isi snapshot lama dan baru. Simulasi Cloud dengan pool palsu memakai 1.000 kunci, 3.000 WO, dan 1.000 perubahan. Dari 15 pengukuran publikasi, median waktu nyata 2,92 ms, median CPU proses 5,20 ms, dan median kenaikan puncak heap yang tersampel 1,98 MiB. Metadata menambah 49.000 byte JSON untuk 1.000 perubahan pada simulasi ini. Angka tersebut mengukur kerja JavaScript pada fixture. Pengukuran fixture Windows dicatat pada bagian berikut. Trafik portal BIMA belum diukur untuk rilis ini.

### Hasil staging Windows PR #38

Validasi lokal menggunakan fixture pada commit `ac8f9d112e991bcb40513e86b33e8c81236f9572`. TypeScript, build frontend, regresi proyeksi INET, dan skenario Chrome BIMA lulus.

| Pemeriksaan | Bukti |
| --- | --- |
| Monitoring WAITING dan PICK | Pada fixture MySQL 8.4.13, simulasi transisi ke IN_PROGRESS memakai key dan snapshot WO yang sama. Identifier asli bersuffix `-AOi` tetap utuh. Order ESKALASI tetap dalam cakupan. |
| Nomor dan status WO | Pada 1920×1080, nomor dan status sejajar, tampil utuh, dan nomor dapat disalin dengan Ctrl+C. Status memakai warna teks. |
| INET ORDER MASUK | TIAL dan LOGIC menampilkan INET lengkap untuk HD, Admin, dan Super Admin dalam cakupan modul yang diizinkan. SHOW_ONLY tetap menerima masking di ORDER MASUK. Fixture browser memverifikasi tampilan dan salin INET. |
| Panel percakapan | Bukti Cloud memverifikasi pembukaan panel melalui Aksi dan fokus riwayat. |
| Status koneksi | Fixture browser memverifikasi status koneksi, kondisi offline, dan label Data lama. |
| Indikator perubahan WO | Fixture MySQL memverifikasi status sebelumnya. Browser memverifikasi tooltip WIB dan indikator hilang setelah 10 menit. |
| Unread | Bukti Cloud memverifikasi badge Aksi hilang setelah pesan terlihat. |

Working set gabungan Chrome headless tercatat 187 MiB saat startup dan 671 MiB setelah skenario UI fixture, dengan tambahan sekitar 9,1 detik CPU kumulatif. Skenario MySQL terisolasi dengan dua key, mencakup pembacaan cakupan, publikasi, dan pembacaan snapshot, tercatat 18,2 ms. Proses Node memakai 15 ms CPU dan tambahan 0,64 MiB RSS. Working set MySQL staging tercatat 50,7 MiB. CPU MySQL tersendiri dan resource sinkronisasi terhadap portal BIMA nyata belum diukur.

Konfigurasi produksi, command Telegram global `/order`, dan 12 order dalam antrean tetap utuh selama staging.
