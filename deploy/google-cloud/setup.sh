#!/usr/bin/env bash
# تثبيت وتشغيل بوت الأحياء على سيرفر Google Cloud e2-micro (Ubuntu 22.04/24.04)
#
# الاستخدام:
#   sudo bash /opt/manzoma-bot/deploy/google-cloud/setup.sh
#
# إن لم يكن /opt/manzoma-bot/.env موجوداً سيسألك عن التوكن ورابط درايف ويكتب الملف.
set -euo pipefail

APP_DIR="${1:-/opt/manzoma-bot}"
SERVICE="manzoma-bot"
RUN_USER="bot"
SWAP_MB=2048

if [ "$(id -u)" -ne 0 ]; then
  echo "شغّل السكربت بـ sudo: sudo bash $0" >&2
  exit 1
fi

if [ ! -f "$APP_DIR/src/index.ts" ]; then
  echo "لم أجد المشروع في $APP_DIR — انسخ ملفات البوت إلى هذا المجلد أولاً." >&2
  exit 1
fi

# ── ملف الإعدادات ─────────────────────────────────────────────
if [ ! -f "$APP_DIR/.env" ]; then
  if [ -t 0 ] && [ -z "${TELEGRAM_BOT_TOKEN:-}" ]; then
    echo "لم أجد $APP_DIR/.env — سأنشئه الآن."
    read -rsp "الصق توكن البوت ثم Enter (لن يظهر أثناء اللصق): " TELEGRAM_BOT_TOKEN
    echo
    read -rp  "الصق رابط مجلد (أو ملف) درايف ثم Enter: " GOOGLE_DRIVE_URL
  fi
  if [ -z "${TELEGRAM_BOT_TOKEN:-}" ] || [ -z "${GOOGLE_DRIVE_URL:-}" ]; then
    echo "إعداد ناقص: أنشئ $APP_DIR/.env من .env.example وضع TELEGRAM_BOT_TOKEN و GOOGLE_DRIVE_URL." >&2
    exit 1
  fi
  umask 077
  {
    printf 'TELEGRAM_BOT_TOKEN=%s\n' "$TELEGRAM_BOT_TOKEN"
    printf 'GOOGLE_DRIVE_URL=%s\n' "$GOOGLE_DRIVE_URL"
    printf 'CACHE_TTL_SECONDS=600\n'
    printf 'ANSWER_MARKER=المركز الرئيسي\n'
    printf 'DISTRICT_COLUMN=X\nSTATUS_COLUMN=AH\nLAT_COLUMN=C\nLON_COLUMN=D\nLEGAL_COLUMN=V\n'
  } > "$APP_DIR/.env"
  echo "تم إنشاء .env"
fi

# إصلاح أسطر ويندوز (CRLF) لو نُقل الملف من جهاز ويندوز
sed -i 's/\r$//' "$APP_DIR/.env"
chmod 600 "$APP_DIR/.env"

echo "== 1/6 تحديث الحزم الأساسية =="
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates

echo "== 2/6 تهيئة swap (${SWAP_MB}MB) — ذاكرة e2-micro هي 1GB فقط =="
if ! swapon --show=NAME --noheadings | grep -q '/swapfile'; then
  if ! fallocate -l "${SWAP_MB}M" /swapfile 2>/dev/null; then
    dd if=/dev/zero of=/swapfile bs=1M count="$SWAP_MB" status=none
  fi
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo 'vm.swappiness=10' > /etc/sysctl.d/99-manzoma-swap.conf
  sysctl -q -p /etc/sysctl.d/99-manzoma-swap.conf
fi

echo "== 3/6 تثبيت Bun =="
if [ ! -x /usr/local/bin/bun ]; then
  export BUN_INSTALL=/opt/bun
  curl -fsSL https://bun.sh/install | bash
  ln -sf /opt/bun/bin/bun /usr/local/bin/bun
fi
/usr/local/bin/bun --version

echo "== 4/6 مستخدم الخدمة والصلاحيات =="
if ! id -u "$RUN_USER" >/dev/null 2>&1; then
  useradd --system --create-home --shell /usr/sbin/nologin "$RUN_USER"
fi
chown -R "$RUN_USER":"$RUN_USER" "$APP_DIR"

echo "== 5/6 تثبيت حزم المشروع =="
sudo -u "$RUN_USER" env HOME="/home/$RUN_USER" bash -c "cd '$APP_DIR' && /usr/local/bin/bun install --production"

echo "== 6/6 تسجيل الخدمة وتشغيلها =="
install -m 644 "$APP_DIR/deploy/google-cloud/manzoma-bot.service" "/etc/systemd/system/$SERVICE.service"
systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null
systemctl restart "$SERVICE"
sleep 12

echo
echo "── الحالة ──"
systemctl --no-pager --full status "$SERVICE" || true
echo
echo "── آخر السجل ──"
journalctl -u "$SERVICE" -n 20 --no-pager || true
echo
echo "الذاكرة:"
free -h
echo
echo "تابع السجل المباشر بالأمر: journalctl -u $SERVICE -f"
