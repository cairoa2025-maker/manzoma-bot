import ExcelJS from 'exceljs'
import { Buffer } from 'node:buffer'
import type { Dataset, RecordRow } from './types'

export type ExportMeta = {
  district: string
  /** وصف النطاق المطلوب، مثل "تم الرد فقط". */
  scope: string
  /** الفلتر القانوني المطبق على العمود V، أو null. */
  legal?: string | null
  /** عدد أعمدة المصدر المشمولة في الملف (افتراضياً كل الأعمدة). */
  columnLimit?: number
  /** آخر تاريخ رد محافظة طُبِّق عليه فلتر "مرفوض"، أو null. */
  latestDate?: string | null
}

function safeSheetName(name: string): string {
  const cleaned = name.replace(/[[\]:*?/\\]/g, ' ').trim()
  return (cleaned || 'البيانات').slice(0, 31)
}

function cellForExport(value: RecordRow['cells'][number]): ExcelJS.CellValue {
  return value as ExcelJS.CellValue
}

function widthFor(values: string[]): number {
  const longest = values.reduce((max, value) => Math.max(max, Math.min(value.length, 60)), 10)
  return Math.max(10, Math.min(48, longest + 2))
}

export async function buildDistrictWorkbook(
  dataset: Dataset,
  rows: RecordRow[],
  meta: ExportMeta,
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'Telegram District Bot'
  workbook.created = new Date()

  const sheet = workbook.addWorksheet(safeSheetName(meta.district), {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
    properties: { defaultRowHeight: 18 },
  })

  const sourceHeaders =
    meta.columnLimit && meta.columnLimit > 0 ? dataset.headers.slice(0, meta.columnLimit) : dataset.headers
  const headers = [...sourceHeaders, 'حالة الرد']
  const headerRow = sheet.addRow(headers)
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F5F5B' } }
  headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
  headerRow.height = 30

  sheet.columns = headers.map((header, index) => ({
    width: widthFor([header, ...rows.map((row) => String(row.cells[index] ?? ''))]),
  }))

  for (const record of rows) {
    const values = record.cells.slice(0, sourceHeaders.length).map(cellForExport)
    while (values.length < headers.length - 1) values.push(null)
    values.push(record.answered ? 'تم الرد' : 'لم يتم الرد')
    const row = sheet.addRow(values)
    row.alignment = { vertical: 'top', wrapText: true }
    row.eachCell({ includeEmpty: false }, (cell, columnNumber) => {
      if (cell.value instanceof Date) cell.numFmt = 'yyyy-mm-dd'
      if (columnNumber === headers.length) {
        cell.font = { bold: true, color: { argb: record.answered ? 'FF2E6B34' : 'FFB3261E' } }
      }
    })
  }

  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } }

  const summary = workbook.addWorksheet('الملخص', { views: [{ rightToLeft: true }], properties: { defaultRowHeight: 18 } })
  const answered = rows.filter((row) => row.answered).length
  summary.columns = [{ width: 30 }, { width: 40 }]
  const lines: [string, string | number][] = [
    ['الحي', meta.district],
    ['إجمالي المتغيرات', rows.length],
    ['تم الرد', answered],
    ['لم يتم الرد', rows.length - answered],
    ['النطاق', meta.scope],
    ['الفلتر القانوني (V)', meta.legal ?? 'بدون فلتر'],
    ['عدد أعمدة المصدر في الملف', sourceHeaders.length],
    ...(meta.latestDate === undefined
      ? []
      : [['آخر تاريخ رد محافظة (J)', meta.latestDate ?? 'بدون فلتر تاريخ'] as [string, string]]),
    ['تاريخ التصدير', new Date().toISOString().slice(0, 16).replace('T', ' ')],
    ['مصدر البيانات', dataset.source],
    ['ورقة المصدر', dataset.sheetName],
    ['أعمدة', `الحي: ${dataset.columns.district} — الحالة: ${dataset.columns.status} — القانوني: ${dataset.columns.legal}`],
  ]
  for (const [label, value] of lines) {
    const row = summary.addRow([label, value])
    row.getCell(1).font = { bold: true }
  }
  summary.getRow(1).font = { bold: true }

  const buffer = await workbook.xlsx.writeBuffer()
  return new Uint8Array(Buffer.from(buffer as ArrayBuffer))
}
