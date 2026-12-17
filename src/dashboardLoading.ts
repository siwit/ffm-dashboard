import { loadDashboard, loadMonthly, loadWaiting, loadDeaths, type Connection, type Filters, type Values, type MonthlyPoint, type WaitingTimes, type DeathStats } from './dashboard';

export type SectionData = { summary: Values; monthly: MonthlyPoint[]; waiting: WaitingTimes; deaths: DeathStats };
export type SectionState<T> = { data: T | null; loading: boolean; error: Error | null };
export type Sections = { [K in keyof SectionData]: SectionState<SectionData[K]> };
export type SearchRange = { start: string; end: string; filters: Filters };
export const emptySections = (loading = false): Sections => ({
  summary: { data: null, loading, error: null }, monthly: { data: null, loading, error: null },
  waiting: { data: null, loading, error: null }, deaths: { data: null, loading, error: null },
});

export async function loadSections(
  connection: Connection, range: SearchRange,
  update: <K extends keyof SectionData>(key: K, state: SectionState<SectionData[K]>) => void,
) {
  const { start, end, filters } = range;
  async function run<K extends keyof SectionData>(key: K, task: () => Promise<SectionData[K]>) {
    try { update(key, { data: await task(), loading: false, error: null }); }
    catch (reason) { update(key, { data: null, loading: false, error: reason instanceof Error ? reason : new Error('ไม่สามารถโหลดข้อมูลได้') }); }
  }
  // Each section publishes immediately. A SQL failure is contained to its section.
  await Promise.all([
    run('summary', () => loadDashboard(connection, start, end, filters)),
    run('monthly', () => loadMonthly(connection, start, end, filters)),
    run('waiting', () => loadWaiting(connection, start, end, filters)),
    run('deaths', () => loadDeaths(connection, start, end, filters)),
  ]);
}
