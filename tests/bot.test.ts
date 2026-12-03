import ExcelJS from 'exceljs'
import { Buffer } from 'node:buffer'
import { describe, expect, test } from 'bun:test'
import { buildDistrictKml, countWithoutCoordinates } from '../src/export-kml'
import { buildDistrictWorkbook } from '../src/export-xlsx'
import { loadConfig } from '../src/config'
import { districtKey, normalizeArabic } from '../src/arabic'
import { listDistricts, matchDistrict, parseQuery, resendRowsForDistrict, rowsForDistrict } from '../src/query'
import { isAnswered, parseCoordinate, parseDateKey, readWorkbook } from '../src/read'
import { extractFolderId, parseEmbeddedFolder, parseEmbeddedDate, pickWorkbookFile } from '../src/drive'

const HEADERS = [
  'رقم التقرير', 'رقم المتغير', 'خط العرض', 'خط الطول', 'مساحة المتغير',
  'تاريخ إعادة دراسة المركز الرئيسي', 'تعليق إعادة دراسة المركز الرئيسي', 'ملاحظات المركز المحلى',
  'تاريخ رد المركز المحلى', 'تاريخ رد المحافظة', 'رد المحافظة', 'سبب عدم الوصول للموقع',
  'اسم المواطن', 'الرقم القومى للمواطن', 'اسم الشخص الثاني', 'الرقم القومى للشخص الثاني',
  'اسم الفني', 'الرقم القومي الفني', 'اسم المهندس', 'الرقم القومى المهندس',
  'الأملاك', 'القانوني', 'نوع الرد', 'اسم المركز',
  'اسم الشياخة', 'نوع الولاية', 'نوع المتغير الفرعي', 'نوع المتغير',
  'سبب رفض المحافظة', 'حالة الإزالة', 'قرار الإزالة', 'تاريخ الرصد',
  'حالة المعاينة', 'حالة المتغير', 'الحيز العمرانى', 'تاريخ المعاينة',
]

type Row = { report: string; variable: string; lat: number | null; lon: number | null; district: string; sheyakha: string; status: string; legal: string; notes?: string; replyDate?: string }

const ROWS: Row[] = [
  { report: '20180601', variable: '17', lat: 30.14861, lon: 31.33435, district: 'حى المرج', sheyakha: 'المرج القبليه', status: 'جاري الدراسة في المركز الرئيسي', legal: 'قانونى', notes: 'سور حماية', replyDate: '2026-03-01' },
  { report: '2018060100', variable: '18', lat: 30.14724, lon: 31.33222, district: 'حى المرج', sheyakha: 'المرج القبليه', status: '', legal: 'غير قانونى', replyDate: '2026-03-01' },
  { report: '2018060100', variable: '19', lat: 30.15875, lon: 31.33258, district: 'حى المرج', sheyakha: 'المرج البحريه', status: 'إعادة الدراسة في المركز المحلي والتابلت', legal: 'قانونى مؤقت', replyDate: '2026-03-10' },
  { report: '2018060100', variable: '22', lat: 30.14853, lon: 31.34084, district: 'حى المرج', sheyakha: 'كفر الشرفا', status: 'إعادة الدراسة في المحافظة', legal: 'قانونى', replyDate: '2026-02-01' },
  { report: '20180601', variable: '1', lat: 30.18433, lon: 31.41587, district: 'حى اول السلام', sheyakha: 'السلام الشرقيه', status: 'تم الرد', legal: 'قانونى' },
  { report: '2018060100', variable: '2', lat: null, lon: null, district: 'حى عين شمس', sheyakha: 'عين شمس الشرقيه', status: '', legal: 'مطلوب التحديد' },
]

const config = loadConfig({})

async function fixture(): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('Sheet1')
  sheet.addRow(HEADERS)
  for (const row of ROWS) {
    const cells: (string | number | null)[] = new Array(HEADERS.length).fill(null)
    cells[0] = row.report
    cells[1] = row.variable
    cells[2] = row.lat
    cells[3] = row.lon
    cells[7] = row.notes ?? null
    cells[9] = row.replyDate ?? null
    cells[21] = row.legal
    cells[23] = row.district
    cells[24] = row.sheyakha
    cells[33] = row.status
    sheet.addRow(cells)
  }
  const buffer = await workbook.xlsx.writeBuffer()
  return new Uint8Array(buffer as ArrayBuffer)
}

