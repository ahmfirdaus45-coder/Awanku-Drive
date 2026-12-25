# Awanku Drive

Penyimpanan cloud pribadi ala Google Drive dengan **kapasitas tanpa batas**, memakai akun Telegram kamu sebagai tempat penyimpanan.
Satu kode untuk **Web**, **Android (APK)**, dan **Desktop** (install dari browser).

## Rilis ke Vercel (dikumpulkan)

Merge ke `main` tidak langsung membangun situs. Perubahan dikumpulkan lalu dirilis sekali jalan sekitar pukul
**09.00 dan 15.00 WIB** (workflow `Rilis ke Vercel`), supaya batas 100 deployment per hari tidak cepat habis.
Kalau perlu cepat: tab **Actions > Rilis ke Vercel > Run workflow**. Branch dan Pull Request tidak dibangun di Vercel.

## Cara kerja singkat
- Login pakai akun Telegram (nomor HP + kode OTP, plus kata sandi 2 langkah kalau ada).
- App membuat channel privat **"Awanku Drive"** di akunmu. Semua file & folder disimpan sebagai pesan di sana.
- File > ~1,9 GB otomatis dipecah jadi beberapa bagian, lalu disatukan lagi saat diunduh/diputar.
- Video & audio bisa **streaming** (bisa loncat ke menit mana pun) lewat service worker, tanpa menunggu unduhan selesai.
- Daftar file disimpan di perangkat, jadi Drive langsung tampil saat dibuka lalu disinkronkan di belakang.
- **Pilih banyak**: tekan lama sebuah file/folder (HP) atau Ctrl+klik (desktop), lalu beri bintang, pindahkan, unduh, buang ke sampah, pulihkan, atau hapus permanen sekaligus.
- **Pratinjau**: geser kiri/kanan (HP), tombol panah di layar, atau tombol ← → (desktop) untuk pindah ke file sebelumnya/berikutnya.
- **Upload folder** (web & desktop): lewat tombol Baru → Upload folder, atau seret folder ke jendela. Susunan subfolder ikut dibuat.
- Android: video yang formatnya tidak didukung pemutar bawaan (misalnya MKV HEVC) bisa dibuka di **aplikasi lain** seperti VLC atau MX Player.
- **Cukup login sekali**: login disimpan di perangkat (APK: juga salinan terenkripsi di penyimpanan aplikasi Android) dan tidak hilang karena internet putus, timeout, atau update APK. Layar masuk hanya muncul lagi kalau kamu memilih **Keluar** atau Telegram sendiri mencabut sesinya (misalnya dikeluarkan lewat Telegram → Perangkat). File tetap aman di channel.
- **Jangan hapus atau edit pesan di channel itu secara manual**, karena di situlah data Drive-mu tersimpan.

## Pengaturan (sekali saja)
1. Ambil `api_id` & `api_hash` dari https://my.telegram.org → API development tools.
2. GitHub repo → Settings → Secrets and variables → Actions:
   - `TG_API_ID` = api_id
   - `TG_API_HASH` = api_hash

## APK Android
Setiap push ke `main` otomatis membangun APK (GitHub Actions → workflow **Build APK**).
Setiap Pull Request juga dibangun untuk dicek; APK uji coba ada di bagian *Artifacts* run tersebut (tidak dirilis).
Unduh `AwankuDrive.apk` dari halaman **Releases**. APK baru bisa dipasang menimpa versi lama tanpa kehilangan login.

### Update dari dalam aplikasi
APK mengecek versi baru saat dibuka (dan paling sering tiap 6 jam saat kembali dari latar), lalu menawarkan
**Update sekarang**: APK diunduh dan pemasang Android dibuka. Bisa juga lewat Penyimpanan → *Periksa pembaruan aplikasi*.
Info versi diambil dari `https://awanku-drive.vercel.app/api/update` (fungsi `api/update.js`), yang membaca Releases repo privat
ini memakai token di Vercel. Tidak ada token di dalam APK. Catatan "Yang baru" diambil dari pesan commit.

## Pindah dari link (jalan di server)

Menu **Baru > Tambah dari link**: tempel link Google Drive (file atau folder), Mega, Dropbox, Pixeldrain,
atau link unduhan langsung. Server GitHub Actions (workflow `Pindah dari link`, `server/transfer.js`) yang
mengunduh lalu mengunggah ke Drive dengan format yang sama seperti aplikasi, jadi tetap jalan walau HP mati
dan tidak memakai kuota HP. Folder ikut dengan semua subfoldernya.

Arsip (`.zip`, `.rar`, `.7z`, `.tar` dan turunannya, termasuk yang terbagi part) dibongkar di server GitHub dan hanya
isinya yang masuk ke folder tujuan; arsipnya sendiri tidak ikut tersimpan. Arsip yang terkunci sandi, rusak, atau
kurang part disimpan apa adanya dengan catatan alasannya (`server/arsip.js`).

- Antrean disimpan sebagai pesan catatan `#awkjob` di channel Drive. Aplikasi menambah catatan dan memicu
  workflow lewat `api/transfer.js` di Vercel; token GitHub tidak pernah ada di APK.
