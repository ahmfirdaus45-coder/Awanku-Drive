#!/usr/bin/env bash
# Siapkan VPS (Ubuntu) untuk menjalankan "Pindah dari link" sebagai GitHub self-hosted runner.
# Pakai: jalankan sebagai root di VPS baru, dengan token dari
#   GitHub repo > Settings > Actions > Runners > New self-hosted runner (Linux x64), baris --token
#   bash vps-setup.sh TOKEN
set -euo pipefail
TOKEN="${1:?Tempel token runner dari halaman New self-hosted runner}"
REPO_URL="https://github.com/ahmfirdaus45-coder/awanku-drive"

apt-get update -qq
apt-get install -y -qq curl jq aria2 megatools ffmpeg python3-pip > /dev/null
python3 -m pip install --quiet --break-system-packages gdown

# Swap 2 GB supaya VPS kecil (1 GB RAM) tidak kehabisan memori
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

id awk >/dev/null 2>&1 || useradd -m -s /bin/bash awk
echo 'awk ALL=(ALL) NOPASSWD: /usr/bin/apt-get' > /etc/sudoers.d/awk && chmod 440 /etc/sudoers.d/awk

VER=$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest | jq -r .tag_name | sed 's/^v//')
sudo -u awk bash -c "mkdir -p ~/runner && cd ~/runner && \
  curl -fsSL -o r.tgz https://github.com/actions/runner/releases/download/v$VER/actions-runner-linux-x64-$VER.tar.gz && \
  tar xzf r.tgz && rm r.tgz && \
  ./config.sh --unattended --url $REPO_URL --token $TOKEN --name awanku-vps --labels awanku --replace"
cd /home/awk/runner && ./svc.sh install awk && ./svc.sh start
echo "Selesai. Runner 'awanku-vps' aktif. Isi variable repo AWK_RUNNER = awanku"