describe('تطبيع النص العربي', () => {
  test('يوحّد الألف والياء والهاء والتشكيل', () => {
    expect(normalizeArabic('حى أول السلام')).toBe(normalizeArabic('حي اول السلام'))
    expect(normalizeArabic('منطقة المرج')).toBe('منطقه المرج')
  })

  test('يحذف بادئة "حي" و"حى"', () => {
    expect(districtKey('حى المرج')).toBe('المرج')
    expect(districtKey('حي المرج')).toBe('المرج')
    expect(districtKey('منطقة المرج')).toBe('المرج')
  })
})

describe('قراءة الملف', () => {
  test('يحدد الأعمدة من العناوين ويقرأ الإحداثيات', async () => {
    const dataset = await readWorkbook(await fixture(), config)
    expect(dataset.headers[23]).toBe('اسم المركز')
    expect(dataset.columns).toEqual({ district: 'X', status: 'AH', lat: 'C', lon: 'D', legal: 'V', reply: 'J' })
    expect(dataset.records[0]!.legal).toBe('قانونى')
    expect(dataset.records).toHaveLength(ROWS.length)
    expect(dataset.records[0]!.district).toBe('حى المرج')
    expect(dataset.records[0]!.lat).toBeCloseTo(30.14861, 5)
    expect(dataset.records[0]!.lon).toBeCloseTo(31.33435, 5)
  })

  test('قاعدة الرد: العمود AH يحتوي "المركز الرئيسي"', async () => {
    const dataset = await readWorkbook(await fixture(), config)
    expect(dataset.records.map((record) => record.answered)).toEqual([true, false, false, false, false, false])
    expect(isAnswered('جاري الدراسة في المركز الرئيسي', 'المركز الرئيسي')).toBe(true)
    expect(isAnswered('لم يتم الرد', 'المركز الرئيسي')).toBe(false)
  })

  test('يتعامل مع الإحداثيات النصية والفارغة', () => {
    expect(parseCoordinate('30.14861')).toBeCloseTo(30.14861, 5)
    expect(parseCoordinate('30,14861')).toBeCloseTo(30.14861, 5)
    expect(parseCoordinate('')).toBeNull()
    expect(parseCoordinate(null)).toBeNull()
  })
})

describe('البحث عن الحي', () => {
  const run = async () => readWorkbook(await fixture(), config)

  test('يطابق "حي المرج"', async () => {
    const dataset = await run()
    expect(matchDistrict(dataset, 'حي المرج').district?.name).toBe('حى المرج')
  })

  test('يطابق اسم الحي داخل جملة كاملة', async () => {
    const dataset = await run()
    expect(matchDistrict(dataset, 'حي المرج لم يتم الرد').district?.key).toBe('المرج')
  })

  test('المرج وحدها تُرجع نفس الحي', async () => {
    const dataset = await run()
    expect(matchDistrict(dataset, 'المرج').district?.key).toBe('المرج')
  })

  test('يعرض الاحتمالات عند عدم وجود تطابق تام', async () => {
    const dataset = await run()
    expect(matchDistrict(dataset, 'السلام').candidates.length).toBeGreaterThan(0)
    expect(matchDistrict(dataset, 'مكان غير موجود')).toEqual({ district: null, candidates: [] })
  })

  test('يحسب المتغيرات التي لم يتم الرد عليها فقط', async () => {
    const dataset = await run()
    const district = listDistricts(dataset).find((item) => item.key === 'المرج')!
    const pending = rowsForDistrict(dataset, district, 'pending')
    expect(pending.total).toBe(4)
    expect(pending.answered).toBe(1)
    expect(pending.rows).toHaveLength(3)

    const all = rowsForDistrict(dataset, district, 'all')
    expect(all.rows).toHaveLength(4)
    expect(rowsForDistrict(dataset, district, 'answered').rows).toHaveLength(1)
  })
})

