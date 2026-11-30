export type TelegramUser = { id: number; is_bot?: boolean; first_name?: string }
export type TelegramChat = { id: number; type: string }
export type TelegramMessage = {
  message_id: number
  from?: TelegramUser
  chat: TelegramChat
  date: number
  text?: string
}
export type TelegramCallbackQuery = {
  id: string
  from: TelegramUser
  data?: string
  message?: TelegramMessage
}
export type TelegramUpdate = {
  update_id: number
  message?: TelegramMessage
  edited_message?: TelegramMessage
  callback_query?: TelegramCallbackQuery
}

export type InlineKeyboard = { inline_keyboard: { text: string; callback_data: string }[][] }

export type SendMessageOptions = {
  reply_markup?: InlineKeyboard
  disable_web_page_preview?: boolean
  reply_to_message_id?: number
}

export class TelegramError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly retryAfter?: number,
  ) {
    super(message)
    this.name = 'TelegramError'
  }
}

export class TelegramClient {
  private readonly base: string

  constructor(token: string) {
    this.base = `https://api.telegram.org/bot${token}`
  }

  async call<T>(method: string, payload: Record<string, unknown> = {}): Promise<T> {
    const response = await fetch(`${this.base}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const json = (await response.json()) as {
      ok: boolean
      result?: T
      description?: string
      error_code?: number
      parameters?: { retry_after?: number }
    }
    if (!json.ok) {
      throw new TelegramError(
        json.description ?? `Telegram error (HTTP ${response.status})`,
        json.error_code ?? response.status,
        json.parameters?.retry_after,
      )
    }
    return json.result as T
  }

  async sendMessage(chatId: number | string, text: string, options: SendMessageOptions = {}): Promise<TelegramMessage> {
    return this.call<TelegramMessage>('sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: options.disable_web_page_preview ?? true,
      reply_markup: options.reply_markup,
      reply_to_message_id: options.reply_to_message_id,
    })
  }

  async sendDocument(
    chatId: number | string,
    file: Uint8Array,
    filename: string,
    caption: string,
    contentType: string,
    replyMarkup?: InlineKeyboard,
  ): Promise<TelegramMessage> {
    const form = new FormData()
    form.set('chat_id', String(chatId))
    form.set('caption', caption)
    form.set('parse_mode', 'HTML')
    if (replyMarkup) form.set('reply_markup', JSON.stringify(replyMarkup))
    form.set('document', new Blob([file], { type: contentType }), filename)

    const response = await fetch(`${this.base}/sendDocument`, { method: 'POST', body: form })
    const json = (await response.json()) as {
      ok: boolean
      result?: TelegramMessage
      description?: string
      error_code?: number
      parameters?: { retry_after?: number }
    }
    if (!json.ok) {
      throw new TelegramError(json.description ?? 'تعذر إرسال الملف', json.error_code, json.parameters?.retry_after)
    }
    return json.result as TelegramMessage
  }

  async sendChatAction(chatId: number | string, action = 'upload_document'): Promise<void> {
    await this.call('sendChatAction', { chat_id: chatId, action })
  }

  async getUpdates(offset: number, timeoutSeconds: number): Promise<TelegramUpdate[]> {
    return this.call<TelegramUpdate[]>('getUpdates', {
      offset,
      timeout: timeoutSeconds,
      allowed_updates: ['message', 'callback_query'],
    })
  }

  async answerCallbackQuery(id: string, text?: string): Promise<void> {
    await this.call('answerCallbackQuery', { callback_query_id: id, text })
  }

  async setMyCommands(commands: { command: string; description: string }[]): Promise<void> {
    await this.call('setMyCommands', { commands })
  }
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
