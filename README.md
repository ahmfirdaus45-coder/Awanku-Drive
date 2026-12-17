# Awanku Drive

Penyimpanan cloud pribadi ala Google Drive dengan **kapasitas tanpa batas**, memakai akun Telegram kamu sebagai tempat penyimpanan.
Satu kode untuk **Web**, **Android (APK)**, dan **Desktop** (install dari browser).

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

## Web (Vercel) & Desktop
Project Vercel: **awanku-drive** → https://awanku-drive.vercel.app
1. Environment Variables (Production & Preview):
   - `VITE_TG_API_ID` dan `VITE_TG_API_HASH` (sama dengan secret GitHub di atas) untuk versi web.
   - `AWK_GITHUB_TOKEN`: fine-grained personal access token GitHub, hanya repo ini, izin **Contents: Read-only**. Dipakai untuk fitur update APK.
2. Redeploy. Untuk desktop: buka situsnya di Chrome/Edge → ikon **Install** di address bar.

## Pengembangan lokal
```bash
cp .env.example .env   # isi api_id & api_hash
npm install
npm run dev
```
