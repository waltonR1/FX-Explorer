import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
const currencies = JSON.parse(
  readFileSync(new URL('../../src/currencies.json', import.meta.url), 'utf8'),
)
// Deliberately synthetic test rates; never bundled into the application.
async function mockProvider(page: Page) {
  await page.route('https://api.frankfurter.dev/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.includes('currencies')) {
      await route.fulfill({ json: currencies })
      return
    }
    const quotes = url.searchParams.get('quotes')!.split(',')
    const end = url.searchParams.get('to') ?? new Date().toISOString().slice(0, 10)
    const from = url.searchParams.get('from')
    const dates: string[] = []
    if (from) {
      const d = new Date(from + 'T00:00:00Z')
      const days = Math.min(20000, Math.round((Date.parse(end) - d.getTime()) / 86400000))
      for (let i = 0; i <= days; i++) {
        const date = d.toISOString().slice(0, 10)
        if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) dates.push(date)
        d.setUTCDate(d.getUTCDate() + 1)
      }
    } else dates.push(end)
    const rates: Record<string, number> = { USD: 1.1, CNY: 7.5, GBP: 0.85, JPY: 160, CHF: 0.95 }
    const result = dates.flatMap((date, i) =>
      quotes.map((quote) => ({
        date,
        base: 'EUR',
        quote,
        rate: (rates[quote] ?? 2) * (1 + Math.sin(i / 20) * 0.02),
      })),
    )
    await route.fulfill({ json: result })
  })
}
async function waitReady(page: Page) {
  await page.goto('/')
  await expect(page.getByRole('button', { name: '更新数据', exact: true })).toBeEnabled({
    timeout: 30000,
  })
  await expect(page.locator('.rate-chart canvas')).toBeVisible()
}

