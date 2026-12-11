import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSql, connectSession, loadDashboard, metrics, parseValues, SessionError, validateDates, type Connection } from '../src/dashboard';
afterEach(() => vi.unstubAllGlobals());
const row = Object.fromEntries(metrics.map(([key]) => [key, key.endsWith('hours') ? null : '0']));
const connection: Connection = { url: 'https://fixture.tunnel.hosxp.net/api/sql', token: 'fixture', hospital: 'ทดสอบ', dialect: 'mysql', expires: Date.now() + 60000 };
describe('ER aggregate correctness', () => {
  it('keeps NULL averages distinct from zero visits', () => { expect(parseValues(row).total_er).toBe(0); expect(parseValues(row).total_avg_los_hours).toBeNull(); });
  it.each([undefined, '', false, 'invalid', -1, 1.5])('rejects malformed count %s', value => { expect(() => parseValues({ ...row, total_er: value })).toThrow(); });
  it('rejects missing averages', () => { expect(() => parseValues({ ...row, total_avg_los_hours: undefined })).toThrow(); });
  it('preserves negative recorded durations', () => { expect(parseValues({ ...row, total_avg_los_hours: '-0.25' }).total_avg_los_hours).toBe(-0.25); });
  it('validates leap days and date ordering', () => { expect(() => validateDates('2028-02-29', '2028-02-29')).not.toThrow(); expect(() => validateDates('2026-02-29', '2026-03-01')).toThrow(); expect(() => validateDates('2026-12-02', '2026-12-01')).toThrow(); });
  it.each(['mysql', 'postgresql'] as const)('retains metric aliases and time boundaries for %s', dialect => { const query = buildSql(dialect); for (const [key] of metrics) expect(query).toContain(` AS ${key}`); expect(query).toContain('screen BETWEEN 0 AND 240'); expect(query).toContain('los BETWEEN 0 AND 7200'); expect(query).toContain('los>7200 AND los<=14400'); expect(query).toContain('los>14400 OR los IS NULL'); expect(query).toContain('BETWEEN :start_date AND :end_date'); expect(query).toContain(dialect === 'postgresql' ? 'EXTRACT(EPOCH' : 'TIME_TO_SEC'); });
  it('binds dates and reads the returned aggregate', async () => { const fetch = vi.fn().mockResolvedValue(Response.json({ MessageCode: 200, data: [row] })); vi.stubGlobal('fetch', fetch); expect((await loadDashboard(connection, '2026-12-01', '2026-12-11')).total_er).toBe(0); const body = JSON.parse(fetch.mock.calls[0]![1].body); expect(body.params.start_date.value).toBe('2026-12-01'); expect(body.sql).not.toContain('2026-12-01'); });
  it('does not request data for an expired session', async () => { const fetch = vi.fn(); vi.stubGlobal('fetch', fetch); await expect(loadDashboard({ ...connection, expires: 0 }, '2026-12-01', '2026-12-11')).rejects.toBeInstanceOf(SessionError); expect(fetch).not.toHaveBeenCalled(); });
  it('rejects untrusted endpoint before sending the bearer token', async () => { const fetch = vi.fn().mockResolvedValue(Response.json({ MessageCode: 200, result: { user_info: { bms_url: 'https://evil.example', bms_session_code: 'fixture' } } })); vi.stubGlobal('fetch', fetch); await expect(connectSession('fixture-session')).rejects.toThrow('โดเมน'); expect(fetch).toHaveBeenCalledTimes(1); });
  it('does not turn SQL errors into zero data', async () => { vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ MessageCode: 500 }))); await expect(loadDashboard(connection, '2026-12-01', '2026-12-11')).rejects.toThrow('500'); });
});
