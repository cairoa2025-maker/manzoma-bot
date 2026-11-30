# نشر البوت على Google Cloud (الطبقة المجانية)

هذا الدليل ينقل البوت من جهازك إلى سيرفر **e2-micro** المجاني، فيعمل 24/7 بدون أن يبقى جهازك مفتوحاً.

## ما تحصل عليه من الطبقة المجانية

| البند | القيمة |
|---|---|
| السيرفر | 1 × `e2-micro` (2 vCPU مشتركة، 1 GB RAM) |
| المناطق المسموحة | `us-central1` أو `us-west1` أو `us-east1` فقط |
| القرص | 30 GB **Standard** persistent disk |
| الخروج (Egress) | 1 GB / شهر من أمريكا الشمالية |
| التكلفة | 0 — بشرط عدم تجاوز الحدود أعلاه |

> البطاقة مطلوبة **للتحقق من الهوية فقط** عند تفعيل الفوترة؛ لا يُخصم شيء ما دام الاستخدام داخل الحدود.

---

## 1) إنشاء المشروع

1. افتح <https://console.cloud.google.com/>.
2. من الأعلى: **Select a project → New project** → الاسم `manzoma-bot` → **Create**.
3. **Billing → Link a billing account** وأضف البطاقة (تحقق فقط).

## 2) إنشاء السيرفر

### بالواجهة (Console)

**Compute Engine → VM instances → Create instance**، واضبط:

- **Name:** `manzoma-bot`
- **Region:** `us-central1` — **Zone:** `us-central1-a`
- **Machine type:** `e2-micro` ← مهم: `e2-micro` هي الوحيدة المجانية، لا تختر `e2-small`.
- **Boot disk:** **Change** → Ubuntu → **Ubuntu 24.04 LTS** → Boot disk type: **Standard persistent disk** → Size: **30 GB**
- **Firewall:** اترك HTTP/HTTPS **مغلقة** — البوت لا يحتاج أي منفذ داخل.
- **Create**

### أو بأمر واحد (أسرع)

افتح **Cloud Shell** (أيقونة `>_` أعلى اليمين) ونفّذ:

```bash
gcloud compute instances create manzoma-bot \
  --zone=us-central1-a \
  --machine-type=e2-micro \
  --image-family=ubuntu-2404-lts-amd64 \
  --image-project=ubuntu-os-cloud \
  --boot-disk-size=30GB \
  --boot-disk-type=pd-standard
```

## 3) رفع ملفات البوت

ملف `manzoma-bot.tar.gz` جاهز داخل مجلد `telegram-bot/` (بدون `.env` وبدون `node_modules`).

1. في **Cloud Shell**: زر **⋮ (More) → Upload** → اختر `manzoma-bot.tar.gz`.
2. انسخه للسيرفر وادخل إليه:

```bash
gcloud compute scp ~/manzoma-bot.tar.gz manzoma-bot:/tmp/ --zone=us-central1-a
gcloud compute ssh manzoma-bot --zone=us-central1-a
```

3. على السيرفر:

```bash
sudo mkdir -p /opt/manzoma-bot
sudo tar xzf /tmp/manzoma-bot.tar.gz -C /opt/manzoma-bot
ls /opt/manzoma-bot
```

## 4) التشغيل

```bash
sudo bash /opt/manzoma-bot/deploy/google-cloud/setup.sh
```

سيسألك عن **توكن البوت** (لن يظهر أثناء اللصق — الصق بـ `Ctrl+Shift+V` أو زر الفأرة الأيمن ثم Enter) وعن **رابط مجلد درايف**، ثم يقوم تلقائياً بـ:

- إنشاء `.env` بصلاحيات 600
- إضافة **swap بحجم 2 GB** (لأن ذاكرة e2-micro = 1 GB فقط)
- تثبيت **Bun** في `/usr/local/bin/bun`
- تثبيت حزم المشروع
- تسجيل خدمة `manzoma-bot` وتشغيلها مع إعادة تشغيل تلقائي عند أي توقف أو إعادة إقلاع

