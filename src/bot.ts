import { columnLetterToIndex, type Config } from './config'
import { buildDistrictKml, countWithoutCoordinates } from './export-kml'
import { buildDistrictWorkbook } from './export-xlsx'
import {
  LEGAL_VALUES,
  listDistricts,
  matchDistrict,
  parseQuery,
  resendRowsForDistrict,
  rowsForDistrict,
  statusText,
  type District,
  type LegalFilter,
  type ResendScope,
  type StatusFilter,
} from './query'
import type { DatasetStore } from './store'
import { escapeHtml, TelegramError, type InlineKeyboard, type TelegramClient, type TelegramUpdate } from './telegram'
import type { Dataset } from './types'

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const KML_MIME = 'application/vnd.google-earth.kml+xml'
const FILE_LIMIT = 45 * 1024 * 1024

const SCOPES: StatusFilter[] = ['pending', 'answered', 'all']
const SCOPE_CODE: Record<StatusFilter, string> = { pending: 'p', answered: 'a', all: 'c' }
const SCOPE_FILE: Record<StatusFilter, string> = {
  pending: 'لم-يتم-الرد',
  answered: 'تم-الرد',
  all: 'كل-المتغيرات',
}
const LEGAL_CODES: (LegalFilter | null)[] = [null, ...LEGAL_VALUES]

const HELP_TEXT = [
  'أرسل اسم الحي مع نوع البيانات التي تريدها:',
  '',
  '• <code>حي المرج</code> — المتغيرات التي <b>لم يتم الرد</b> عليها (الافتراضي)',
  '• <code>حي المرج تم الرد</code> — المتغيرات التي <b>تم الرد</b> عليها فقط',
  '• <code>حي المرج الكل</code> — كل المتغيرات',
  '',
  'فلتر العمود V (القانوني):',
  '• <code>حي المرج قانوني</code>',
  '• <code>حي المرج غير قانوني</code>',
  '• <code>حي المرج قانوني مؤقت</code>',
  'عند استخدام هذا الفلتر يُرسل <b>تم الرد</b> افتراضياً، ويمكن جمعه مع الحالة:',
  '<code>حي المرج قانوني لم يتم الرد</code>',
  '',
  'فلتر الرفض / إعادة الإرسال (العمود AH يحتوي <b>إعادة الدراسة</b>):',
  '• <code>حي المرج مرفوض</code>',
  '• <code>حي المرج إعادة إرسال</code> — نفس النتيجة',
  'يعرض البوت اختيارين: <b>اليوم فقط</b> (أحدث تاريخ رد محافظة في العمود J) أو <b>كل المرفوض</b>، ويمكن جمعه مع القانوني أو kml.',
  '',
  'أضف <code>kml</code> لأي طلب لاستلامه كخريطة: <code>حي المرج قانوني kml</code>',
  '',
  'الأوامر:',
  '/الاحياء — قائمة الأحياء الموجودة في الملف',
  '/تحديث — إعادة تحميل الملف من جوجل درايف',
  '/help — هذه الرسالة',
].join('\n')

function slug(value: string): string {
  const cleaned = value
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return cleaned.slice(0, 60) || 'district'
}

function scopeFromCode(code: string): StatusFilter {
  return SCOPES.find((scope) => SCOPE_CODE[scope] === code) ?? 'pending'
}

function legalFromCode(code: string | undefined): LegalFilter | null {
  const index = Number.parseInt(code ?? '0', 10)
  return LEGAL_CODES[index] ?? null
}

function legalCode(legal: LegalFilter | null): string {
  const index = LEGAL_CODES.indexOf(legal)
  return String(index < 0 ? 0 : index)
}

function modeCode(scope: ResendScope | null): string {
  if (scope === 'all') return 'a'
  if (scope === 'latest') return 'r'
  return 'n'
}

function resendScopeFromCode(code: string): ResendScope | null {
  if (code === 'a') return 'all'
  if (code === 'r') return 'latest'
  return null
}

function formatCounts(total: number, answered: number, pending: number): string {
  return `إجمالي المتغيرات: <b>${total}</b> | تم الرد: <b>${answered}</b> | لم يتم الرد: <b>${pending}</b>`
}

function districtIndex(dataset: Dataset, district: District): number {
  return listDistricts(dataset).findIndex((item) => item.key === district.key)
}

function keyboard(candidates: District[], dataset: Dataset): InlineKeyboard | undefined {
  if (candidates.length === 0) return undefined
  const all = listDistricts(dataset)
  return {
    inline_keyboard: candidates.slice(0, 8).map((district) => {
      const index = all.findIndex((item) => item.key === district.key)
      return [{ text: `${district.name} (${district.pending} لم يتم الرد)`, callback_data: `xls:${index}:p:0:n` }]
    }),
  }
}