- Satu job GitHub maksimal 6 jam. Server berhenti sendiri sebelum batas itu lalu menjalankan dirinya lagi,
  melewati file yang sudah ada (nama + ukuran sama). Gagal di tengah jalan aman dilanjutkan.
- Server memakai login Telegram tersendiri ("Awanku Drive Server"), dibuat dari tombol **Sambungkan login
  server** di aplikasi dan disimpan sebagai secret `AWK_TG_SESSION`. Cabut kapan saja di Telegram >
  Pengaturan > Perangkat tanpa mengeluarkan aplikasi.

Pengaturan sekali:

1. Token GitHub di Vercel (`AWK_GITHUB_TOKEN`, atau token terpisah `AWK_ACTIONS_TOKEN`) perlu izin
   **Actions: Read and write** dan **Secrets: Read and write** untuk repo ini, selain Contents: Read-only.
2. Env Vercel `AWK_TRANSFER_KEY` = kunci yang tampil di aplikasi (Pindah dari link > Pengaturan server), lalu Redeploy.
3. Di aplikasi: **Sambungkan login server**. Opsional: kunci Google API (Drive API aktif) supaya folder
   Google Drive besar terbaca semua; tanpa kunci hanya 50 item per folder.

### Jalankan di VPS sendiri (opsional, bisa pilih negara)
Mesin GitHub selalu di Amerika. Supaya pemindahan jalan dari negara lain (misalnya Singapura, dekat server Telegram untuk akun Indonesia):
1. Buat VPS **Ubuntu 24.04**, region Singapura, RAM minimal 1 GB. Disk menentukan ukuran file terbesar yang bisa dipindah.
2. **Wajib dulu, karena repo ini publik:** Settings > Actions > General > *Require approval for all external contributors*,
   supaya PR orang lain tidak bisa menjalankan kode di VPS. Jangan setujui run dari PR yang tidak dikenal.
3. Settings > Actions > Runners > **New self-hosted runner** > Linux, salin token di baris `--token` (berlaku 1 jam).
4. Di VPS (sebagai root): `curl -fsSLO https://raw.githubusercontent.com/ahmfirdaus45-coder/awanku-drive/main/server/vps-setup.sh && bash vps-setup.sh TOKEN`
5. Settings > Secrets and variables > Actions > **Variables** > `AWK_RUNNER` = `awanku`.

Hapus variable `AWK_RUNNER` untuk kembali ke mesin GitHub. Lakukan juga kalau VPS-nya mati, karena pemindahan akan
terus menunggu VPS itu menyala.

## Web (Vercel) & Desktop
Project Vercel: **awanku-drive** → https://awanku-drive.vercel.app
1. Environment Variables (Production & Preview):
   - `VITE_TG_API_ID` dan `VITE_TG_API_HASH` (sama dengan secret GitHub di atas) untuk versi web.
   - `AWK_GITHUB_TOKEN`: fine-grained personal access token GitHub, hanya repo ini, izin **Contents: Read-only**. Dipakai untuk fitur update APK.
2. Redeploy. Untuk desktop: buka situsnya di Chrome/Edge → ikon **Install** di address bar.

## Situs & link folder (ala Cloudflare Pages)

Menu titik tiga sebuah folder > **Publikasikan sebagai situs/link**:

- **Situs web**: folder berisi `index.html` jadi situs di `awanku-drive.vercel.app/w/<token>/`. Subfolder,
  CSS/JS/gambar, alamat rapi tanpa `.html`, dan `404.html` didukung.
- **Halaman folder**: siapa pun yang punya link bisa menjelajah subfolder dan mengunduh isinya, tanpa akun.

Isi folder disalin (tanpa unggah ulang) ke channel privat bot bagikan, daftar isinya disimpan sebagai dokumen
`#awksite` di channel itu. **Perbarui isi** hanya menyalin file yang berubah dan menyunting daftar isi, jadi
alamatnya tetap. Disajikan `api/site.js` lewat CDN Vercel (halaman di-cache 1 menit, aset 10 menit, diperbarui
di latar). Halaman situs berjalan dengan CSP `sandbox` (asal terpisah), jadi skrip situs tidak bisa membaca data
aplikasi di alamat yang sama. Batas: file maks 20 MB (batas unduh Bot API). Butuh pengaturan yang sama dengan
link privat lewat bot (`AWK_SHARE_BOT_TOKEN`, `AWK_TRANSFER_KEY`, channel bot dipilih di aplikasi).

## Sambungan AniDrive
AniDrive (aplikasi streaming pribadi) membaca folder **AniDrive** di Awanku Drive langsung dari Telegram dengan login Telegram miliknya sendiri,
dan menyimpan riwayat tonton serta thumbnail di folder **AniDrive Data**. `api/anidrive.js` hanya memberi `api_id`/`api_hash`
(nilai yang sama dengan `VITE_TG_API_*`, yang memang sudah ada di kode web) ke domain AniDrive. Tidak ada sesi atau token yang dikirim.
Jangan hapus folder AniDrive Data kalau masih memakai AniDrive.

## Pengembangan lokal
```bash
cp .env.example .env   # isi api_id & api_hash
npm install
npm run dev
```
