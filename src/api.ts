import { validDate } from './math'
import type { Observation, Currency } from './types'

export const ECB_SOURCE =
  'https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html'
export const FRANKFURTER = 'https://api.frankfurter.dev/v2/providers/ecb/rates'
export interface RateBatch {
  observations: Map<string, Observation[]>
  url: string
}
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

export function parseFrankfurter(
  data: unknown,
  currencies: string[],
  fetchedAt: string,
  from?: string,
  to?: string,
) {
  if (!Array.isArray(data)) throw new Error('Invalid rate response')
  const result = new Map(currencies.map((c) => [c, [] as Observation[]]))
  for (const row of data) {
    if (
      typeof row !== 'object' ||
      row === null ||
      row.base !== 'EUR' ||
      !result.has(row.quote) ||
      !validDate(row.date) ||
      !positive(row.rate)
    )
      throw new Error('Invalid ECB observation')
    if ((from && row.date < from) || (to && row.date > to)) continue
    result.get(row.quote)!.push({ date: row.date, rate: row.rate, via: 'frankfurter', fetchedAt })
  }
  return result
}
// ECB CSV fields are unquoted for this dataset, but parse quoted fields defensively.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let value = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        value += '"'
        i++
      } else quoted = !quoted
    } else if (c === ',' && !quoted) {
      row.push(value)
      value = ''
    } else if (c === '\n' && !quoted) {
      row.push(value.replace(/\r$/, ''))
      if (row.some(Boolean)) rows.push(row)
      row = []
      value = ''
    } else value += c
  }
  if (quoted) throw new Error('Invalid CSV')
  if (value || row.length) {
    row.push(value.replace(/\r$/, ''))
    rows.push(row)
  }
  return rows
}
export function parseEcb(
  text: string,
  currencies: string[],
  fetchedAt: string,
  from?: string,
  to?: string,
) {
  const [header, ...rows] = parseCsv(text.replace(/^\uFEFF/, ''))
  const fields = ['CURRENCY', 'CURRENCY_DENOM', 'TIME_PERIOD', 'OBS_VALUE', 'EXR_TYPE', 'FREQ']
  if (!header || fields.some((f) => !header.includes(f))) throw new Error('Invalid ECB CSV header')
  const idx = Object.fromEntries(fields.map((f) => [f, header.indexOf(f)])) as Record<
    string,
    number
  >
  const result = new Map(currencies.map((c) => [c, [] as Observation[]]))
  for (const row of rows) {
    const currency = row[idx.CURRENCY!]!
    const date = row[idx.TIME_PERIOD!]!
    const value = row[idx.OBS_VALUE!]
    if (
      row[idx.CURRENCY_DENOM!] !== 'EUR' ||
      row[idx.EXR_TYPE!] !== 'SP00' ||
      row[idx.FREQ!] !== 'D' ||
      !result.has(currency) ||
      !validDate(date)
    )
      throw new Error('Invalid ECB CSV series')
    if (!value || value === 'NaN') continue
    const rate = Number(value)
    if (!positive(rate)) throw new Error('Invalid ECB CSV value')
    if ((from && date < from) || (to && date > to)) continue
    result.get(currency)!.push({ date, rate, via: 'ecb', fetchedAt })
  }
  return result
}
async function response(url: string, signal?: AbortSignal) {
  const r = await fetch(url, {
    signal: AbortSignal.any([AbortSignal.timeout(18000), ...(signal ? [signal] : [])]),
    cache: 'no-store',
  })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r
}
export async function fetchRates(
  currencies: string[],
  from?: string,
  to?: string,
  signal?: AbortSignal,
): Promise<RateBatch> {
  const codes = [...new Set(currencies)].filter((c) => c !== 'EUR')
  if (!codes.length) return { observations: new Map(), url: FRANKFURTER }
  if (codes.some((c) => !/^[A-Z]{3}$/.test(c))) throw new Error('Invalid currency')
  const params = new URLSearchParams({ base: 'EUR', quotes: codes.join(',') })
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  const url = `${FRANKFURTER}?${params}`
  const fetchedAt = new Date().toISOString()
  try {
    const r = await response(url, signal)
    return { observations: parseFrankfurter(await r.json(), codes, fetchedAt, from, to), url }
  } catch (error) {
    if (signal?.aborted) throw error
    const params = new URLSearchParams({ format: 'csvdata' })
    if (from) {
      params.set('startPeriod', from)
      if (to) params.set('endPeriod', to)
    } else params.set('lastNObservations', '1')
    const fallback = `https://data-api.ecb.europa.eu/service/data/EXR/D.${codes.join('+')}.EUR.SP00.A?${params}`
    const r = await response(fallback, signal)
    return { observations: parseEcb(await r.text(), codes, fetchedAt, from, to), url: fallback }
  }
}
export async function fetchCurrencies(signal?: AbortSignal): Promise<Currency[]> {
  const r = await response('https://api.frankfurter.dev/v2/currencies?providers=ECB', signal)
  const data: unknown = await r.json()
  if (!Array.isArray(data) || !data.length) throw new Error('Invalid currency catalogue')
  return data.map((c) => {
    if (
      !c ||
      typeof c !== 'object' ||
      !/^[A-Z]{3}$/.test(c.iso_code) ||
      typeof c.name !== 'string' ||
      !validDate(c.start_date) ||
      !validDate(c.end_date)
    )
      throw new Error('Invalid currency catalogue')
    return { iso_code: c.iso_code, name: c.name, start_date: c.start_date, end_date: c.end_date }
  })
}