## 5) التأكد من عمله

```bash
systemctl status manzoma-bot --no-pager
journalctl -u manzoma-bot -f
```

يجب أن ترى:

```
البوت يعمل: @manzoma2026_bot
تم تحميل الملف: 97495 صف — ورقة "Sheet1"
```

إن ظهر خطأ `409` فالسبب أن نسخة أخرى (على جهازك) لا تزال تعمل — أوقفها.

## 6) إيقاف النسخة المحلية على جهازك (إلزامي)

تليجرام يسمح بنسخة واحدة فقط. بعد نجاح السيرفر، أوقف نسخة ويندوز — أخبرني وأوقفها، أو نفّذ من Git Bash:

```bash
powershell.exe -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { \$_.CommandLine -like '*src/index.ts*' } | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force }"
```

---

## إدارة يومية

| المهمة | الأمر (على السيرفر) |
|---|---|
| الحالة | `systemctl status manzoma-bot --no-pager` |
| آخر السجل | `journalctl -u manzoma-bot -n 100 --no-pager` |
| متابعة مباشرة | `journalctl -u manzoma-bot -f` |
| إعادة تشغيل | `sudo systemctl restart manzoma-bot` |
| إيقاف / تشغيل | `sudo systemctl stop manzoma-bot` / `sudo systemctl start manzoma-bot` |

**تحديث الكود:** ارفع `manzoma-bot.tar.gz` جديداً وأعد الخطوة 3 ثم:

```bash
sudo bash /opt/manzoma-bot/deploy/google-cloud/setup.sh
```

`.env` وبياناتك تبقى كما هي (الملف غير موجود داخل الأرشيف).

**تحديث البيانات:** لا شيء تفعله — البوت ينزّل أحدث ملف من درايف كل 10 دقائق، و`/refresh` يحدّثه فوراً.

## ملاحظات مهمة لهذا البوت

- **الذاكرة:** تحميل الملف (12 MB و97 ألف صف) يستهلك 600–800 MB. لذلك ضبطنا `CACHE_TTL_SECONDS=600` وأضفنا 2 GB swap و`--smol` في خدمة systemd. لو ظهر `Out of memory` في السجل: ارفع swap إلى 3 GB أو غيّر النوع إلى `e2-small` (مدفوع ~13$/شهر) — نفس القرص والبيانات تبقى.
- **الخروج 1 GB/شهر:** إرسال ملفات Excel/KML لتليجرام يُحسب خروجاً. الاستخدام العادي أقل بكثير، لكن لو أرسلت ملفات ضخمة كثيراً فقد تتجاوز الحد بتكلفة بسيطة. يمكنك تقييد المستخدمين بـ `TELEGRAM_ALLOWED_USER_IDS` في `.env`.
- **لا منافذ ولا webhook:** البوت يستخدم long polling، أي اتصال صادر فقط — لا تفتح جدار الحماية ولا HTTPS.
- **درايف يبقى مشاركاً:** لا يوجد `GOOGLE_API_KEY`، فالبوت يقرأ المجلد عبر الرابط العام؛ لو أُلغيت المشاركة سيتوقف التحميل.

## استكشاف الأخطاء

| العرض | السبب / الحل |
|---|---|
| `409 Conflict` في السجل | نسخة أخرى تعمل — أوقف نسخة جهازك |
| `تعذر تنزيل الملف` أو رسالة عن HTML | مشاركة مجلد درايف ليست «أي شخص لديه الرابط» |
| `إعداد ناقص` | `sudo nano /opt/manzoma-bot/.env` وأكمل القيم |
| الخدمة تتوقف بعد دقائق | `journalctl -u manzoma-bot -n 200 --no-pager` — غالباً نفاد ذاكرة |
| `bun: command not found` | `sudo ln -sf /opt/bun/bin/bun /usr/local/bin/bun` |
| فشل أمر `gcloud compute scp` | تأكد أن اسم المنطقة `--zone` مطابق لما أنشأته |
