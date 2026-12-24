# Catatan untuk Claude

- Merge ke `main` tidak langsung tayang di Vercel. Perubahan dirilis sekaligus sekitar 09.00 dan 15.00 WIB lewat
  workflow `rilis-vercel.yml`. Jalankan workflow itu (`gh workflow run rilis-vercel.yml`) hanya kalau pemilik repo
  minta dirilis sekarang.
- Jangan ubah `git.deploymentEnabled` di `vercel.json` dengan tangan; nilainya diatur workflow itu.
- Branch dan Pull Request sengaja tidak punya pratinjau Vercel.
