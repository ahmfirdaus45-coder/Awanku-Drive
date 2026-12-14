# Awanku Drive

Penyimpanan cloud pribadi ala Google Drive dengan **kapasitas tanpa batas**, memakai akun Telegram kamu sebagai tempat penyimpanan.
Satu kode untuk **Web**, **Android (APK)**, dan **Desktop** (install dari browser).

## Cara kerja singkat
- Login pakai akun Telegram (nomor HP + kode OTP, plus kata sandi 2 langkah kalau ada).
- App membuat channel privat **"Awanku Drive"** di akunmu. Semua file & folder disimpan sebagai pesan di sana.
- File > ~1,9 GB otomatis dipecah jadi beberapa bagian, lalu disatukan lagi saat diunduh/diputar.
- Video & audio bisa **streaming** (bisa loncat ke menit mana pun) lewat service worker, tanpa menunggu unduhan selesai.
- **Jangan hapus atau edit pesan di channel itu secara manual**, karena di situlah data Drive-mu tersimpan.

## Pengaturan (sekali saja)
1. Ambil `api_id` & `api_hash` dari https://my.telegram.org → API development tools.
2. GitHub repo → Settings → Secrets and variables → Actions:
   - `TG_API_ID` = api_id
   - `TG_API_HASH` = api_hash

## APK Android
Setiap push ke `main` otomatis membangun APK (GitHub Actions → workflow **Build APK**).
Unduh `AwankuDrive.apk` dari halaman **Releases**. APK baru bisa dipasang menimpa versi lama tanpa kehilangan login.

## Web (Vercel) & Desktop
1. Import repo ini di Vercel (framework: Vite).
2. Tambahkan Environment Variables: `VITE_TG_API_ID` dan `VITE_TG_API_HASH`.
3. Deploy. Untuk desktop: buka situsnya di Chrome/Edge → ikon **Install** di address bar.

## Pengembangan lokal
```bash
cp .env.example .env   # isi api_id & api_hash
npm install
npm run dev
```