describe('فهم طلب المستخدم', () => {
  test('يكتشف طلب KML ويزيل الكلمة من اسم الحي', () => {
    expect(parseQuery('حي المرج kml')).toEqual({ districtText: 'حي المرج', wantKml: true, status: 'pending', legal: null, resend: false })
    expect(parseQuery('حي المرج خريطة').wantKml).toBe(true)
  })

  test('يكتشف طلب كل البيانات', () => {
    const query = parseQuery('حي المرج الكل')
    expect(query.status).toBe('all')
    expect(query.districtText).toBe('حي المرج')
  })

  test('الطلب العادي افتراضيًا Excel ولم يتم الرد', () => {
    expect(parseQuery('حي المرج')).toEqual({ districtText: 'حي المرج', wantKml: false, status: 'pending', legal: null, resend: false })
  })

  test('يفهم طلب تم الرد وفلتر العمود V', () => {
    expect(parseQuery('حي المرج تم الرد')).toEqual({
      districtText: 'حي المرج',
      wantKml: false,
      status: 'answered',
      legal: null,
      resend: false,
    })
    expect(parseQuery('حي المرج لم يتم الرد')).toEqual({
      districtText: 'حي المرج',
      wantKml: false,
      status: 'pending',
      legal: null,
      resend: false,
    })
    expect(parseQuery('حي المرج قانوني')).toEqual({
      districtText: 'حي المرج',
      wantKml: false,
      status: 'answered',
      legal: 'قانوني',
      resend: false,
    })
    expect(parseQuery('حي المرج غير قانوني')).toEqual({
      districtText: 'حي المرج',
      wantKml: false,
      status: 'answered',
      legal: 'غير قانوني',
      resend: false,
    })
    expect(parseQuery('حي المرج قانوني مؤقت kml')).toEqual({
      districtText: 'حي المرج',
      wantKml: true,
      status: 'answered',
      legal: 'قانوني مؤقت',
      resend: false,
    })
    expect(parseQuery('حي المرج قانوني لم يتم الرد').status).toBe('pending')
  })
})

describe('فلتر حالة الرد والعمود V', () => {
  const run = async () => readWorkbook(await fixture(), config)
  const marj = (dataset: Awaited<ReturnType<typeof run>>) =>
    listDistricts(dataset).find((item) => item.key === 'المرج')!

  test('يختار تم الرد أو لم يتم الرد أو الكل', async () => {
    const dataset = await run()
    const district = marj(dataset)
    expect(rowsForDistrict(dataset, district, 'answered').rows).toHaveLength(1)
    expect(rowsForDistrict(dataset, district, 'pending').rows).toHaveLength(3)
    expect(rowsForDistrict(dataset, district, 'all').rows).toHaveLength(4)
  })

  test('فلتر القانوني يطابق العمود V فقط', async () => {
    const dataset = await run()
    const district = marj(dataset)
    const vars = (legal: 'قانوني' | 'غير قانوني' | 'قانوني مؤقت', status: 'pending' | 'answered' | 'all' = 'pending') =>
      rowsForDistrict(dataset, district, status, legal).rows.map((row) => row.varNo)

    // "قانوني" لا يشمل "غير قانوني".
    expect(vars('قانوني')).toEqual(['22'])
    expect(vars('غير قانوني')).toEqual(['18'])
    expect(vars('قانوني مؤقت')).toEqual(['19'])
    expect(vars('قانوني', 'answered')).toEqual(['17'])
    expect(vars('قانوني', 'all')).toEqual(['17', '22'])
  })
})

describe('طلب مرفوض / إعادة إرسال', () => {
  const run = async () => readWorkbook(await fixture(), config)

  test('يفهم «مرفوض» و«إعادة إرسال» كطلب واحد ويزيلهما من اسم الحي', () => {
    expect(parseQuery('حي المرج مرفوض')).toEqual({
      districtText: 'حي المرج',
      wantKml: false,
      status: 'pending',
      legal: null,
      resend: true,
    })
    expect(parseQuery('حي المرج إعادة إرسال')).toEqual({
      districtText: 'حي المرج',
      wantKml: false,
      status: 'pending',
      legal: null,
      resend: true,
    })
    expect(parseQuery('حي المرج اعاده ارسال قانوني')).toEqual({
      districtText: 'حي المرج',
      wantKml: false,
      status: 'pending',
      legal: 'قانوني',
      resend: true,
    })
    expect(parseQuery('حي المرج إعادة إرسال kml').wantKml).toBe(true)
  })

  test('يقرأ تاريخ رد المحافظة من العمود J', async () => {
    const dataset = await run()
    expect(dataset.columns.reply).toBe('J')
    expect(dataset.records[2]!.replyDate).toBe('2026-03-10')
    expect(parseDateKey(new Date(Date.UTC(2026, 2, 10)))).toBe('2026-03-10')
    expect(parseDateKey('2026-3-9')).toBe('2026-03-09')
    expect(parseDateKey('')).toBe('')
  })

  test('يعرض إعادة الدراسة غير المردودة على أحدث تاريخ رد محافظة فقط', async () => {
    const dataset = await run()
    const district = listDistricts(dataset).find((item) => item.key === 'المرج')!
    const result = resendRowsForDistrict(dataset, district)
    expect(result.latest).toBe('2026-03-10')
    expect(result.rows.map((row) => row.varNo)).toEqual(['19'])
    // "إعادة الدراسة في المركز الرئيسي" تُعتبر تم الرد ولا تدخل في الناتج.
    expect(resendRowsForDistrict(dataset, district, 'قانوني').rows).toHaveLength(0)
  })

  test('نطاق كل المرفوض يرجع كل الصفوف مهما كان تاريخ J', async () => {
    const dataset = await run()
    const district = listDistricts(dataset).find((item) => item.key === 'المرج')!
    const all = resendRowsForDistrict(dataset, district, null, 'all')
    expect(all.rows.map((row) => row.varNo)).toEqual(['19', '22'])
    expect(all.rejected).toBe(2)
    expect(all.latest).toBe('2026-03-10')
    // الفلتر القانوني يُطبق قبل تقسيم النطاقين.
    const legalAll = resendRowsForDistrict(dataset, district, 'قانوني', 'all')
    expect(legalAll.rows.map((row) => row.varNo)).toEqual(['22'])
    expect(legalAll.rejected).toBe(1)
    expect(resendRowsForDistrict(dataset, district, 'قانوني', 'latest').rows).toHaveLength(0)
  })
})

