import { expect, test, type Page } from '@playwright/test';
import { metrics } from '../src/dashboard';

const summary = {
  ...Object.fromEntries(metrics.map(([key]) => [key, key.endsWith('hours') || key.endsWith('death') ? null : 0])),
  total_er: 100, resuscitation: 20, emergency: 40, critical_total: 60,
  admit: 20, refer: 10, discharge: 28, resus_admit: 8, emergency_admit: 12,
  resus_avg_los_hours: 1, emergency_avg_los_hours: 1.5, total_avg_los_hours: 1.25,
};
async function mockBms(page: Page, options: { summaryError?: boolean; waitingError?: boolean; failSecondSearch?: boolean } = {}) {
  await page.route('https://hosxp.net/phapi/PasteJSON*', route => route.fulfill({ json: {
    MessageCode: 200, result: { user_info: { location: 'โรงพยาบาลทดสอบ', bms_url: 'https://fixture.tunnel.hosxp.net', bms_session_code: 'fixture-token', bms_database_type: 'PostgreSQL' }, expired_second: 36000 },
  } }));
  let mainQueries = 0;
  await page.route('https://fixture.tunnel.hosxp.net/api/sql', async route => {
    const query = route.request().postDataJSON().sql as string;
    let data: unknown[];
    if (query.startsWith('SELECT COUNT(*) AS total_er')) {
      mainQueries++;
      if (options.summaryError || options.failSecondSearch && mainQueries > 1) {
        await route.fulfill({ json: { MessageCode: 409, Message: 'operator does not exist: character = integer' } }); return;
      }
      data = [summary];
    } else if (query.includes(' AS month,')) data = [{ month: '2026-12', total_er: 100, resuscitation: 20, emergency: 40 }];
    else if (query.includes(' AS lab_avg_minutes,')) {
      if (options.waitingError) { await route.fulfill({ json: { MessageCode: 409, Message: 'column examined_time does not exist' } }); return; }
      data = [{ lab_avg_minutes: 25, xray_avg_minutes: 15 }];
    } else data = [{ death: 2, resus_death: 1, emergency_death: 1 }];
    await route.fulfill({ json: { MessageCode: 200, data } });
  });
  await page.goto('/?bms-session-id=fixture-session');
  await expect(page.getByText('เชื่อมต่อ BMS แล้ว', { exact: true })).toBeVisible();
}

test('main SQL failure leaves monthly and waiting sections visible with the upstream reason', async ({ page }) => {
  await mockBms(page, { summaryError: true });
  await expect(page.getByText('BMS (409): operator does not exist: character = integer')).toBeVisible();
  await expect(page.locator('.monthly-line-chart polyline')).toHaveCount(2);
  await expect(page.locator('.service-row').nth(1).locator('.value-box')).toHaveText('25');
  await expect(page.locator('.service-row').nth(2).locator('.value-box')).toHaveText('15');
  await expect(page.locator('.er-total-summary strong')).toHaveText('—');
});

test('waiting failure leaves core results visible and is identified next to the service times', async ({ page }) => {
  await mockBms(page, { waitingError: true });
  await expect(page.locator('.er-total-summary strong')).toHaveText('100');
  await expect(page.getByRole('button', { name: 'พิมพ์ / บันทึก PDF' })).toBeEnabled();
  await expect(page.locator('.service-panel .section-error')).toContainText('examined_time');
  await expect(page.locator('.monthly-line-chart polyline')).toHaveCount(2);
});

test('new date search clears stale totals after a failed main query', async ({ page }) => {
  await mockBms(page, { failSecondSearch: true });
  await expect(page.locator('.er-total-summary strong')).toHaveText('100');
  const start = page.getByRole('textbox', { name: 'ช่วง (วัน/เดือน/ปี พ.ศ.)' });
  const end = page.getByRole('textbox', { name: 'ถึง (วัน/เดือน/ปี พ.ศ.)' });
  await start.fill('01/12/2569'); await start.press('Enter');
  await end.fill('17/12/2569'); await end.press('Enter');
  await expect(page.locator('.er-total-summary strong')).toHaveText('—');
  await expect(page.locator('.service-row').nth(1).locator('.value-box')).toHaveText('25');
});

test('print action produces an A4 landscape report with filters, without session controls', async ({ page }, testInfo) => {
  await mockBms(page);
  const printButton = page.getByRole('button', { name: 'พิมพ์ / บันทึก PDF' });
  await expect(printButton).toBeEnabled();
  await page.evaluate(() => { window.print = () => { document.body.dataset.printInvoked = 'yes'; }; });
  await printButton.click();
  await expect(page.locator('body')).toHaveAttribute('data-print-invoked', 'yes');
  await page.screenshot({ path: testInfo.outputPath('dashboard.png'), fullPage: true });
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.session-controls')).toBeHidden();
  await expect(page.locator('.filters')).toBeHidden();
  await expect(page.locator('.report-toolbar p')).toBeVisible();
  const pdf = await page.pdf({ path: testInfo.outputPath('dashboard.pdf'), preferCSSPageSize: true, printBackground: true });
  expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  const pages = pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? [];
  await page.setViewportSize({ width: 1047, height: 744 });
  await page.screenshot({ path: testInfo.outputPath('print-layout.png'), fullPage: true });
  expect(pages.length).toBe(1);
});
