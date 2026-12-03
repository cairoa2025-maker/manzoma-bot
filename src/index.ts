import { DistrictBot } from './bot'
import { assertConfig, loadConfig } from './config'
import { DatasetStore } from './store'
import { TelegramClient } from './telegram'

function log(message: string): void {
  console.log(`[${new Date().toISOString()}] ${message}`)
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main(): Promise<void> {
  const config = loadConfig()
  assertConfig(config)

  // RUN_SECONDS > 0 يعني تشغيل مؤقت ثم خروج منظم (لـ GitHub Actions والبيئات الشبيهة).
  const deadline = config.runSeconds > 0 ? Date.now() + config.runSeconds * 1000 : Number.POSITIVE_INFINITY
  if (Number.isFinite(deadline)) {
    log(`وضع التشغيل المؤقت: ${config.runSeconds} ثانية ثم إغلاق منظم`)
  }

  const telegram = new TelegramClient(config.botToken)
  const store = new DatasetStore(config)
  const bot = new DistrictBot(config, telegram, store)

  const me = await telegram.call<{ username?: string; first_name?: string }>('getMe')
  log(`البوت يعمل: @${me.username ?? me.first_name ?? '?'}`)
  log(
    `مصدر البيانات: ${config.excelFile || config.driveFolderId || config.driveFileId || config.driveUrl}`,
  )
  log(`عمود الحي: ${config.districtColumn} — عمود الحالة: ${config.statusColumn} — علامة الرد: ${config.answerMarker}`)
  log(
    `عمود تاريخ رد المحافظة: ${config.replyColumn} — ملف الإكسل حتى العمود: ${config.exportLastColumn}`,
  )

  await telegram
    .setMyCommands([
      { command: 'start', description: 'بدء الاستخدام والمساعدة' },
      { command: 'districts', description: 'قائمة الأحياء' },
      { command: 'refresh', description: 'تحديث الملف من درايف' },
      { command: 'help', description: 'طريقة الاستخدام' },
    ])
    .catch(() => undefined)

  try {
    const { dataset, fromCache } = await store.get()
    log(
      `تم تحميل الملف: ${dataset.records.length} صف — ورقة "${dataset.sheetName}"${fromCache ? ' (ذاكرة مؤقتة)' : ''}`,
    )
  } catch (error) {
    log(`تحذير: تعذر تحميل الملف الآن (${error instanceof Error ? error.message : String(error)})`)
  }

  let offset = 0
  let failures = 0
  let running = true

  const stop = (): void => {
    running = false
    log('إيقاف البوت…')
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)

  while (running && Date.now() < deadline) {
    try {
      // لا ننتظر طويلاً قرب نهاية المدة حتى لا يتأخر الخروج.
      const remaining = Number.isFinite(deadline)
        ? Math.max(1, Math.min(50, Math.ceil((deadline - Date.now()) / 1000)))
        : 50
      const updates = await telegram.getUpdates(offset, remaining)
      failures = 0
      for (const update of updates) {
        offset = update.update_id + 1
        await bot.handleUpdate(update)
      }
    } catch (error) {
      failures += 1
      const message = error instanceof Error ? error.message : String(error)
      log(`خطأ في الاتصال بتليجرام: ${message}`)
      if (message.includes('409')) {
        log('تحذير: نسخة أخرى من البوت تعمل بنفس التوكن. أوقفها أولاً.')
      }
      await sleep(Math.min(30_000, 1_000 * failures))
    }
  }

  // تأكيد آخر تحديث معالج حتى لا يعيد تليجرام إرساله في التشغيل التالي.
  try {
    await telegram.getUpdates(offset, 0)
  } catch {
    // لا مشكلة: التشغيل التالي يستأنف من نفس النقطة.
  }

  log(running ? 'انتهت مدة التشغيل — إغلاق منظم' : 'تم إيقاف البوت')
}

// على GitHub Actions التسلسل يعتمد على نجاح المهمة، لذا نُعيد المحاولة عند فشل
// البدء (شبكة متعثرة أو 409 من نسخة سابقة) بدل الخروج من أول خطأ.
const START_ATTEMPTS = 3

async function runWithRetry(): Promise<void> {
  for (let attempt = 1; attempt <= START_ATTEMPTS; attempt += 1) {
    try {
      await main()
      return
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`فشل التشغيل (محاولة ${attempt}/${START_ATTEMPTS}): ${message}`)
      if (attempt === START_ATTEMPTS) {
        process.exit(1)
      }
      await sleep(15_000 * attempt)
    }
  }
}

runWithRetry().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
