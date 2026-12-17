import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadSections, emptySections } from '../src/dashboardLoading';
import { loadDashboard, metrics, type Connection } from '../src/dashboard';

afterEach(() => vi.unstubAllGlobals());
const connection: Connection = { url: 'https://fixture.tunnel.hosxp.net/api/sql', token: 'do-not-leak-bearer', hospital: 'ทดสอบ', dialect: 'postgresql', expires: Date.now() + 60000 };
const range = { start: '2026-12-01', end: '2026-12-18', filters: {} };
const summary = Object.fromEntries(metrics.map(([key]) => [key, key.endsWith('hours') || key.endsWith('death') ? null : 0]));
function otherResult(query: string) {
  if (query.includes(' AS month,')) return [{ month: '2026-12', total_er: 100, resuscitation: 10, emergency: 30 }];
  if (query.includes(' AS lab_avg_minutes,')) return [{ lab_avg_minutes: 25, xray_avg_minutes: 15 }];
  return [{ death: 1, resus_death: 0, emergency_death: 1 }];
}

describe('independent dashboard sections', () => {
  it('publishes monthly and waiting data while the main query is still pending, then isolates its failure', async () => {
    let finishMain!: (value: Response) => void;
    const main = new Promise<Response>(resolve => { finishMain = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      const query = JSON.parse(init.body).sql as string;
      return query.startsWith('SELECT COUNT(*) AS total_er') ? main : Response.json({ MessageCode: 200, data: otherResult(query) });
    }));
    const states = emptySections(true);
    let waitingReady!: () => void;
    const waiting = new Promise<void>(resolve => { waitingReady = resolve; });
    const loading = loadSections(connection, range, (key, state) => {
      Object.assign(states, { [key]: state });
      if (key === 'waiting') waitingReady();
    });
    await waiting;
    expect(states.summary.loading).toBe(true);
    expect(states.waiting.data?.lab_avg_minutes).toBe(25);
    finishMain(Response.json({ MessageCode: 409, Message: 'operator does not exist: character = integer' }));
    await loading;
    expect(states.summary.data).toBeNull();
    expect(states.summary.error?.message).toContain('character = integer');
    expect(states.monthly.data?.[0]?.emergency).toBe(30);
    expect(states.deaths.data?.death).toBe(1);
  });
  it('keeps core counts when the death query alone fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      const query = JSON.parse(init.body).sql as string;
      if (query.includes('FROM death WHERE')) return Response.json({ MessageCode: 409, Message: 'column death_date does not exist' });
      return Response.json({ MessageCode: 200, data: query.startsWith('SELECT COUNT(*) AS total_er') ? [summary] : otherResult(query) });
    }));
    const states = emptySections(true);
    await loadSections(connection, range, (key, state) => { Object.assign(states, { [key]: state }); });
    expect(states.summary.data?.total_er).toBe(0);
    expect(states.summary.data?.death).toBeNull();
    expect(states.deaths.error?.message).toContain('death_date');
    expect(states.waiting.data?.xray_avg_minutes).toBe(15);
  });
  it('retains the upstream SQL reason and redacts authentication material', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ MessageCode: 409, Message: `operator does not exist: character = integer; token ${connection.token}` })));
    const error = await loadDashboard(connection, range.start, range.end).catch(reason => reason as Error);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('character = integer');
    expect((error as Error).message).not.toContain(connection.token);
  });
});
