import type { DailyRow, Group, Mode, Frequency, Series } from './types'
import { ECB_SOURCE } from './api'

export function download(content: Blob, name: string) {
  const url = URL.createObjectURL(content)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
}
export function csvCell(value: unknown) {
  const v = value == null ? '' : String(value)
  return /[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v
}
export function exportData(
  base: string,
  quotes: string[],
  groups: Group[],
  indexed: (number | null)[][],
  rows: DailyRow[],
  series: Series[],
  frequency: Frequency,
  mode: Mode,
  indexBase: string | null,
) {
  const from = groups[0]?.start
  const to = groups.at(-1)?.end
  const observations = series
    .filter((s) => [base, ...quotes].includes(s.currency))
    .map((s) => ({
      currency: s.currency,
      observations: s.observations.filter((o) => from && to && o.date >= from && o.date <= to),
    }))
  return {
    app: 'fx-explorer',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    source: 'ECB',
    sourceUrl: ECB_SOURCE,
    base,
    quotes,
    frequency,
    mode,
    from,
    to,
    indexBase,
    method:
      'EUR same-date cross rates; period arithmetic means; statistics use underlying daily observations; no interpolation or forward-fill',
    groups: groups.map((g, i) => ({ ...g, indexed: indexed[i] })),
    daily: rows.filter((r) => from && to && r.date >= from && r.date <= to),
    observations,
  }
}
export function exportCsv(data: ReturnType<typeof exportData>) {
  const header = [
    'period_start',
    'period_end',
    'frequency',
    'base',
    'quote',
    'rate',
    'daily_count',
    'index',
    'index_base',
    'source',
    'transport',
    'retrieved_at',
    'source_url',
  ]
  const rows: unknown[][] = [header]
  for (const group of data.groups)
    data.quotes.forEach((quote, i) => {
      const obs = data.observations.flatMap((s) =>
        s.observations.filter(
          (o) =>
            o.date >= group.start && o.date <= group.end && [data.base, quote].includes(s.currency),
        ),
      )
      rows.push([
        group.start,
        group.end,
        data.frequency,
        data.base,
        quote,
        group.values[i],
        group.counts[i],
        group.indexed?.[i],
        data.indexBase,
        'ECB',
        [...new Set(obs.map((o) => o.via))].join('|'),
        [...new Set(obs.map((o) => o.fetchedAt))].join('|'),
        data.sourceUrl,
      ])
    })
  return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n')
}
