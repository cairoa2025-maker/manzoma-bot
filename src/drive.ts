import { Buffer } from 'node:buffer'
import type { Config } from './config'

const DOWNLOAD_ATTEMPTS = 2
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const XLSM_MIME = 'application/vnd.ms-excel.sheet.macroEnabled.12'

/** يستخرج معرّف ملف درايف من أي شكل من روابط المشاركة. */
export function extractFileId(input: string): string | null {
  const value = input.trim()
  if (!value) return null
  const patterns = [
    /\/file\/d\/([a-zA-Z0-9_-]{10,})/,
    /[?&]id=([a-zA-Z0-9_-]{10,})/,
    /\/document\/d\/([a-zA-Z0-9_-]{10,})/,
    /\/d\/([a-zA-Z0-9_-]{10,})/,
  ]
  for (const pattern of patterns) {
    const match = value.match(pattern)
    if (match?.[1]) return match[1]
  }
  if (/^[a-zA-Z0-9_-]{10,}$/.test(value)) return value
  return null
}

/** يستخرج معرّف مجلد درايف من رابط مجلد. */
export function extractFolderId(input: string): string | null {
  const value = input.trim()
  if (!value) return null
  const match = value.match(/\/folders\/([a-zA-Z0-9_-]{10,})/)
  return match?.[1] ?? null
}

export type DriveFile = {
  id: string
  name: string
  mimeType: string
  /** تاريخ آخر تعديل بالمللي ثانية، أو null إذا لم يتوفر. */
  modifiedAt: number | null
}