describe('ملف الإكسل الناتج', () => {
  test('يحتوي الصفوف ويضيف عمود حالة الرد واتجاه RTL', async () => {
    const dataset = await readWorkbook(await fixture(), config)
    const district = listDistricts(dataset).find((item) => item.key === 'المرج')!
    const rows = rowsForDistrict(dataset, district, 'pending').rows
    const bytes = await buildDistrictWorkbook(dataset, rows, {
      district: district.name,
      scope: 'لم يتم الرد فقط',
      columnLimit: 11,
    })

    const output = new ExcelJS.Workbook()
    // ExcelJS يعلن نوع Buffer خاصاً به يختلف عن نوع Node، والقيمة نفسها صحيحة وقت التشغيل.
    await output.xlsx.load(Buffer.from(bytes) as unknown as Parameters<typeof output.xlsx.load>[0])
    const sheet = output.worksheets[0]!
    expect(sheet.name).toBe('حى المرج')
    expect(sheet.views[0]?.rightToLeft).toBe(true)
    expect(sheet.rowCount).toBe(rows.length + 1)
    expect(sheet.getRow(1).getCell(12).value).toBe('حالة الرد')
    expect(sheet.getRow(2).getCell(12).value).toBe('لم يتم الرد')
    // عمود الحي (X) بعد حد العمود K لم يعد ضمن الملف.
    expect(sheet.getRow(2).getCell(24).value).toBeNull()
    expect(output.worksheets[1]?.name).toBe('الملخص')
  })

  test('يقف عند العمود K ثم يضيف عمود حالة الرد', async () => {
    const dataset = await readWorkbook(await fixture(), config)
    const district = listDistricts(dataset).find((item) => item.key === 'المرج')!
    const rows = rowsForDistrict(dataset, district, 'pending').rows
    const bytes = await buildDistrictWorkbook(dataset, rows, {
      district: district.name,
      scope: 'مرفوض / إعادة إرسال',
      columnLimit: 11,
      latestDate: '2026-03-10',
    })

    const output = new ExcelJS.Workbook()
    await output.xlsx.load(Buffer.from(bytes) as unknown as Parameters<typeof output.xlsx.load>[0])
    const sheet = output.worksheets[0]!
    expect(sheet.columnCount).toBe(12)
    expect(sheet.getRow(1).getCell(11).value).toBe('رد المحافظة')
    expect(sheet.getRow(1).getCell(12).value).toBe('حالة الرد')
    expect(sheet.getRow(1).getCell(13).value).toBeNull()
    expect(sheet.getRow(2).getCell(10).value).toBe('2026-03-01')
  })
})

describe('ملف KML الناتج', () => {
  test('يضع خط الطول قبل خط العرض ويستثني الصفوف بدون إحداثيات', async () => {
    const dataset = await readWorkbook(await fixture(), config)
    const district = listDistricts(dataset).find((item) => item.key === 'المرج')!
    const rows = rowsForDistrict(dataset, district, 'pending').rows
    const kml = buildDistrictKml(dataset, rows, district.name)

    expect(kml).toContain('<kml xmlns="http://www.opengis.net/kml/2.2">')
    expect(kml).toContain('<coordinates>31.33222,30.14724,0</coordinates>')
    expect(kml.match(/<Placemark>/g)).toHaveLength(3)
    expect(countWithoutCoordinates(rows)).toBe(0)
  })

  test('يهرب الحروف الخاصة في الوصف', async () => {
    const dataset = await readWorkbook(await fixture(), config)
    const record = dataset.records[0]!
    const kml = buildDistrictKml(dataset, [{ ...record, notes: 'سور & مبنى <قديم>' }], 'المرج')
    expect(kml).toContain('سور & مبنى <قديم>')
    expect(kml).toContain('<coordinates>31.33435,30.14861,0</coordinates>')
  })
})

