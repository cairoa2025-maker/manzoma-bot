export type CellValue = string | number | boolean | Date | null

export type RecordRow = {
  /** كل خلايا الصف كما هي في الملف المصدر. */
  cells: CellValue[]
  district: string
  districtKey: string
  status: string
  answered: boolean
  lat: number | null
  lon: number | null
  reportNo: string
  varNo: string
  sheyakha: string
  notes: string
  /** قيمة العمود V (القانوني). */
  legal: string
  /** تاريخ رد المحافظة (العمود J) بصيغة YYYY-MM-DD، أو نص فارغ. */
  replyDate: string
}

export type Dataset = {
  headers: string[]
  records: RecordRow[]
  sheetName: string
  source: string
  loadedAt: Date
  /** الأعمدة المستخدمة فعلياً (للشفافية في رسائل البوت). */
  columns: { district: string; status: string; lat: string; lon: string; legal: string; reply: string }
}