export class DistrictBot {
  constructor(
    private readonly config: Config,
    private readonly telegram: TelegramClient,
    private readonly store: DatasetStore,
  ) {}

  async handleUpdate(update: TelegramUpdate): Promise<void> {
    try {
      if (update.callback_query) {
        await this.onCallback(update)
        return
      }
      const message = update.message ?? update.edited_message
      if (!message?.text) return

      if (!this.isAllowed(message.from?.id)) {
        await this.telegram.sendMessage(message.chat.id, 'غير مصرح لك باستخدام هذا البوت.')
        return
      }

      const text = message.text.trim()
      if (text.startsWith('/')) {
        await this.onCommand(message.chat.id, text, message.from?.id)
        return
      }
      await this.onQuery(message.chat.id, text)
    } catch (error) {
      await this.reportError(update, error)
    }
  }

  private isAllowed(userId: number | undefined): boolean {
    if (this.config.allowedUserIds.length === 0) return true
    return userId !== undefined && this.config.allowedUserIds.includes(userId)
  }

  private async onCommand(chatId: number, text: string, userId: number | undefined): Promise<void> {
    const command = text.split(/[\s@]/)[0]!.toLowerCase()

    if (command === '/تحديث' || command === '/refresh') {
      this.store.invalidate()
      const { dataset } = await this.store.get(true)
      const districts = listDistricts(dataset).length
      await this.telegram.sendMessage(
        chatId,
        `تم تحديث البيانات من <b>${escapeHtml(dataset.source)}</b>\nورقة: ${escapeHtml(dataset.sheetName)}\nعدد المتغيرات: <b>${dataset.records.length}</b> — عدد الأحياء: <b>${districts}</b>\nأعمدة: الحي <b>${dataset.columns.district}</b> — الحالة <b>${dataset.columns.status}</b> — القانوني <b>${dataset.columns.legal}</b> — تاريخ رد المحافظة <b>${dataset.columns.reply}</b>`,
      )
      return
    }

    if (command === '/الاحياء' || command === '/districts') {
      const { dataset } = await this.store.get()
      await this.sendDistrictList(chatId, dataset)
      return
    }

    if (command === '/id' && userId !== undefined) {
      await this.telegram.sendMessage(chatId, `معرّفك: <code>${userId}</code>`)
      return
    }

    await this.telegram.sendMessage(chatId, HELP_TEXT)
  }

  private async onQuery(chatId: number, text: string): Promise<void> {
    const query = parseQuery(text)
    if (!query.districtText) {
      await this.telegram.sendMessage(
        chatId,
        'اكتب اسم الحي مع ما تريده، مثال: <code>حي المرج تم الرد</code> أو <code>حي المرج قانوني kml</code>',
      )
      return
    }

    await this.telegram.sendChatAction(chatId, 'typing')
    const { dataset } = await this.store.get()
    const { district, candidates } = matchDistrict(dataset, query.districtText)

    if (!district) {
      if (candidates.length === 0) {
        await this.telegram.sendMessage(
          chatId,
          `لم أجد حياً بهذا الاسم: <b>${escapeHtml(query.districtText)}</b>\nجرّب /الاحياء لعرض الأسماء المتاحة.`,
        )
        return
      }
      await this.telegram.sendMessage(
        chatId,
        `وجدت أكثر من احتمال لـ <b>${escapeHtml(query.districtText)}</b>. اختر الحي:`,
        { reply_markup: keyboard(candidates, dataset) },
      )
      return
    }

    if (query.resend) {
      await this.sendResendChoice(chatId, dataset, district, query.legal, query.wantKml)
      return
    }

    await this.sendDistrictResult(chatId, dataset, district, query.status, query.legal, query.wantKml, null)
  }