test('saved views, historical conversion and curve visibility', async ({ page }) => {
  await mockProvider(page)
  await waitReady(page)
  const legend = page.getByRole('button', { name: 'EUR/USD', exact: true })
  const indexDate = await page.locator('.base-date').textContent()
  await legend.click()
  await expect(legend).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.base-date')).toHaveText(indexDate!)
  await legend.click()
  await page.getByRole('button', { name: '1Y', exact: true }).click()
  await expect(page.getByRole('button', { name: '1Y', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.getByLabel('视图名称').fill('ECB 研究')
  await expect(page.getByRole('button', { name: '更新数据', exact: true })).toBeEnabled()
  const requests: string[] = []
  const trackRequest = (request: { url(): string }) => {
    if (request.url().startsWith('https://api.frankfurter.dev/')) requests.push(request.url())
  }
  page.on('request', trackRequest)
  await page.getByRole('button', { name: '保存视图', exact: true }).click()
  await expect(page.locator('.toast').filter({ hasText: '分析视图已保存' })).toBeVisible()
  await expect(page.getByRole('button', { name: '5Y', exact: true })).toBeEnabled()
  expect(requests).toEqual([])
  page.off('request', trackRequest)
  await page.getByRole('button', { name: '5Y', exact: true }).click()
  const savedViewPicker = page.getByRole('combobox', { name: '已保存视图', exact: true })
  await expect(savedViewPicker).toHaveText('自定义视图')
  await chooseOption(page, '已保存视图', 'ECB 研究')
  await expect(page.getByRole('button', { name: '1Y', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await chooseOption(page, '已保存视图', '自定义视图')
  await expect(savedViewPicker).toHaveText('自定义视图')
  await expect(page.getByRole('button', { name: '1Y', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await chooseOption(page, '已保存视图', 'ECB 研究')
  await page.locator('#conversion-date').fill('2024-01-07')
  await page.getByRole('button', { name: '查询', exact: true }).click()
  await expect(page.locator('.historical-conversion')).toContainText('2024-01-05')
  await expect(page.locator('.converter-result')).not.toContainText('—')
})
async function chooseOption(page: Page, label: string, option: string) {
  await page.getByRole('combobox', { name: label, exact: true }).click()
  await page.getByRole('option', { name: new RegExp(`^${option}(?: ·|$)`) }).click()
}
test('research, export, preferences, backup and invalid import', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await mockProvider(page)
  await waitReady(page)
  await expect(page.locator('.quote-card')).toHaveCount(4)
  await expect(page.locator('.quote-value').first()).toContainText('1.1')
  const initialCount = Number(
    await page.locator('.statistics-panel tbody tr').first().locator('td').last().innerText(),
  )
  const initialBase = await page.locator('.base-date').innerText()
  await page.locator('.rate-chart').hover({ position: { x: 300, y: 180 } })
  await page.mouse.wheel(0, -500)
  await expect
    .poll(async () =>
      Number(
        await page.locator('.statistics-panel tbody tr').first().locator('td').last().innerText(),
      ),
    )
    .toBeLessThan(initialCount)
  await expect(page.locator('.base-date')).toHaveText(initialBase)
  await page.getByRole('button', { name: '↺ 重置缩放', exact: true }).click()
  await expect(page.locator('.statistics-panel tbody tr').first().locator('td').last()).toHaveText(
    String(initialCount),
  )
  await page.getByRole('button', { name: '周', exact: true }).click()
  await expect(page.locator('.chart-footer')).toContainText('图表点')
  await page.getByRole('button', { name: '实际汇率', exact: true }).click()
  await expect(page.locator('.rate-chart')).toHaveCSS('height', '690px')
  await page.getByRole('button', { name: '归一化 · 100', exact: true }).click()
  const jsonDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: '↓ JSON', exact: true }).click()
  const json = await jsonDownload
  expect(json.suggestedFilename()).toMatch(/FX-EUR-.*\.json/)
  const jsonPath = await json.path()
  const fs = await import('node:fs/promises')
  const exported = JSON.parse(await fs.readFile(jsonPath!, 'utf8'))
  expect(exported.source).toBe('ECB')
  expect(exported.quotes).toHaveLength(4)
  expect(exported.observations.length).toBeGreaterThan(0)
  const csvDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: '↓ CSV', exact: true }).click()
  const csv = await csvDownload
  expect(await fs.readFile((await csv.path())!, 'utf8')).toContain('source_url')
  const pngDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: '↓ PNG', exact: true }).click()
  const png = await pngDownload
  expect((await fs.readFile((await png.path())!)).subarray(1, 4).toString()).toBe('PNG')
  await page.getByLabel('起始日期', { exact: true }).fill('2025-01-02')
  await page.getByLabel('结束日期', { exact: true }).fill('2024-01-02')
  await page.getByRole('button', { name: '应用', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('请选择有效日期')
  await page.getByRole('button', { name: '5Y', exact: true }).click()
  await page.getByRole('button', { name: '本地数据', exact: true }).click()
  const backupDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: '↓ 导出完整备份', exact: true }).click()
  const backup = await backupDownload
  await page.getByLabel('导入备份', { exact: true }).setInputFiles({
    name: 'invalid.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"app":"no"}'),
  })
  await expect(page.getByRole('alert')).toContainText('原有数据未更改')
  await page.getByLabel('导入备份', { exact: true }).setInputFiles((await backup.path())!)
  await expect(page.locator('.toast').filter({ hasText: '备份已恢复' })).toBeVisible()
  await page.getByRole('button', { name: '偏好设置', exact: true }).click()
  await chooseOption(page, '外观', '深色')
  await chooseOption(page, '界面语言', 'English')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('heading', { name: 'Preferences', exact: true })).toBeVisible()
  await page.waitForTimeout(350)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  expect(errors).toEqual([])
})
test('currency changes, same-date conversion and complete-history caching', async ({ page }) => {
  await mockProvider(page)
  await waitReady(page)
  await chooseOption(page, '基础货币', 'USD')
  await expect(page.locator('.quote-card').first()).toContainText('USD / EUR')
  await expect(page.getByRole('button', { name: '更新数据', exact: true })).toBeEnabled()
  await chooseOption(page, '货币换算 基础货币', 'USD')
  await expect(page.getByRole('button', { name: '更新数据', exact: true })).toBeEnabled()
  await chooseOption(page, '货币换算 币种', 'CNY')
  await page.getByLabel('金额', { exact: true }).fill('100')
  await expect(page.locator('.converter-result')).toContainText('681.82')
  await page.getByRole('button', { name: '本地数据', exact: true }).click()
  await page.getByRole('button', { name: '下载所选币种完整历史', exact: true }).click()
  await expect(page.locator('.toast').filter({ hasText: '完整历史已下载' })).toBeVisible({
    timeout: 30000,
  })
  await expect(page.locator('.table-wrap table').first()).toContainText('1999-01-04')
})
test('production PWA reloads offline with cached rates at mobile width', async ({
  page,
  context,
}) => {
  await mockProvider(page)
  await waitReady(page)
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await page.reload()
  await expect(page.locator('.rate-chart canvas')).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('.connection')).toContainText('离线模式')
  await expect(page.locator('.quote-card').first()).toContainText('1.1')
  await expect(page.locator('.rate-chart canvas')).toBeVisible()
  await page.getByRole('button', { name: '月', exact: true }).click()
  await expect(page.locator('.rate-chart canvas')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
test('failed refresh retains cached observations and makes incomplete history explicit', async ({
  page,
}) => {
  await mockProvider(page)
  await waitReady(page)
  await page.route('https://api.frankfurter.dev/v2/providers/ecb/rates?**', (route) =>
    route.abort(),
  )
  await page.route('https://data-api.ecb.europa.eu/**', (route) => route.abort())
  await page.getByRole('button', { name: '更新数据', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('已保留本地数据')
  await expect(page.locator('.quote-card').first()).toContainText('1.1')
  await expect(page.locator('.rate-chart canvas')).toBeVisible()
  await page.getByLabel('起始日期', { exact: true }).fill('1999-01-04')
  await page.getByRole('button', { name: '应用', exact: true }).click()
  await expect(page.locator('.inline-warning').first()).toContainText('尚未完整缓存')
  await expect(page.getByRole('alert')).toContainText('已保留本地数据')
})

test('toasts do not move the page, pause on hover, expire and can be shown again', async ({
  page,
}) => {
  await page.clock.install()
  await mockProvider(page)
  await waitReady(page)
  const heading = page.locator('.page-heading')
  const headingTop = () => heading.evaluate((el) => el.getBoundingClientRect().top + scrollY)
  const before = await headingTop()
  await page.getByRole('button', { name: '↓ JSON', exact: true }).click()
  const toast = page.locator('.toast').filter({ hasText: '导出文件已生成' })
  await expect(toast).toBeVisible()
  expect(await headingTop()).toBe(before)
  await expect(page.locator('main .banner')).toHaveCount(0)
  await page.clock.fastForward(3000)
  await toast.hover()
  await page.clock.fastForward(6000)
  await expect(toast).toBeVisible()
  await page.mouse.move(0, 0)
  await page.clock.fastForward(1800)
  await expect(toast).toHaveCount(0)
  await page.getByRole('button', { name: '↓ JSON', exact: true }).click()
  await expect(toast).toBeVisible()
  await toast.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(toast).toHaveCount(0)
  expect(await headingTop()).toBe(before)
})

test('searchable selectors filter codes and names and support keyboard selection', async ({
  page,
}) => {
  await mockProvider(page)
  await waitReady(page)
  const base = page.getByRole('combobox', { name: '基础货币', exact: true })
  await base.click()
  const search = page.getByRole('searchbox', { name: '搜索币种代码或名称' })
  await expect(search).toBeFocused()
  await expect(page.locator('.select-group').first()).toHaveText('自选币种')
  await search.fill('ZZZZ')
  await expect(page.locator('.select-empty')).toHaveText('没有匹配的选项')
  await search.fill('Swiss')
  await expect(page.getByRole('option')).toHaveCount(1)
  await search.press('Enter')
  await expect(base).toContainText('CHF')
  await expect(base).toBeEnabled()
  await base.click()
  await search.fill('人民币')
  await expect(page.getByRole('option')).toHaveAccessibleName('CNY · 人民币')
  await search.press('Escape')
  await expect(base).toBeFocused()
  await expect(page.locator('.select-popup')).toHaveCount(0)
  await base.press('ArrowDown')
  await search.fill('JPY')
  await search.press('ArrowDown')
  await search.press('Enter')
  await expect(base).toContainText('JPY')
  await expect(base).toBeEnabled()
  await base.click()
  await page.getByRole('heading', { name: '看清汇率，保留依据。' }).click()
  await expect(page.locator('.select-popup')).toHaveCount(0)
  await page.getByRole('combobox', { name: '添加币种', exact: true }).click()
  await search.fill('Australian')
  await page.getByRole('option', { name: /^AUD ·/ }).click()
  await expect(page.locator('.currency-chip').filter({ hasText: 'AUD' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: '添加币种', exact: true })).toHaveText(
    '＋ 添加币种',
  )
})

test('dropdown popovers fit mobile viewports and work in dark preferences', async ({ page }) => {
  await mockProvider(page)
  await waitReady(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('combobox', { name: '货币换算 币种', exact: true }).click()
  const popup = page.locator('.select-popup')
  const bounds = await popup.boundingBox()
  expect(bounds!.x).toBeGreaterThanOrEqual(15)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(375)
  expect(bounds!.y).toBeGreaterThanOrEqual(0)
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(844)
  await page.getByRole('searchbox').press('Escape')
  await page.getByRole('button', { name: '偏好设置', exact: true }).click()
  await chooseOption(page, '外观', '深色')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('combobox', { name: '界面语言', exact: true }).click()
  await expect(page.getByRole('option')).toHaveCount(2)
  await page.getByRole('option', { name: 'English', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Preferences', exact: true })).toBeVisible()
  await expect(page.locator('select')).toHaveCount(0)
  await page.getByRole('button', { name: 'Market & research', exact: true }).click()
  await page.getByRole('combobox', { name: 'Base currency', exact: true }).click()
  await page.getByRole('searchbox').fill('人民币')
  await expect(page.getByRole('option', { name: /^CNY ·/ })).toBeVisible()
  await page.getByRole('searchbox').press('Escape')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