describe('مجلد جوجل درايف', () => {
  test('يستخرج معرّف المجلد من رابط المشاركة', () => {
    const link = 'https://drive.google.com/drive/folders/12-C5Dc2nn_eh19CsyRojZcHAgQPuPJk7?usp=sharing'
    expect(extractFolderId(link)).toBe('12-C5Dc2nn_eh19CsyRojZcHAgQPuPJk7')
    expect(extractFolderId('https://drive.google.com/drive/u/0/folders/12-C5Dc2nn_eh19CsyRojZcHAgQPuPJk7')).toBe(
      '12-C5Dc2nn_eh19CsyRojZcHAgQPuPJk7',
    )
    expect(extractFolderId('')).toBeNull()
    // رابط ملف (حتى بصيغة open?id=) لا يُعامل كمجلد.
    expect(extractFolderId('https://drive.google.com/open?id=1n2Z80SfHC9YHk_56pBD5M26BcacHz9Di')).toBeNull()
  })

  test('يقرأ اسم الملف ومعرّفه من صفحة عرض المجلد', () => {
    const html = [
      '<div class="flip-entries"><div class="flip-entry" id="entry-1n2Z80SfHC9YHk_56pBD5M26BcacHz9Di" tabindex="0" role="link">',
      '<div class="flip-entry-info"><a href="https://drive.google.com/file/d/1n2Z80SfHC9YHk_56pBD5M26BcacHz9Di/view?usp=drive_web">',
      '<div class="flip-entry-list-icon"><img src="https://drive-thirdparty.googleusercontent.com/16/type/application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" alt=""/></div>',
      '<div class="flip-entry-title">total_point (5).xlsx</div></a></div>',
      '<div class="flip-entry-last-modified"><div>Nov 27</div></div></div></div>',
    ].join('')
    const files = parseEmbeddedFolder(html, new Date('2026-11-30T00:00:00Z'))
    expect(files).toHaveLength(1)
    expect(files[0]).toEqual({
      id: '1n2Z80SfHC9YHk_56pBD5M26BcacHz9Di',
      name: 'total_point (5).xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      modifiedAt: Date.UTC(2026, 10, 27, 12),
    })
  })

  test('يفهم التواريخ المختصرة ويتعامل معها', () => {
    const now = new Date('2026-01-02T00:00:00Z')
    expect(parseEmbeddedDate('Dec 30', now)).toBe(Date.UTC(2025, 11, 30, 12))
    expect(parseEmbeddedDate('Nov 27, 2024', now)).toBe(Date.UTC(2024, 10, 27, 12))
    expect(parseEmbeddedDate('غير معروف', now)).toBeNull()
  })

  test('يختار أحدث ملف إكسيل ويتجاهل غير الإكسيل', () => {
    const files = [
      { id: 'a', name: 'old.xlsx', mimeType: '', modifiedAt: Date.UTC(2025, 0, 1) },
      { id: 'b', name: 'notes.pdf', mimeType: 'application/pdf', modifiedAt: Date.UTC(2026, 0, 1) },
      { id: 'c', name: 'new.xlsm', mimeType: '', modifiedAt: Date.UTC(2025, 5, 1) },
      { id: 'd', name: 'no-date.xlsx', mimeType: '', modifiedAt: null },
    ]
    expect(pickWorkbookFile(files)?.id).toBe('c')
    expect(pickWorkbookFile([files[1]!])).toBeNull()
    expect(pickWorkbookFile([{ id: 'x', name: 'x.xlsx', mimeType: '', modifiedAt: null }])?.id).toBe('x')
  })
})

describe('وضع التشغيل المؤقت (GitHub Actions)', () => {
  test('بلا حد افتراضياً', () => {
    expect(loadConfig({}).runSeconds).toBe(0)
  })

  test('يقرأ RUN_SECONDS', () => {
    expect(loadConfig({ RUN_SECONDS: '19800' }).runSeconds).toBe(19800)
  })

  test('يتجاهل القيم غير الصالحة والسالبة', () => {
    expect(loadConfig({ RUN_SECONDS: 'abc' }).runSeconds).toBe(0)
    expect(loadConfig({ RUN_SECONDS: '-5' }).runSeconds).toBe(0)
  })
})
