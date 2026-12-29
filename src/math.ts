import type { DailyRow, Frequency, Group, Series } from './types'

export const validDate = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v
export const today = () => new Date().toISOString().slice(0, 10)
export function yearsBefore(date: string, n: number) {
  const d = new Date(date + 'T00:00:00Z')
  const month = d.getUTCMonth()
  d.setUTCFullYear(d.getUTCFullYear() - n)
  if (d.getUTCMonth() !== month) d.setUTCDate(0)
  return d.toISOString().slice(0, 10)
}
export function monthsBefore(date: string, n: number) {
  const d = new Date(date + 'T00:00:00Z')
  const day = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() - n)
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(day, end))
  return d.toISOString().slice(0, 10)
}
export function periodKey(date: string, frequency: Frequency) {
  if (frequency === 'day') return date
  if (frequency === 'month') return date.slice(0, 7)
  if (frequency === 'year') return date.slice(0, 4)
  const d = new Date(date + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}
// Only EUR observations sharing the exact publication date can form a cross rate.
export function dailyRows(
  series: Series[],
  base: string,
  quotes: string[],
  from: string,
  to: string,
): DailyRow[] {
  const maps = new Map(
    series.map((s) => [s.currency, new Map(s.observations.map((o) => [o.date, o.rate]))]),
  )
  const dates = new Set<string>()
  for (const currency of new Set([base, ...quotes]))
    for (const date of maps.get(currency)?.keys() ?? [])
      if (date >= from && date <= to) dates.add(date)
  return [...dates].sort().map((date) => {
    const denominator = base === 'EUR' ? 1 : maps.get(base)?.get(date)
    return {
      date,
      values: quotes.map((quote) => {
        const numerator = quote === 'EUR' ? 1 : maps.get(quote)?.get(date)
        return denominator && numerator ? numerator / denominator : null
      }),
    }
  })
}
export function aggregate(rows: DailyRow[], frequency: Frequency): Group[] {
  const groups = new Map<string, { start: string; end: string; sums: number[]; counts: number[] }>()
  for (const row of rows) {
    const key = periodKey(row.date, frequency)
    if (!groups.has(key))
      groups.set(key, {
        start: row.date,
        end: row.date,
        sums: row.values.map(() => 0),
        counts: row.values.map(() => 0),
      })
    const group = groups.get(key)!
    group.end = row.date
    row.values.forEach((v, i) => {
      if (v !== null) {
        group.sums[i]! += v
        group.counts[i]!++
      }
    })
  }
  return [...groups.values()].map((g) => ({
    start: g.start,
    end: g.end,
    counts: g.counts,
    values: g.sums.map((sum, i) => (g.counts[i] ? sum / g.counts[i]! : null)),
  }))
}
export function normalize(groups: Group[]) {
  const index = groups.findIndex((g) => g.values.every((v) => v !== null))
  const base = index < 0 ? null : groups[index]!
  return {
    base,
    values: groups.map((g, i) =>
      g.values.map((v, j) =>
        i < index || v === null || !base ? null : (v / base.values[j]!) * 100,
      ),
    ),
  }
}
export function statistics(rows: DailyRow[], i: number) {
  const points = rows.filter((r) => r.values[i] !== null)
  if (!points.length) return null
  const values = points.map((r) => r.values[i]!)
  return {
    first: values[0]!,
    last: values.at(-1)!,
    high: Math.max(...values),
    low: Math.min(...values),
    mean: values.reduce((a, b) => a + b, 0) / values.length,
    change: (values.at(-1)! / values[0]! - 1) * 100,
    count: values.length,
    start: points[0]!.date,
    end: points.at(-1)!.date,
  }
}
export function latestPair(series: Series[], base: string, quote: string) {
  if (base === quote) return { rate: 1, date: null, fetchedAt: null, via: [] as string[] }
  const a = base === 'EUR' ? null : series.find((s) => s.currency === base)?.latest
  const b = quote === 'EUR' ? null : series.find((s) => s.currency === quote)?.latest
  if ((base !== 'EUR' && !a) || (quote !== 'EUR' && !b) || (a && b && a.date !== b.date))
    return null
  return {
    rate: (b?.rate ?? 1) / (a?.rate ?? 1),
    date: (a ?? b)!.date,
    fetchedAt: [a?.fetchedAt, b?.fetchedAt].filter((v): v is string => !!v).sort()[0]!,
    via: [...new Set([a?.via, b?.via].filter((v): v is NonNullable<typeof v> => !!v))],
  }
}
export function isCovered(
  ranges: { from: string; to: string; fetchedAt: string }[],
  from: string,
  to: string,
  maxAgeMs = Infinity,
) {
  let cursor = from
  for (const range of [...ranges]
    .filter((r) => Date.now() - Date.parse(r.fetchedAt) <= maxAgeMs)
    .sort((a, b) => a.from.localeCompare(b.from))) {
    if (range.to < cursor) continue
    if (range.from > cursor) return false
    if (range.to >= to) return true
    const d = new Date(range.to + 'T00:00:00Z')
    d.setUTCDate(d.getUTCDate() + 1)
    cursor = d.toISOString().slice(0, 10)
  }
  return false
}
export function splitRange(from: string, to: string) {
  const chunks: { from: string; to: string }[] = []
  let cursor = from
  while (cursor <= to) {
    const d = new Date(cursor + 'T00:00:00Z')
    d.setUTCFullYear(d.getUTCFullYear() + 5)
    d.setUTCDate(d.getUTCDate() - 1)
    const end = d.toISOString().slice(0, 10) < to ? d.toISOString().slice(0, 10) : to
    chunks.push({ from: cursor, to: end })
    const next = new Date(end + 'T00:00:00Z')
    next.setUTCDate(next.getUTCDate() + 1)
    cursor = next.toISOString().slice(0, 10)
  }
  return chunks
}

export function shiftDate(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10)
}

export function coverageGaps(ranges: Series['ranges'], from: string, to: string) {
  const gaps: { from: string; to: string }[] = []
  let cursor = from
  for (const range of [...ranges].sort((a, b) => a.from.localeCompare(b.from))) {
    if (range.to < cursor) continue
    if (range.from > to) break
    if (range.from > cursor) gaps.push({ from: cursor, to: shiftDate(range.from, -1) })
    if (range.to >= to) return gaps
    cursor = shiftDate(range.to, 1)
  }
  if (cursor <= to) gaps.push({ from: cursor, to })
  return gaps
}

export function historicalPair(series: Series[], base: string, quote: string, date: string) {
  if (base === quote) return latestPair(series, base, quote)
  const from = shiftDate(date, -14)
  const observation = dailyRows(series, base, [quote], from, date)
    .reverse()
    .find((row) => row.values[0] !== null)
  if (!observation) return null
  return latestPair(
    series.map((item) => ({
      ...item,
      latest: item.observations.find((row) => row.date === observation.date),
    })),
    base,
    quote,
  )
}
