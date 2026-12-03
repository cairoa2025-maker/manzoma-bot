import ExcelJS from 'exceljs'
import { districtKey as makeDistrictKey, normalizeArabic } from './arabic'
import { columnIndexToLetter, columnLetterToIndex, type Config } from './config'
import type { CellValue, Dataset, RecordRow } from './types'

const DISTRICT_HEADERS = ['اسم المركز', 'المركز', 'اسم الحى', 'الحي']
const STATUS_HEADERS = ['حالة المتغير', 'حالة المتغير الحالية', 'حالة الرد']
const LAT_HEADERS = ['خط العرض', 'العرض', 'lat', 'latitude']
const LON_HEADERS = ['خط الطول', 'الطول', 'lon', 'lng', 'longitude']
const LEGAL_HEADERS = ['القانوني', 'الوضع القانوني', 'الحالة القانونية', 'نوع الملكية']
const REPLY_HEADERS = ['تاريخ رد المحافظة', 'تاريخ رد المحافظه']

function cellValue(value: ExcelJS.CellValue): CellValue {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join('')
    }
    if ('text' in value) {
      const inner = (value as { text?: unknown }).text
      if (typeof inner === 'string') return inner
    }
    if ('result' in value) return cellValue((value as { result?: ExcelJS.CellValue }).result ?? null)
    if ('error' in value) return null
  }
  return String(value)
}

export function cellToText(value: CellValue): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value).replace(/\s+/g, ' ').trim()
}

export function parseCoordinate(value: CellValue): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const raw = cellToText(value).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
  if (!raw) return null
  const normalized = raw.replace(',', '.')
  const parsed = Number.parseFloat(normalized)
  return Number.isFinite(parsed) ? parsed : null
}

/** تاريخ بصيغة YYYY-MM-DD من خلية تاريخ أو نص، أو نص فارغ. */
export function parseDateKey(value: CellValue): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return ''
    // ExcelJS ينشئ خلايا التاريخ عند منتصف الليل UTC، لذا نقرأ بتوقيت UTC
    // حتى لا يتغير اليوم حسب توقيت الجهاز (مثل UTC-5).
    const month = String(value.getUTCMonth() + 1).padStart(2, '0')
    const day = String(value.getUTCDate()).padStart(2, '0')
    return `${value.getUTCFullYear()}-${month}-${day}`
  }
  const raw = cellToText(value).replace(/[\u0660-\u0669]/g, (digit) => String('\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669'.indexOf(digit)))
  const match = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (!match) return ''
  return `${match[1]}-${match[2]!.padStart(2, '0')}-${match[3]!.padStart(2, '0')}`
}

function headerIndex(headers: string[], candidates: string[]): number {
  const normalizedHeaders = headers.map((header) => normalizeArabic(header))
  for (const candidate of candidates) {
    const target = normalizeArabic(candidate)
    const exact = normalizedHeaders.indexOf(target)
    if (exact !== -1) return exact
  }
  for (const candidate of candidates) {
    const target = normalizeArabic(candidate)
    const partial = normalizedHeaders.findIndex((header) => header.includes(target))
    if (partial !== -1) return partial
  }
  return -1
}

/** يبحث عن صف العناوين في أول صفوف الورقة. */
function findHeaderRow(sheet: ExcelJS.Worksheet, districtHeader: string): number {
  const limit = Math.min(sheet.rowCount || 0, 25)
  for (let rowNumber = 1; rowNumber <= limit; rowNumber += 1) {
    const row = sheet.getRow(rowNumber)
    const values: string[] = []
    row.eachCell({ includeEmpty: false }, (cell) => values.push(cellToText(cellValue(cell.value))))
    if (values.some((value) => normalizeArabic(value) === normalizeArabic(districtHeader))) return rowNumber
  }
  return 1
}

function cellAt(sheet: ExcelJS.Worksheet, rowNumber: number, columnIndex: number): CellValue {
  if (columnIndex < 0) return null
  return cellValue(sheet.getRow(rowNumber).getCell(columnIndex + 1).value)
}

