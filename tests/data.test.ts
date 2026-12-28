import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchRates, parseCsv, parseEcb, parseFrankfurter } from '../src/api'
import {
  defaults,
  mergeSeries,
  readLocal,
  restoreBackup,
  saveSeries,
  validateBackup,
} from '../src/storage'
import { exportCsv, exportData } from '../src/exports'
const timestamp = new Date().toISOString()
const o = { date: '2024-01-02', rate: 2, via: 'ecb' as const, fetchedAt: timestamp }
const codes = new Set(['EUR', 'USD', 'CNY', 'GBP', 'JPY'])
afterEach(() => vi.unstubAllGlobals())
describe('provider parsing and failover', () => {
  it('filters observations outside the requested range', () => {
    const result = parseFrankfurter(
      [
        { base: 'EUR', quote: 'USD', date: '2023-12-29', rate: 2 },
        { base: 'EUR', quote: 'USD', date: o.date, rate: 3 },
      ],
      ['USD'],
      timestamp,
      '2024-01-01',
      '2024-01-05',
    )
    expect(result.get('USD')).toEqual([{ ...o, rate: 3, via: 'frankfurter' }])
    expect(() =>
      parseFrankfurter([{ base: 'USD', quote: 'CNY', date: o.date, rate: 0 }], ['CNY'], timestamp),
    ).toThrow()
    expect(() => parseFrankfurter({ error: true }, ['USD'], timestamp)).toThrow()
  })
  it('parses official CSV and skips missing observations', () => {
    const csv =
      'CURRENCY,CURRENCY_DENOM,TIME_PERIOD,OBS_VALUE,EXR_TYPE,FREQ\r\nUSD,EUR,2024-01-02,2,SP00,D\r\nUSD,EUR,2024-01-03,,SP00,D\r\n'
    expect(parseEcb(csv, ['USD'], timestamp).get('USD')).toEqual([o])
    expect(parseCsv('a,b\n"a,b","a""b"')).toEqual([
      ['a', 'b'],
      ['a,b', 'a"b'],
    ])
    expect(() => parseEcb(csv.replace('USD,EUR', 'USD,GBP'), ['USD'], timestamp)).toThrow()
  })
  it('uses the explicit ECB endpoint and only falls back to the same official series', async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Network error'))
      .mockResolvedValueOnce(
        new Response(
          'CURRENCY,CURRENCY_DENOM,TIME_PERIOD,OBS_VALUE,EXR_TYPE,FREQ\nUSD,EUR,2024-01-02,2,SP00,D',
        ),
      )
    vi.stubGlobal('fetch', fetcher)
    const result = await fetchRates(['EUR', 'USD'], '2024-01-01', '2024-01-05')
    expect(fetcher.mock.calls[0]![0]).toContain('/v2/providers/ecb/rates?')
    expect(fetcher.mock.calls[1]![0]).toContain(
      'data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?',
    )
    expect(result.observations.get('USD')?.[0]?.via).toBe('ecb')
  })
  it('does not retry on cancellation', async () => {
    const controller = new AbortController()
    controller.abort()
    const fetcher = vi.fn().mockRejectedValue(new DOMException('Aborted', 'AbortError'))
    vi.stubGlobal('fetch', fetcher)
    await expect(fetchRates(['USD'], undefined, undefined, controller.signal)).rejects.toThrow()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
describe('cache, backup and export integrity', () => {
  it('replaces revised intervals including deleted observations', () => {
    const before = mergeSeries(undefined, 'USD', [o, { ...o, date: '2024-01-03', rate: 3 }], {
      from: '2024-01-01',
      to: '2024-01-03',
      fetchedAt: timestamp,
    })
    const after = mergeSeries(before, 'USD', [{ ...o, rate: 4 }], {
      from: '2024-01-01',
      to: '2024-01-03',
      fetchedAt: timestamp,
    })
    expect(after.observations).toEqual([{ ...o, rate: 4 }])
    expect(after.ranges).toHaveLength(1)
  })
  it('validates all data before atomic replacement', async () => {
    const record = mergeSeries(undefined, 'USD', [o], undefined, true)
    await saveSeries([record])
    const backup = {
      app: 'fx-explorer',
      schemaVersion: 1,
      exportedAt: timestamp,
      settings: defaults(),
      series: [record],
    }
    expect(() =>
      validateBackup(
        { ...backup, series: [{ ...record, observations: [{ ...o, rate: -1 }] }] },
        codes,
      ),
    ).toThrow()
    expect(
      (await readLocal()).series.find((s) => s.currency === 'USD')?.observations[0]?.rate,
    ).toBe(2)
    expect(() =>
      validateBackup({ ...backup, settings: { ...defaults(), quotes: ['XYZ'] } }, codes),
    ).toThrow()
    expect(() => validateBackup({ ...backup, series: [record, record] }, codes)).toThrow()
    const valid = validateBackup(
      { ...backup, series: [{ ...record, observations: [{ ...o, rate: 8 }] }] },
      codes,
    )
    await restoreBackup(valid)
    expect((await readLocal()).series[0]?.observations[0]?.rate).toBe(8)
  })
  it('exports exact values, null gaps, daily provenance and fixed index base', () => {
    const groups = [{ start: o.date, end: o.date, values: [2, null], counts: [1, 0] }]
    const data = exportData(
      'EUR',
      ['USD', 'CNY'],
      groups,
      [[100, null]],
      [{ date: o.date, values: [2, null] }],
      [mergeSeries(undefined, 'USD', [o])],
      'day',
      'index',
      o.date,
    )
    expect(data.observations[0]?.observations[0]).toEqual(o)
    const csv = exportCsv(data)
    expect(csv).toContain('2024-01-02,2024-01-02,day,EUR,USD,2,1,100,2024-01-02,ECB,ecb')
    expect(csv).toContain('day,EUR,CNY,,0,,2024-01-02,ECB')
    expect(JSON.parse(JSON.stringify(data)).groups[0].values[1]).toBeNull()
  })
})
