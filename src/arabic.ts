/**
 * تطبيع النص العربي للمقارنة:
 * إزالة التشكيل والتطويل، توحيد الألف/الياء/الهاء، وإزالة الرموز.
 */
export function normalizeArabic(input: string): string {
  return input
    .normalize('NFKC')
    .replace(/[\u0617-\u061A\u064B-\u0652\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
}

const PREFIXES = ['حي', 'حى', 'منطقه', 'قسم', 'مركز', 'مدينه']

/** مفتاح مقارنة اسم الحي، بدون بادئة مثل "حي". */
export function districtKey(name: string): string {
  let key = normalizeArabic(name)
  let changed = true
  while (changed) {
    changed = false
    for (const prefix of PREFIXES) {
      if (key === prefix) return ''
      if (key.startsWith(`${prefix} `)) {
        key = key.slice(prefix.length + 1).trim()
        changed = true
      }
    }
  }
  return key
}
