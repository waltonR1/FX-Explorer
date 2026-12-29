import { openDB, type DBSchema } from 'idb'
import type { Backup, Currency, Series, Settings, Observation, Coverage } from './types'
import { today, validDate, yearsBefore } from './math'

interface Database extends DBSchema {
  series: { key: string; value: Series }
  meta: { key: string; value: unknown }
}
const db = () =>
  openDB<Database>('fx-explorer', 1, {
    upgrade(d) {
      d.createObjectStore('series', { keyPath: 'currency' })
      d.createObjectStore('meta')
    },
  })
export const defaults = (): Settings => ({
  lang: 'zh',
  theme: 'system',
  base: 'EUR',
  quotes: ['USD', 'CNY', 'GBP', 'JPY'],
  favorites: ['EUR', 'USD', 'CNY', 'GBP', 'JPY'],
  rangePreset: '5y',
  views: [],
  from: yearsBefore(today(), 5),
  to: today(),
  frequency: 'day',
  mode: 'index',
  autoUpdate: true,
  converterBase: 'EUR',
  converterQuote: 'CNY',
})
export async function readLocal() {
  const d = await db()
  return {
    series: await d.getAll('series'),
    settings: await d.get('meta', 'settings'),
    currencies: (await d.get('meta', 'currencies')) as Currency[] | undefined,
  }
}
export async function saveSettings(settings: Settings) {
  await (await db()).put('meta', JSON.parse(JSON.stringify(settings)), 'settings')
}
export async function saveCurrencies(currencies: Currency[]) {
  await (await db()).put('meta', JSON.parse(JSON.stringify(currencies)), 'currencies')
}
export async function saveSeries(series: Series[]) {
  const d = await db()
  const tx = d.transaction('series', 'readwrite')
  for (const s of series) await tx.store.put(JSON.parse(JSON.stringify(s)))
  await tx.done
}
export function mergeSeries(
  existing: Series | undefined,
  currency: string,
  observations: Observation[],
  range?: Coverage,
  latest = false,
): Series {
  const records = new Map(existing?.observations.map((o) => [o.date, o]))
  // A successful historical recheck replaces that interval, including deleted/corrected records.
  if (range)
    for (const date of records.keys())
      if (date >= range.from && date <= range.to) records.delete(date)
  for (const o of observations) records.set(o.date, o)
  const last = observations.toSorted((a, b) => a.date.localeCompare(b.date)).at(-1)
  return {
    currency,
    observations: [...records.values()].sort((a, b) => a.date.localeCompare(b.date)),
    ranges: range
      ? [
          ...(existing?.ranges ?? []).filter((r) => !(r.from >= range.from && r.to <= range.to)),
          range,
        ]
      : (existing?.ranges ?? []),
    latest: latest ? last : existing?.latest,
  }
}
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
export function validateSettings(input: unknown, codes: Set<string>): Settings {
  if (!record(input)) throw new Error('Invalid settings')
  const settings = input as unknown as Settings
  const currency = (v: unknown): v is string => typeof v === 'string' && codes.has(v)
  if (
    !['zh', 'en'].includes(settings.lang) ||
    !['light', 'dark', 'system'].includes(settings.theme) ||
    !currency(settings.base) ||
    !currency(settings.converterBase) ||
    !currency(settings.converterQuote) ||
    !Array.isArray(settings.quotes) ||
    settings.quotes.length < 1 ||
    settings.quotes.length > 8 ||
    settings.quotes.some((c) => !currency(c) || c === settings.base) ||
    new Set(settings.quotes).size !== settings.quotes.length ||
    !Array.isArray(settings.favorites) ||
    settings.favorites.length > codes.size ||
    settings.favorites.some((c) => !currency(c)) ||
    !validDate(settings.from) ||
    !validDate(settings.to) ||
    settings.from < '1999-01-04' ||
    settings.from > settings.to ||
    settings.to > today() ||
    !['day', 'week', 'month', 'year'].includes(settings.frequency) ||
    !['raw', 'index'].includes(settings.mode) ||
    typeof settings.autoUpdate !== 'boolean'
  )
    throw new Error('Invalid settings')
  return JSON.parse(
    JSON.stringify({
      rangePreset: ['1m', '3m', '1y', '5y', '10y', 'all'].includes(settings.rangePreset ?? '')
        ? settings.rangePreset
        : null,
      views: Array.isArray(settings.views)
        ? settings.views.slice(0, 30).flatMap((view) => {
            if (
              !view ||
              typeof view.name !== 'string' ||
              !view.name.trim() ||
              view.name.length > 60
            )
              return []
            try {
              const { base, quotes, from, to, frequency, mode, rangePreset } = validateSettings(
                { ...settings, ...view, views: [] },
                codes,
              )
              return [{ name: view.name, base, quotes, from, to, frequency, mode, rangePreset }]
            } catch {
              return []
            }
          })
        : [],
      lang: settings.lang,
      theme: settings.theme,
      base: settings.base,
      quotes: settings.quotes,
      favorites: [...new Set(settings.favorites)],
      from: settings.from,
      to: settings.to,
      frequency: settings.frequency,
      mode: settings.mode,
      autoUpdate: settings.autoUpdate,
      converterBase: settings.converterBase,
      converterQuote: settings.converterQuote,
    }),
  ) as Settings
}
export function validateBackup(input: unknown, codes: Set<string>): Backup {
  if (
    !record(input) ||
    input.app !== 'fx-explorer' ||
    input.schemaVersion !== 1 ||
    !Array.isArray(input.series) ||
    input.series.length > codes.size
  )
    throw new Error('Invalid backup format')
  const settings = validateSettings(input.settings, codes)
  const currencies = new Set<string>()
  const observation = (o: unknown): o is Observation =>
    record(o) &&
    validDate(o.date) &&
    o.date >= '1999-01-04' &&
    o.date <= today() &&
    typeof o.rate === 'number' &&
    Number.isFinite(o.rate) &&
    o.rate > 0 &&
    ['ecb', 'frankfurter'].includes(o.via as string) &&
    typeof o.fetchedAt === 'string' &&
    Number.isFinite(Date.parse(o.fetchedAt))
  const series: Series[] = input.series.map((s) => {
    if (
      !record(s) ||
      typeof s.currency !== 'string' ||
      s.currency === 'EUR' ||
      !codes.has(s.currency) ||
      currencies.has(s.currency) ||
      !Array.isArray(s.observations) ||
      s.observations.length > 20000 ||
      !s.observations.every(observation) ||
      !Array.isArray(s.ranges) ||
      s.ranges.length > 10000
    )
      throw new Error('Invalid backup data')
    currencies.add(s.currency)
    const observations = s.observations as Observation[]
    if (
      new Set(observations.map((o) => o.date)).size !== observations.length ||
      (s.latest !== undefined && !observation(s.latest))
    )
      throw new Error('Invalid backup observations')
    const ranges: Coverage[] = s.ranges.map((r) => {
      if (
        !record(r) ||
        !validDate(r.from) ||
        !validDate(r.to) ||
        r.from < '1999-01-04' ||
        r.from > r.to ||
        r.to > today() ||
        typeof r.fetchedAt !== 'string' ||
        !Number.isFinite(Date.parse(r.fetchedAt))
      )
        throw new Error('Invalid backup coverage')
      return { from: r.from, to: r.to, fetchedAt: r.fetchedAt }
    })
    const copy = (o: Observation): Observation => ({
      date: o.date,
      rate: o.rate,
      via: o.via,
      fetchedAt: o.fetchedAt,
    })
    return {
      currency: s.currency,
      observations: observations.map(copy).sort((a, b) => a.date.localeCompare(b.date)),
      ranges,
      ...(s.latest ? { latest: copy(s.latest as Observation) } : {}),
    }
  })
  return {
    app: 'fx-explorer',
    schemaVersion: 1,
    exportedAt: typeof input.exportedAt === 'string' ? input.exportedAt : '',
    settings,
    series,
  }
}
// Fully validate before this atomic replacement; invalid imports never clear existing data.
export async function restoreBackup(backup: Backup) {
  const d = await db()
  const tx = d.transaction(['series', 'meta'], 'readwrite')
  await tx.objectStore('series').clear()
  for (const s of backup.series) await tx.objectStore('series').put(s)
  await tx.objectStore('meta').put(backup.settings, 'settings')
  await tx.done
}
