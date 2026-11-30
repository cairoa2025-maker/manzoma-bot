import type { Config } from './config'
import { downloadWorkbook } from './drive'
import { readWorkbook } from './read'
import type { Dataset } from './types'

export type LoadResult = { dataset: Dataset; fromCache: boolean }

/** يحمّل الملف من درايف ويحتفظ به في الذاكرة لمدة قصيرة. */
export class DatasetStore {
  private cached: Dataset | null = null
  private inflight: Promise<Dataset> | null = null

  constructor(private readonly config: Config) {}

  async get(force = false): Promise<LoadResult> {
    if (!force && this.cached && Date.now() - this.cached.loadedAt.getTime() < this.config.cacheTtlMs) {
      return { dataset: this.cached, fromCache: true }
    }
    if (this.inflight) return { dataset: await this.inflight, fromCache: false }

    this.inflight = (async () => {
      const downloaded = await downloadWorkbook(this.config)
      const dataset = await readWorkbook(downloaded.bytes, this.config, downloaded.source)
      this.cached = dataset
      return dataset
    })()

    try {
      return { dataset: await this.inflight, fromCache: false }
    } finally {
      this.inflight = null
    }
  }

  invalidate(): void {
    this.cached = null
  }

  get lastLoadedAt(): Date | null {
    return this.cached?.loadedAt ?? null
  }
}
