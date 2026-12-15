# Awanku Drive

Penyimpanan cloud pribadi ala Google Drive dengan **kapasitas tanpa batas**, memakai akun Telegram kamu sebagai tempat penyimpanan.
Satu kode untuk **Web**, **Android (APK)**, dan **Desktop** (install dari browser).

## Cara kerja singkat
- Login pakai akun Telegram (nomor HP + kode OTP, plus kata sandi 2 langkah kalau ada).
- App membuat channel privat **"Awanku Drive"** di akunmu. Semua file & folder disimpan sebagai pesan di sana.
- File > ~1,9 GB otomatis dipecah jadi beberapa bagian, lalu disatukan lagi saat diunduh/diputar.
- Video & audio bisa **streaming** (bisa loncat ke menit mana pun) lewat service worker, tanpa menunggu unduhan selesai.
- **Jangan hapus atau edit pesan di channel itu secara manual**, karena di situlah data Drive-mu tersimpan.

## Fitur
- Folder, ganti nama, bintang, pindahkan, sampah (bisa dipulihkan), hapus permanen, pencarian.
- **Pilih banyak**: tekan lama sebuah file (HP), atau Ctrl/Shift + klik (desktop), lalu beri bintang, pindahkan, unduh, buang ke sampah, atau pulihkan sekaligus.
- **Upload paralel**: sampai 3 file kecil diunggah bersamaan; file besar diunggah sendiri dengan 3 potongan paralel.
- **Upload folder** (web/desktop): lewat tombol Baru → Upload folder, atau seret folder ke jendela. Struktur foldernya ikut dibuat.
- Upload tahan putus: kalau sinyal hilang ditunggu otomatis, dan upload yang terputus bisa dilanjutkan dari bagian terakhir.
- **Langsung tampil**: daftar file & thumbnail disimpan di perangkat, jadi app terbuka cepat lalu diperbarui dari Telegram di belakang.
- Pratinjau gambar, PDF, teks; streaming video & audio. Geser kiri/kanan (atau tombol panah) untuk file sebelumnya/berikutnya.
- Android: terima file dari menu **Bagikan** aplikasi lain (Google Drive, Dropbox, OneDrive, galeri, dll.), notifikasi progres, tetap jalan di latar.
- Kalau sesi login dicabut dari Telegram (Perangkat → akhiri sesi), app otomatis kembali ke layar masuk.

### Pintasan keyboard (desktop)
| Tombol | Fungsi |
| --- | --- |
| Ctrl/Shift + klik | Pilih beberapa item |
| Ctrl + A | Pilih semua di folder ini |
| Delete | Pindahkan yang dipilih ke sampah |
| Esc | Batal pilih / tutup pratinjau |
| ← / → | File sebelumnya / berikutnya di pratinjau |

## Pengaturan (sekali saja)
1. Ambil `api_id` & `api_hash` dari https://my.telegram.org → API development tools.
2. GitHub repo → Settings → Secrets and variables → Actions:
   - `TG_API_ID` = api_id
   - `TG_API_HASH` = api_hash

## APK Android
Setiap push ke `main` otomatis membangun APK (GitHub Actions → workflow **Build APK**). Pull request dicek dulu lewat workflow **Cek build**.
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