  /** عند طلب "مرفوض" نعرض اختياراً: صفوف أحدث تاريخ (J) فقط أو كل الصفوف المرفوضة. */
  private async sendResendChoice(
    chatId: number,
    dataset: Dataset,
    district: District,
    legal: LegalFilter | null,
    wantKml: boolean,
  ): Promise<void> {
    const all = resendRowsForDistrict(dataset, district, legal, 'all')
    const latestScope = resendRowsForDistrict(dataset, district, legal, 'latest')
    const counts = formatCounts(all.total, all.answered, all.pending)
    const index = districtIndex(dataset, district)
    const legalButton = legalCode(legal)
    const action = wantKml ? 'kml' : 'xls'
    const rejected = all.rejected ?? all.rows.length

    if (all.rows.length === 0 && latestScope.rows.length === 0) {
      await this.telegram.sendMessage(
        chatId,
        [
          `لا توجد متغيرات «مرفوض / إعادة إرسال» في <b>${escapeHtml(district.name)}</b>.`,
          counts,
          legal ? `⚖️ القانوني: ${escapeHtml(legal)}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      )
      return
    }

    const text = [
      `📍 <b>${escapeHtml(district.name)}</b>`,
      counts,
      `♻️ مرفوض / إعادة إرسال: <b>${rejected}</b>${legal ? ` — القانوني: ${escapeHtml(legal)}` : ''}`,
      latestScope.latest
        ? `🕓 آخر تاريخ رد محافظة (J): <b>${latestScope.latest}</b> — متغيرات هذا اليوم: <b>${latestScope.rows.length}</b>`
        : '🕓 لا يوجد تاريخ رد محافظة في هذه المتغيرات.',
      '',
      'اختر ما تريد إرساله:',
    ].join('\n')

    const buttons: InlineKeyboard = {
      inline_keyboard: [
        [
          {
            text: latestScope.latest
              ? `📅 اليوم فقط ${latestScope.latest} (${latestScope.rows.length})`
              : '📅 اليوم فقط (0)',
            callback_data: `${action}:${index}:p:${legalButton}:${modeCode('latest')}`,
          },
        ],
        [
          {
            text: `📋 كل المرفوض (${rejected})`,
            callback_data: `${action}:${index}:p:${legalButton}:${modeCode('all')}`,
          },
        ],
      ],
    }

    await this.telegram.sendMessage(chatId, text, { reply_markup: buttons })
  }

  private async sendDistrictResult(
    chatId: number,
    dataset: Dataset,
    district: District,
    status: StatusFilter,
    legal: LegalFilter | null,
    wantKml: boolean,
    resendScope: ResendScope | null = null,
  ): Promise<void> {
    const resend = resendScope !== null
    const result = resend
      ? resendRowsForDistrict(dataset, district, legal, resendScope)
      : rowsForDistrict(dataset, district, status, legal)
    const scopeLabel = resend
      ? resendScope === 'all'
        ? 'مرفوض / إعادة إرسال — كل المرفوض'
        : 'مرفوض / إعادة إرسال — اليوم فقط'
      : statusText(status)
    const counts = formatCounts(result.total, result.answered, result.pending)
    const index = districtIndex(dataset, district)
    const legalButton = legalCode(legal)

    if (result.rows.length === 0) {
      const text = resend
        ? [
            `لا توجد متغيرات «مرفوض / إعادة إرسال» في <b>${escapeHtml(district.name)}</b>.`,
            counts,
            result.latest
              ? `🕓 آخر تاريخ رد محافظة (J): <b>${result.latest}</b>`
              : '🕓 لا يوجد تاريخ رد محافظة في هذه المتغيرات.',
            legal ? `⚖️ القانوني: ${escapeHtml(legal)}` : '',
          ]
            .filter(Boolean)
            .join('\n')
        : status === 'pending' && result.pending === 0
          ? `✅ <b>${escapeHtml(district.name)}</b>\n${counts}\nكل المتغيرات في هذا الحي تم الرد عليها.`
          : [
              `لا توجد متغيرات مطابقة في <b>${escapeHtml(district.name)}</b>.`,
              counts,
              `📄 النطاق: ${statusText(status)}`,
              legal ? `⚖️ القانوني: ${escapeHtml(legal)}` : '',
            ]
              .filter(Boolean)
              .join('\n')

      const alternatives = SCOPES.filter((scope) => scope !== status).map((scope) => [
        {
          text: `إرسال ${statusText(scope)} (Excel)`,
          callback_data: `xls:${index}:${SCOPE_CODE[scope]}:${legalButton}:${modeCode(null)}`,
        },
      ])
      await this.telegram.sendMessage(chatId, text, {
        reply_markup: alternatives.length > 0 ? { inline_keyboard: alternatives } : undefined,
      })
      return
    }

    await this.telegram.sendChatAction(chatId, 'upload_document')
    const baseName = resend
      ? `${slug(district.name)}-مرفوض${resendScope === 'all' ? '-كل-المرفوض' : result.latest ? `-${result.latest}` : ''}${legal ? `-${slug(legal)}` : ''}`
      : `${slug(district.name)}-${SCOPE_FILE[status]}${legal ? `-${slug(legal)}` : ''}`

    const caption = [
      `📍 <b>${escapeHtml(district.name)}</b>`,
      counts,
      `📄 النطاق: ${scopeLabel} — عدد الصفوف في الملف: <b>${result.rows.length}</b>`,
      resend && result.latest ? `🕓 آخر تاريخ رد محافظة (J): <b>${result.latest}</b>` : '',
      resend && resendScope === 'all' ? '📋 النطاق الزمني: كل الصفوف المرفوضة' : '',
      legal ? `⚖️ القانوني (V): <b>${escapeHtml(legal)}</b>` : '',
    ]
      .filter(Boolean)
      .join('\n')

    const alternate: InlineKeyboard | undefined = wantKml
      ? {
          inline_keyboard: [
            [
              {
                text: '📊 إرسال نفس البيانات Excel',
                callback_data: `xls:${index}:${SCOPE_CODE[status]}:${legalButton}:${modeCode(resendScope)}`,
              },
            ],
          ],
        }
      : {
          inline_keyboard: [
            [
              {
                text: '🗺 إرسال نفس البيانات KML',
                callback_data: `kml:${index}:${SCOPE_CODE[status]}:${legalButton}:${modeCode(resendScope)}`,
              },
            ],
          ],
        }

    if (wantKml) {
      const bytes = new TextEncoder().encode(buildDistrictKml(dataset, result.rows, district.name))
      if (bytes.byteLength > FILE_LIMIT) {
        await this.telegram.sendMessage(chatId, 'الملف أكبر من الحد المسموح به لتليجرام. جرّب حياً آخر أو قلّل النطاق.')
        return
      }
      const skipped = countWithoutCoordinates(result.rows)
      const note = skipped > 0 ? `\n⚠️ ${skipped} متغير بدون إحداثيات (لم يُضف للخريطة)` : ''
      await this.telegram.sendDocument(chatId, bytes, `${baseName}.kml`, `${caption}${note}`, KML_MIME, alternate)
      return
    }

    const bytes = await buildDistrictWorkbook(dataset, result.rows, {
      district: district.name,
      scope: scopeLabel,
      legal,
      columnLimit: columnLetterToIndex(this.config.exportLastColumn) + 1,
      latestDate: !resend ? undefined : resendScope === 'latest' ? (result.latest ?? null) : null,
    })
    if (bytes.byteLength > FILE_LIMIT) {
      await this.telegram.sendMessage(chatId, 'الملف أكبر من الحد المسموح به لتليجرام. جرّب حياً آخر.')
      return
    }
    await this.telegram.sendDocument(chatId, bytes, `${baseName}.xlsx`, caption, XLSX_MIME, alternate)
  }

  private async onCallback(update: TelegramUpdate): Promise<void> {
    const callback = update.callback_query!
    if (!this.isAllowed(callback.from.id)) {
      await this.telegram.answerCallbackQuery(callback.id, 'غير مصرح')
      return
    }
    const chatId = callback.message?.chat.id
    if (!chatId) {
      await this.telegram.answerCallbackQuery(callback.id)
      return
    }

    const [action, rawIndex = '', rawScope = 'p', rawLegal = '0', rawMode = 'n'] = (callback.data ?? '').split(':')
    if (action !== 'xls' && action !== 'kml') {
      await this.telegram.answerCallbackQuery(callback.id)
      return
    }

    await this.telegram.answerCallbackQuery(callback.id)
    const { dataset } = await this.store.get()
    const district = listDistricts(dataset)[Number.parseInt(rawIndex, 10)]
    if (!district) {
      await this.telegram.sendMessage(chatId, 'تغيّرت البيانات، أرسل اسم الحي مرة أخرى.')
      return
    }
    await this.sendDistrictResult(
      chatId,
      dataset,
      district,
      scopeFromCode(rawScope),
      legalFromCode(rawLegal),
      action === 'kml',
      resendScopeFromCode(rawMode),
    )
  }

  private async sendDistrictList(chatId: number, dataset: Dataset): Promise<void> {
    const districts = listDistricts(dataset)
    if (districts.length === 0) {
      await this.telegram.sendMessage(chatId, 'لا توجد أحياء في الملف الحالي.')
      return
    }
    const lines = districts.map(
      (district) => `• ${escapeHtml(district.name)} — ${district.total} متغير (${district.pending} لم يتم الرد)`,
    )
    let chunk = `<b>الأحياء (${districts.length}):</b>\n`
    for (const line of lines) {
      if (chunk.length + line.length > 3800) {
        await this.telegram.sendMessage(chatId, chunk)
        chunk = ''
      }
      chunk += `${line}\n`
    }
    if (chunk.trim()) await this.telegram.sendMessage(chatId, chunk)
  }

  private async reportError(update: TelegramUpdate, error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[bot] خطأ:', message)
    const chatId = update.callback_query?.message?.chat.id ?? update.message?.chat.id
    if (!chatId) return

    const detail =
      error instanceof TelegramError && error.code === 400 ? '\n(تعذر إرسال الملف — تأكد من حجمه)' : ''
    try {
      await this.telegram.sendMessage(
        chatId,
        `حدث خطأ أثناء معالجة الطلب:\n<code>${escapeHtml(message.slice(0, 400))}</code>${detail}`,
      )
    } catch {
      // لا شيء إضافي لعمله إذا فشل إرسال رسالة الخطأ.
    }
  }
}
