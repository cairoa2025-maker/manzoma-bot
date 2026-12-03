import { districtKey, normalizeArabic } from './arabic'
import type { Dataset, RecordRow } from './types'

/** نطاق حالة الرد المطلوب. */
export type StatusFilter = 'pending' | 'answered' | 'all'

/** قيم العمود V (القانوني) المدعومة في البحث. */
export type LegalFilter = 'قانوني' | 'غير قانوني' | 'قانوني مؤقت'

export const LEGAL_VALUES: LegalFilter[] = ['قانوني', 'غير قانوني', 'قانوني مؤقت']

export type District = { name: string; key: string; total: number; pending: number }

export type Query = {
  districtText: string
  wantKml: boolean
  status: StatusFilter
  legal: LegalFilter | null
  /** طلب "مرفوض" أو "إعادة إرسال" (حالة المتغير AH تحتوي "إعادة الدراسة"). */
  resend: boolean
}

const KML_PATTERN = /\bkml\b|كمل|ك\.?م\.?ل|خريط|خريطه|خريطة|\bmap\b/i
// لا يعمل \b مع الحروف العربية، لذلك نستخدم حدود المسافات.
const ALL_PATTERN = /(^|\s)(الكل|كل\s+المتغيرات|جميع\s+المتغيرات|all)($|\s)/i
const PENDING_PATTERN = /لم\s+يتم\s+الرد|لم\s+يرد|بدون\s+رد|غير\s+مردود/
const ANSWERED_PATTERN = /(^|\s)(تم\s+الرد|مردود)($|\s)/
// "إعادة إرسال" بعد التطبيع تصبح "اعاده ارسال" (الهمزات والتاء المربوطة تُوحَّد).
const RESEND_PATTERN = /مرفوض|(^|\s)رفض($|\s)|اعاده\s+(ال)?ارسال/
/** القيمة التي تعني أن المتغير أُعيد إرساله (مرفوض) في العمود AH. */
const RESEND_STATUS = 'اعاده الدراسه'

export function statusText(status: StatusFilter): string {
  if (status === 'answered') return 'تم الرد فقط'
  if (status === 'all') return 'كل المتغيرات'
  return 'لم يتم الرد فقط'
}

/** يكتشف قيمة العمود V المطلوبة من نص الرسالة. */
export function detectLegal(input: string): LegalFilter | null {
  const normalized = normalizeArabic(input)
  // normalizeArabic يحوّل «ؤ» إلى «و»، لذا نطابق الشكل المطبَّع.
  if (/قانوني\s*موقت/.test(normalized)) return 'قانوني مؤقت'
  if (/غير\s+قانوني/.test(normalized)) return 'غير قانوني'
  if (/قانوني/.test(normalized)) return 'قانوني'
  return null
}

/**
 * يستخرج نية المستخدم من نص الرسالة:
 * - الحالة: "تم الرد" / "لم يتم الرد" / "الكل"، والافتراضي "لم يتم الرد".
 *   عند وجود فلتر قانوني يكون الافتراضي "تم الرد".
 * - العمود V: قانوني / غير قانوني / قانوني مؤقت.
 */
export function parseQuery(input: string): Query {
  const raw = input.trim()
  const normalized = normalizeArabic(raw)
  const wantKml = KML_PATTERN.test(normalized) || KML_PATTERN.test(raw)
  const legal = detectLegal(raw)
  const resend = RESEND_PATTERN.test(normalized)

  let status: StatusFilter
  if (PENDING_PATTERN.test(normalized)) status = 'pending'
  else if (ANSWERED_PATTERN.test(normalized)) status = 'answered'
  else if (ALL_PATTERN.test(normalized) || ALL_PATTERN.test(raw)) status = 'all'
  else status = legal && !resend ? 'answered' : 'pending'

  const cleaned = raw
    .replace(/^\/\w+(@\w+)?/g, ' ')
    .replace(/\bkml\b/gi, ' ')
    .replace(/ك\.?م\.?ل/gi, ' ')
    .replace(/خريط[هة]/g, ' ')
    .replace(/قانون[يى]\s*م[ؤو]قت/g, ' ')
    .replace(/غير\s+قانون[يى]/g, ' ')
    .replace(/قانون[يى]/g, ' ')
    .replace(/[اإ]عادة\s*(ال)?[اإ]رسال/g, ' ')
    .replace(/اعاد[هة]\s*(ال)?ارسال/g, ' ')
    .replace(/مرفوض/g, ' ')
    .replace(/(^|\s)رفض(?=\s|$)/g, ' ')
    .replace(/لم\s+يتم\s+الرد|لم\s+يرد|بدون\s+رد|غير\s+مردود/g, ' ')
    .replace(/(^|\s)(تم\s+الرد|مردود)(?=\s|$)/g, ' ')
    .replace(/(^|\s)الكل($|\s)/g, ' ')
    .replace(/كل\s+المتغيرات/g, ' ')
    .replace(/جميع\s+المتغيرات/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  return { districtText: cleaned, wantKml, status, legal, resend }
}

export function listDistricts(dataset: Dataset): District[] {
  const map = new Map<string, District>()
  for (const record of dataset.records) {
    const key = districtKey(record.district)
    if (!key) continue
    const existing = map.get(key)
    if (existing) {
      existing.total += 1
      if (!record.answered) existing.pending += 1
    } else {
      map.set(key, {
        name: record.district.trim(),
        key,
        total: 1,
        pending: record.answered ? 0 : 1,
      })
    }
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'ar'))
}

