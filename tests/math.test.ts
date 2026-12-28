import { describe, expect, it } from 'vitest'
import {
  aggregate,
  dailyRows,
  isCovered,
  latestPair,
  monthsBefore,
  normalize,
  periodKey,
  splitRange,
  statistics,
  validDate,
  yearsBefore,
} from '../src/math'
import type { Series } from '../src/types'
const fetchedAt = new Date().toISOString()
const series = (currency: string, values: [string, number][]): Series => ({
  currency,
  ranges: [],
  observations: values.map(([date, rate]) => ({ date, rate, via: 'ecb', fetchedAt })),
  latest: values.length
    ? { date: values.at(-1)![0], rate: values.at(-1)![1], via: 'ecb', fetchedAt }
    : undefined,
})
describe('same-date reference rate calculations', () => {
  const data = [
    series('USD', [
      ['2024-01-02', 2],
      ['2024-01-03', 4],
    ]),
    series('CNY', [
      ['2024-01-03', 8],
      ['2024-01-04', 12],
    ]),
  ]
  it('never bridges missing dates for cross rates', () => {
    expect(dailyRows(data, 'USD', ['CNY', 'EUR'], '2024-01-02', '2024-01-04')).toEqual([
      { date: '2024-01-02', values: [null, 0.5] },
      { date: '2024-01-03', values: [2, 0.25] },
      { date: '2024-01-04', values: [null, null] },
    ])
    expect(latestPair(data, 'USD', 'CNY')).toBeNull()
    expect(latestPair(data, 'EUR', 'USD')?.rate).toBe(4)
    expect(latestPair(data, 'USD', 'EUR')?.rate).toBe(0.25)
    expect(latestPair(data, 'EUR', 'EUR')?.rate).toBe(1)
  })
  it('uses daily arithmetic means and counts valid observations', () => {
    const rows = dailyRows(data, 'EUR', ['USD', 'CNY'], '2024-01-02', '2024-01-04')
    expect(aggregate(rows, 'week')[0]).toEqual({
      start: '2024-01-02',
      end: '2024-01-04',
      counts: [2, 2],
      values: [3, 10],
    })
    expect(
      aggregate(
        rows.filter((r) => r.date >= '2024-01-03'),
        'month',
      )[0]?.values,
    ).toEqual([4, 10])
    expect(statistics(rows, 0)).toMatchObject({
      mean: 3,
      count: 2,
      change: 100,
      first: 2,
      last: 4,
      high: 4,
      low: 2,
    })
    expect(statistics([{ date: '2024-01-02', values: [null] }], 0)).toBeNull()
  })
  it('indexes from the first common valid group, leaving earlier values blank', () => {
    const rows = dailyRows(data, 'EUR', ['USD', 'CNY'], '2024-01-02', '2024-01-04')
    const result = normalize(aggregate(rows, 'day'))
    expect(result.base?.end).toBe('2024-01-03')
    expect(result.values).toEqual([
      [null, null],
      [100, 100],
      [null, 150],
    ])
    expect(normalize(aggregate(rows.slice(0, 1), 'day')).base).toBeNull()
  })
})
describe('date and coverage boundaries', () => {
  it('handles UTC weeks, leap years and month ends', () => {
    expect(periodKey('2024-01-07', 'week')).toBe('2024-01-01')
    expect(periodKey('2024-01-08', 'week')).toBe('2024-01-08')
    expect(yearsBefore('2024-02-29', 1)).toBe('2023-02-28')
    expect(monthsBefore('2024-03-31', 1)).toBe('2024-02-29')
    expect(validDate('2024-02-30')).toBe(false)
    expect(validDate('2024-02-29')).toBe(true)
    expect(validDate('2024-2-1')).toBe(false)
  })
  it('requires contiguous query coverage and supports freshness', () => {
    const ranges = [
      { from: '2024-01-01', to: '2024-01-04', fetchedAt },
      { from: '2024-01-05', to: '2024-01-10', fetchedAt },
    ]
    expect(isCovered(ranges, '2024-01-01', '2024-01-10')).toBe(true)
    expect(isCovered(ranges.slice(1), '2024-01-01', '2024-01-10')).toBe(false)
    expect(
      isCovered(
        [{ ...ranges[0]!, fetchedAt: '2000-01-01T00:00:00Z' }],
        '2024-01-01',
        '2024-01-04',
        1000,
      ),
    ).toBe(false)
    const chunks = splitRange('1999-01-04', '2026-12-28')
    expect(chunks).toHaveLength(6)
    expect(
      isCovered(
        chunks.map((c) => ({ ...c, fetchedAt })),
        '1999-01-04',
        '2026-12-28',
      ),
    ).toBe(true)
    expect(splitRange('2024-01-01', '2024-01-01')).toEqual([
      { from: '2024-01-01', to: '2024-01-01' },
    ])
  })
})
