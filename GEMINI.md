# Awanku Drive: yang perlu diketahui pemeriksa

Penyimpanan cloud pribadi dengan Telegram sebagai tempat file (file besar dipecah). `src/` = aplikasi web, `api/` = fungsi Vercel,
`server/` = pemindahan file & subtitel di GitHub Actions, `android/` = aplikasi Android (Capacitor + TDLib), `test/` = tes.

Aturan pemilik (pelanggaran = penting):

- Pemindahan dan pengolahan file tidak boleh jalan di Vercel.
- Log GitHub Actions terbuka untuk umum: nama file, tautan, dan nomor telepon harus disamarkan (`samar()`/`bersih()`).
- Kunci, sandi, token, dan sesi Telegram tidak boleh masuk repo atau log.
- File pengguna tidak boleh terhapus atau terunggah dua kali kalau proses putus di tengah.
- `git.deploymentEnabled` di `vercel.json` hanya diubah oleh workflow rilis.