export type DistrictMatch = { district: District | null; candidates: District[] }

/**
 * يطابق اسم الحي مع النص المُرسل:
 * 1) تطابق تام، 2) اسم الحي داخل الرسالة (الأطول أولاً)، 3) الرسالة جزء من اسم الحي.
 */
export function matchDistrict(dataset: Dataset, input: string): DistrictMatch {
  const districts = listDistricts(dataset)
  const queryKey = districtKey(input)
  if (!queryKey) return { district: null, candidates: [] }

  const exact = districts.find((district) => district.key === queryKey)
  if (exact) return { district: exact, candidates: [exact] }

  const insideMessage = districts
    .filter((district) => district.key.length >= 3 && ` ${queryKey} `.includes(` ${district.key} `))
    .sort((a, b) => b.key.length - a.key.length)
  if (insideMessage.length > 0) {
    return { district: insideMessage[0]!, candidates: insideMessage.slice(0, 8) }
  }

  const queryInsideKeyword = districts.filter(
    (district) => queryKey.length >= 3 && district.key.includes(queryKey),
  )
  if (queryInsideKeyword.length === 1) {
    return { district: queryInsideKeyword[0]!, candidates: queryInsideKeyword }
  }
  if (queryInsideKeyword.length > 1) {
    return { district: null, candidates: queryInsideKeyword.slice(0, 8) }
  }

  const tokens = queryKey.split(' ').filter((token) => token.length >= 2)
  const partial = districts.filter((district) => tokens.every((token) => district.key.includes(token)))
  if (partial.length === 1) return { district: partial[0]!, candidates: partial }
  return { district: null, candidates: partial.slice(0, 8) }
}

export type DistrictRows = {
  rows: RecordRow[]
  total: number
  answered: number
  pending: number
  latest?: string | null
  /** عدد صفوف "مرفوض" كلها قبل حصرها في يوم واحد. */
  rejected?: number
}

/** يفلتر صفوف الحي حسب نطاق حالة الرد والعمود V (القانوني). */
export function rowsForDistrict(
  dataset: Dataset,
  district: District,
  status: StatusFilter = 'pending',
  legal: LegalFilter | null = null,
): DistrictRows {
  const all = dataset.records.filter((record) => districtKey(record.district) === district.key)
  const answered = all.filter((record) => record.answered).length

  let rows = all
  if (status === 'answered') rows = all.filter((record) => record.answered)
  else if (status === 'pending') rows = all.filter((record) => !record.answered)

  if (legal) {
    // مطابقة تامة حتى لا يشمل "قانوني" الصفوف المسجلة "غير قانوني".
    const target = normalizeArabic(legal)
    rows = rows.filter((record) => normalizeArabic(record.legal) === target)
  }

  return { rows, total: all.length, answered, pending: all.length - answered }
}

/** هل قيمة العمود AH تعني أن المتغير أُعيد إرساله (مرفوض)؟ */
export function isResendStatus(status: string): boolean {
  return normalizeArabic(status).includes(RESEND_STATUS)
}

/** أحدث تاريخ رد محافظة (YYYY-MM-DD) داخل الصفوف، أو null. */
export function latestReplyDate(rows: RecordRow[]): string | null {
  let latest = ''
  for (const row of rows) {
    if (row.replyDate && row.replyDate > latest) latest = row.replyDate
  }
  return latest || null
}

/** نطاق طلب "مرفوض": كل الصفوف المرفوضة أو صفوف أحدث تاريخ رد محافظة فقط. */
export type ResendScope = 'latest' | 'all'

/**
 * صفوف "مرفوض / إعادة إرسال": العمود AH يحتوي "إعادة الدراسة"، ولم يتم الرد عليها بعد.
 * - scope = "latest" (الافتراضي): محصورة على أحدث تاريخ رد محافظة (العمود J) في هذه الصفوف.
 * - scope = "all": كل الصفوف المرفوضة بغض النظر عن التاريخ.
 */
export function resendRowsForDistrict(
  dataset: Dataset,
  district: District,
  legal: LegalFilter | null = null,
  scope: ResendScope = 'latest',
): DistrictRows {
  const all = dataset.records.filter((record) => districtKey(record.district) === district.key)
  const answered = all.filter((record) => record.answered).length

  const rejected = all.filter((record) => isResendStatus(record.status) && !record.answered)
  const latest = latestReplyDate(rejected) ?? latestReplyDate(all)

  let rejectedRows = rejected
  if (legal) {
    const target = normalizeArabic(legal)
    rejectedRows = rejectedRows.filter((record) => normalizeArabic(record.legal) === target)
  }

  const rows = scope === 'all' || !latest ? rejectedRows : rejectedRows.filter((record) => record.replyDate === latest)

  return { rows, total: all.length, answered, pending: all.length - answered, latest, rejected: rejectedRows.length }
}
