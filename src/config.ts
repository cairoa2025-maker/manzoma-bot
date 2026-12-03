export type Config = {
  botToken: string
  driveFileId: string
  driveFolderId: string
  driveUrl: string
  apiKey: string
  excelFile: string
  cacheTtlMs: number
  answerMarker: string
  districtColumn: string
  statusColumn: string
  latColumn: string
  lonColumn: string
  legalColumn: string
  /** عمود تاريخ رد المحافظة (J) المستخدم في فلتر "آخر تاريخ". */
  replyColumn: string
  /** آخر عمود يُشمل في ملف الإكسل المُرسل (K افتراضياً). */
  exportLastColumn: string
  allowedUserIds: number[]
  /** مدة التشغيل بالثواني ثم خروج منظم (0 = بلا حد، للتشغيل الدائم). */
  runSeconds: number
}

function text(value: string | undefined): string {
  return (value ?? '').trim()
}

function int(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(text(value), 10)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  return {
    botToken: text(env.TELEGRAM_BOT_TOKEN),
    driveFileId: text(env.GOOGLE_DRIVE_FILE_ID),
    driveFolderId: text(env.GOOGLE_DRIVE_FOLDER_ID),
    driveUrl: text(env.GOOGLE_DRIVE_URL),
    apiKey: text(env.GOOGLE_API_KEY),
    excelFile: text(env.EXCEL_FILE),
    cacheTtlMs: int(env.CACHE_TTL_SECONDS, 120) * 1000,
    answerMarker: text(env.ANSWER_MARKER) || 'المركز الرئيسي',
    districtColumn: text(env.DISTRICT_COLUMN).toUpperCase() || 'X',
    statusColumn: text(env.STATUS_COLUMN).toUpperCase() || 'AH',
    latColumn: text(env.LAT_COLUMN).toUpperCase() || 'C',
    lonColumn: text(env.LON_COLUMN).toUpperCase() || 'D',
    legalColumn: text(env.LEGAL_COLUMN).toUpperCase() || 'V',
    replyColumn: text(env.REPLY_COLUMN).toUpperCase() || 'J',
    exportLastColumn: text(env.EXPORT_LAST_COLUMN).toUpperCase() || 'K',
    allowedUserIds: text(env.TELEGRAM_ALLOWED_USER_IDS)
      .split(',')
      .map((id) => Number.parseInt(id.trim(), 10))
      .filter((id) => Number.isFinite(id)),
    runSeconds: Math.max(0, int(env.RUN_SECONDS, 0)),
  }
}

/** يرمي خطأ واضحاً قبل تشغيل البوت إذا كان الإعداد ناقصاً. */
export function assertConfig(config: Config): void {
  const problems: string[] = []
  if (!config.botToken) problems.push('TELEGRAM_BOT_TOKEN غير مضبوط')
  if (!config.driveFileId && !config.driveFolderId && !config.driveUrl && !config.excelFile) {
    problems.push('حدد مصدر الملف: GOOGLE_DRIVE_URL (ملف أو مجلد) أو GOOGLE_DRIVE_FILE_ID أو GOOGLE_DRIVE_FOLDER_ID أو EXCEL_FILE')
  }
  if (problems.length > 0) {
    throw new Error(`إعداد ناقص:\n- ${problems.join('\n- ')}\nراجع ملف .env (انسخه من .env.example)`)
  }
}

/** يحوّل حرف عمود (X) إلى فهرس يبدأ من صفر (23). */
export function columnLetterToIndex(letter: string): number {
  const clean = letter.trim().toUpperCase()
  if (!/^[A-Z]{1,3}$/.test(clean)) throw new Error(`حرف عمود غير صالح: ${letter}`)
  let index = 0
  for (const char of clean) index = index * 26 + (char.charCodeAt(0) - 64)
  return index - 1
}

export function columnIndexToLetter(index: number): string {
  let n = index + 1
  let out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}