function decodeHtml(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** يفهم تواريخ درايف المختصرة مثل "Nov 27" أو "Nov 27, 2026". */
export function parseEmbeddedDate(label: string, now = new Date()): number | null {
  const match = label.trim().match(/([A-Za-z]{3})[a-z]*\s+(\d{1,2})(?:,?\s+(\d{4}))?/)
  if (!match) return null
  const month = MONTHS.indexOf(match[1]!.toLowerCase())
  if (month === -1) return null
  const day = Number.parseInt(match[2]!, 10)
  const year = match[3] ? Number.parseInt(match[3], 10) : now.getFullYear()
  const date = new Date(Date.UTC(year, month, day, 12))
  if (!match[3] && date.getTime() - now.getTime() > 24 * 60 * 60 * 1000) {
    date.setUTCFullYear(year - 1)
  }
  return date.getTime()
}

/** يقرأ قائمة ملفات المجلد من صفحة العرض المدمجة (بدون مفتاح API). */
export function parseEmbeddedFolder(html: string, now = new Date()): DriveFile[] {
  const files: DriveFile[] = []
  for (const block of html.split('<div class="flip-entry"').slice(1)) {
    const id = block.match(/id="entry-([a-zA-Z0-9_-]{10,})"/)?.[1] ?? block.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/)?.[1]
    if (!id) continue
    const name = decodeHtml(block.match(/class="flip-entry-title">([^<]*)</)?.[1] ?? '').trim()
    if (!name) continue
    const mimeType = block.match(/googleusercontent\.com\/16\/type\/([^"']+)"/)?.[1] ?? ''
    const dateLabel = block.match(/class="flip-entry-last-modified"><div>([^<]*)</)?.[1] ?? ''
    files.push({ id, name, mimeType: decodeHtml(mimeType), modifiedAt: parseEmbeddedDate(dateLabel, now) })
  }
  return files
}

function isWorkbookFile(file: DriveFile): boolean {
  const name = file.name.toLowerCase()
  return name.endsWith('.xlsx') || name.endsWith('.xlsm') || file.mimeType === XLSX_MIME || file.mimeType === XLSM_MIME
}

/** يختار أحدث ملف إكسيل داخل المجلد. */
export function pickWorkbookFile(files: DriveFile[]): DriveFile | null {
  const workbooks = files.filter(isWorkbookFile)
  if (workbooks.length === 0) return null
  return workbooks.reduce((best, file) => {
    if (best.modifiedAt === null) return file.modifiedAt === null ? best : file
    if (file.modifiedAt === null) return best
    return file.modifiedAt > best.modifiedAt ? file : best
  })
}

async function listViaApi(folderId: string, apiKey: string): Promise<DriveFile[]> {
  const query = encodeURIComponent(`'${folderId}' in parents and trashed = false`)
  const url =
    `https://www.googleapis.com/drive/v3/files?q=${query}` +
    `&fields=${encodeURIComponent('files(id,name,mimeType,modifiedTime)')}` +
    `&orderBy=${encodeURIComponent('modifiedTime desc')}&pageSize=100&key=${encodeURIComponent(apiKey)}`
  const response = await fetch(url)
  if (!response.ok) throw new Error(`تعذر قراءة محتويات المجلد من درايف (HTTP ${response.status})`)
  const payload = (await response.json()) as { files?: { id: string; name: string; mimeType?: string; modifiedTime?: string }[] }
  return (payload.files ?? [])
    .filter((file) => file.id && file.name)
    .map((file) => ({
      id: file.id,
      name: file.name,
      mimeType: file.mimeType ?? '',
      modifiedAt: file.modifiedTime ? Date.parse(file.modifiedTime) : null,
    }))
}

async function listViaEmbeddedView(folderId: string): Promise<DriveFile[]> {
  const url = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`
  const response = await fetch(url)
  if (!response.ok) throw new Error(`تعذر فتح مجلد درايف (HTTP ${response.status})`)
  const html = await response.text()
  const files = parseEmbeddedFolder(html)
  if (files.length === 0 && /accounts\.google\.com|ServiceLogin/i.test(html)) {
    throw new Error('مجلد درايف غير متاح للعامة. اجعل المشاركة "أي شخص لديه الرابط" أو اضبط GOOGLE_API_KEY.')
  }
  return files
}

/** يعيد ملفات المجلد (يستخدم مفتاح API إن وُجد، وإلا صفحة العرض المدمجة). */
export async function listFolderFiles(folderId: string, config: Config): Promise<DriveFile[]> {
  if (config.apiKey) {
    try {
      const files = await listViaApi(folderId, config.apiKey)
      if (files.length > 0) return files
    } catch {
      // نكمل بالطريقة البديلة بدون مفتاح بدل إفشال الطلب.
    }
  }
  return listViaEmbeddedView(folderId)
}

export type DownloadedWorkbook = { bytes: Uint8Array; source: string }

async function readLocalFile(path: string): Promise<DownloadedWorkbook> {
  const file = Bun.file(path)
  if (!(await file.exists())) throw new Error(`ملف الإكسيل غير موجود: ${path}`)
  return { bytes: new Uint8Array(await file.arrayBuffer()), source: `ملف محلي: ${path}` }
}

function confirmToken(html: string): string | null {
  const match = html.match(/confirm=([0-9A-Za-z_-]+)/) ?? html.match(/name="confirm"\s+value="([^"]+)"/)
  return match?.[1] ?? null
}

async function downloadFromDrive(fileId: string, config: Config): Promise<DownloadedWorkbook> {
  const urls: string[] = []
  if (config.apiKey) {
    urls.push(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&key=${encodeURIComponent(config.apiKey)}`)
  }
  urls.push(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`)

  let lastError: Error | null = null
  for (const url of urls) {
    for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt += 1) {
      try {
        const response = await fetch(url, { redirect: 'follow' })
        if (!response.ok) {
          lastError = new Error(`تعذر تنزيل الملف من درايف (HTTP ${response.status})`)
          if (response.status === 401 || response.status === 403 || response.status === 404) break
          continue
        }

        const contentType = response.headers.get('content-type') ?? ''
        if (contentType.includes('text/html')) {
          // جوجل يعرض صفحة تأكيد للملفات الكبيرة أو عند عدم صلاحية الرابط.
          const html = await response.text()
          const token = confirmToken(html)
          if (token) {
            const retry = await fetch(`${url}&confirm=${token}`)
            if (retry.ok) {
              return {
                bytes: new Uint8Array(await retry.arrayBuffer()),
                source: 'Google Drive',
              }
            }
          }
          throw new Error(
            'درايف أعاد صفحة HTML بدل الملف. تأكد أن المشاركة "أي شخص لديه الرابط" وأن الملف إكسيل وليس Google Sheets.',
          )
        }

        const bytes = new Uint8Array(await response.arrayBuffer())
        if (bytes.byteLength === 0) throw new Error('الملف الذي تم تنزيله فارغ')
        if (bytes[0] !== 0x50) {
          // 0x50 = 'P' (ملفات xlsx تبدأ بـ PK)
          throw new Error('المحتوى الذي تم تنزيله ليس ملف إكسيل (xlsx)')
        }
        return { bytes, source: 'Google Drive' }
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error))
      }
    }
  }
  throw lastError ?? new Error('تعذر تنزيل الملف من جوجل درايف')
}

async function downloadFromFolder(folderId: string, config: Config): Promise<DownloadedWorkbook> {
  const files = await listFolderFiles(folderId, config)
  const file = pickWorkbookFile(files)
  if (!file) {
    const count = files.length
    throw new Error(
      count === 0
        ? 'مجلد درايف فارغ أو غير متاح للعامة. اجعل المشاركة "أي شخص لديه الرابط".'
        : `لا يوجد ملف Excel (xlsx) داخل المجلد. الملفات الموجودة: ${files
            .slice(0, 5)
            .map((item) => item.name)
            .join('، ')}`,
    )
  }
  const downloaded = await downloadFromDrive(file.id, config)
  return { bytes: downloaded.bytes, source: `Google Drive — مجلد / ${file.name}` }
}

export async function downloadWorkbook(config: Config): Promise<DownloadedWorkbook> {
  if (config.excelFile) return readLocalFile(config.excelFile)

  const folderId = config.driveFolderId || extractFolderId(config.driveUrl)
  if (folderId) return downloadFromFolder(folderId, config)

  const fileId = config.driveFileId || extractFileId(config.driveUrl)
  if (!fileId) {
    throw new Error(
      'لم أستطع استخراج معرّف الملف أو المجلد من رابط درايف. استخدم رابط مشاركة صحيح أو GOOGLE_DRIVE_URL / GOOGLE_DRIVE_FOLDER_ID.',
    )
  }
  return downloadFromDrive(fileId, config)
}

export function bytesLength(bytes: Uint8Array): number {
  return Buffer.byteLength(bytes)
}
