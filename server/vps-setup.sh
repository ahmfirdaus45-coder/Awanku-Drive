#!/usr/bin/env bash
# Siapkan VPS (Ubuntu) untuk menjalankan "Pindah dari link" sebagai GitHub self-hosted runner.
# Pakai (sebagai root): bash vps-setup.sh TOKEN
#   TOKEN dari GitHub repo > Settings > Actions > Runners > New self-hosted runner (Linux), baris --token
# Aman dijalankan ulang (misalnya setelah alat unduh perlu diperbarui).
set -euo pipefail
TOKEN="${1:?Tempel token runner dari halaman New self-hosted runner}"
REPO_URL="https://github.com/ahmfirdaus45-coder/awanku-drive"
[ "$(id -u)" = 0 ] || { echo "Jalankan sebagai root"; exit 1; }
case "$(uname -m)" in
  x86_64) ARCH=x64 ;;
  aarch64) ARCH=arm64 ;;
  *) echo "Jenis prosesor $(uname -m) tidak didukung"; exit 1 ;;
esac

echo "1/4 Memasang alat"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq git curl jq gh aria2 megatools ffmpeg p7zip-full python3-pip > /dev/null
apt-get install -y -qq unrar > /dev/null || echo "unrar tidak tersedia: arsip .rar disimpan apa adanya"
python3 -m pip install --quiet --upgrade --break-system-packages gdown

echo "2/4 Menyiapkan swap 2 GB"
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile > /dev/null && swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "3/4 Memasang runner GitHub"
# Akun khusus tanpa hak root: kode pemindahan tidak bisa mengubah sistem VPS
id awk > /dev/null 2>&1 || useradd -m -s /bin/bash awk
rm -f /etc/sudoers.d/awk
DIR=/home/awk/runner
if [ -f "$DIR/svc.sh" ]; then (cd "$DIR" && { ./svc.sh stop || true; ./svc.sh uninstall || true; }) > /dev/null 2>&1; fi
VER=$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest | jq -r .tag_name | sed 's/^v//')
sudo -u awk mkdir -p "$DIR"
sudo -u awk curl -fsSL -o "$DIR/r.tgz" "https://github.com/actions/runner/releases/download/v$VER/actions-runner-linux-$ARCH-$VER.tar.gz"
sudo -u awk tar xzf "$DIR/r.tgz" -C "$DIR"
rm -f "$DIR/r.tgz"
"$DIR/bin/installdependencies.sh" > /dev/null
cd "$DIR"
sudo -u awk rm -f .runner .credentials .credentials_rsaparams
sudo -u awk ./config.sh --unattended --url "$REPO_URL" --token "$TOKEN" --name awanku-vps --labels awanku --replace

echo "4/4 Menyalakan"
./svc.sh install awk > /dev/null
./svc.sh start > /dev/null
echo "Selesai. Sekarang isi variable repo AWK_RUNNER = awanku"