export function isAnswered(status: string, marker: string): boolean {
  const normalizedStatus = normalizeArabic(status)
  const normalizedMarker = normalizeArabic(marker)
  if (!normalizedMarker) return normalizedStatus.length > 0
  return normalizedStatus.includes(normalizedMarker)
}

export async function readWorkbook(
  data: Uint8Array | ArrayBuffer,
  config: Config,
  source = 'drive',
): Promise<Dataset> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(data as ArrayBuffer)

  const sheet = workbook.worksheets[0]
  if (!sheet) throw new Error('الملف لا يحتوي على أي ورقة عمل')

  const headerRowNumber = findHeaderRow(sheet, 'اسم المركز')
  const headerRow = sheet.getRow(headerRowNumber)
  const headers: string[] = []
  for (let column = 1; column <= headerRow.cellCount; column += 1) {
    headers.push(cellToText(cellValue(headerRow.getCell(column).value)))
  }

  const districtIndex = (() => {
    const found = headerIndex(headers, DISTRICT_HEADERS)
    return found !== -1 ? found : columnLetterToIndex(config.districtColumn)
  })()
  const statusIndex = (() => {
    const found = headerIndex(headers, STATUS_HEADERS)
    return found !== -1 ? found : columnLetterToIndex(config.statusColumn)
  })()
  const latIndex = (() => {
    const found = headerIndex(headers, LAT_HEADERS)
    return found !== -1 ? found : columnLetterToIndex(config.latColumn)
  })()
  const lonIndex = (() => {
    const found = headerIndex(headers, LON_HEADERS)
    return found !== -1 ? found : columnLetterToIndex(config.lonColumn)
  })()

  const legalIndex = (() => {
    const found = headerIndex(headers, LEGAL_HEADERS)
    return found !== -1 ? found : columnLetterToIndex(config.legalColumn)
  })()

  const replyIndex = (() => {
    const found = headerIndex(headers, REPLY_HEADERS)
    return found !== -1 ? found : columnLetterToIndex(config.replyColumn)
  })()

  const columnCount = Math.max(
    headers.length,
    districtIndex + 1,
    statusIndex + 1,
    latIndex + 1,
    lonIndex + 1,
    legalIndex + 1,
    replyIndex + 1,
  )
  const notesIndex = headerIndex(headers, ['ملاحظات المركز المحلى', 'ملاحظات'])
  const sheyakhaIndex = headerIndex(headers, ['اسم الشياخة', 'الشياخة'])
  const reportIndex = headerIndex(headers, ['رقم التقرير'])
  const varIndex = headerIndex(headers, ['رقم المتغير'])

  const records: RecordRow[] = []
  for (let rowNumber = headerRowNumber + 1; rowNumber <= (sheet.rowCount || 0); rowNumber += 1) {
    const cells: CellValue[] = []
    for (let column = 0; column < columnCount; column += 1) cells.push(cellAt(sheet, rowNumber, column))

    const district = cellToText(cells[districtIndex] ?? null)
    const status = cellToText(cells[statusIndex] ?? null)
    if (!district && !status) continue

    records.push({
      cells,
      district,
      districtKey: makeDistrictKey(district),
      status,
      answered: isAnswered(status, config.answerMarker),
      lat: parseCoordinate(cells[latIndex] ?? null),
      lon: parseCoordinate(cells[lonIndex] ?? null),
      reportNo: cellToText(cells[reportIndex] ?? null),
      varNo: cellToText(cells[varIndex] ?? null),
      sheyakha: cellToText(cells[sheyakhaIndex] ?? null),
      notes: cellToText(cells[notesIndex] ?? null),
      legal: cellToText(cells[legalIndex] ?? null),
      replyDate: parseDateKey(cells[replyIndex] ?? null),
    })
  }

  return {
    headers,
    records,
    sheetName: sheet.name,
    source,
    loadedAt: new Date(),
    columns: {
      district: columnIndexToLetter(districtIndex),
      status: columnIndexToLetter(statusIndex),
      lat: columnIndexToLetter(latIndex),
      lon: columnIndexToLetter(lonIndex),
      legal: columnIndexToLetter(legalIndex),
      reply: columnIndexToLetter(replyIndex),
    },
  }
}
