#!/bin/sh
# Langkah "Ignored Build Step" Vercel (ignoreCommand di vercel.json; Vercel membatasi perintah itu 256 karakter,
# jadi logikanya di sini). Keluar 0 = lewati build, 1 = bangun. Tidak boleh keluar dengan kode lain: Vercel
# menganggapnya deployment gagal (25-27 Des: commit deploy terakhir tidak ada di salinan repo Vercel, git diff 128).
prev="${VERCEL_GIT_PREVIOUS_SHA:-HEAD^}"
[ "${VERCEL_GIT_PREVIOUS_SHA}" != "${VERCEL_GIT_COMMIT_SHA}" ] || exit 1
git cat-file -e "${prev}^{commit}" 2>/dev/null || exit 1
git diff --quiet "$prev" HEAD -- . ':(exclude)android' ':(exclude)test' ':(exclude).github' ':(exclude)README.md' && exit 0
exit 1
