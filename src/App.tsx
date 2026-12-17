import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ClipboardCheck, Clock3, ContactRound, RefreshCw, UsersRound, ChartPie, LogOut, Printer } from 'lucide-react';
import { connectSession, validateDates, SessionError, type Connection, type MetricKey, type Values, type Shift, type WaitingTimes } from './dashboard';
import { emptySections, loadSections, type SearchRange } from './dashboardLoading';
import { formatThaiDate } from './thaiDate';
import title from './assets/header title.png';
import resuscitation from './assets/resuscitation.png';
import emergency from './assets/emergency.png';
import ThaiDatePicker from './ThaiDatePicker';
import MonthlyChart from './MonthlyChart';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const initialStart = `${today.slice(0, 7)}-01`;
function ValueBox({ children, large = false }: { children?: React.ReactNode; large?: boolean }) { return <span className={`value-box ${large ? 'large' : ''}`}>{children ?? '—'}</span>; }
function SectionNotice({ state, label }: { state: { loading: boolean; error: Error | null }; label: string }) {
  if (state.loading) return <p className="section-notice" role="status">{label}: กำลังโหลด…</p>;
  if (state.error) return <div className="section-notice section-error" role="alert"><strong>{label}: โหลดไม่สำเร็จ</strong><p>{state.error.message}</p><small>ส่วนอื่นที่โหลดสำเร็จยังแสดงได้ กรุณากดค้นหาเพื่อลองใหม่</small></div>;
  return null;
}
export default function App() {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [sessionId, setSessionId] = useState('');
  const [start, setStart] = useState(initialStart);
  const [end, setEnd] = useState(today);
  const [shift, setShift] = useState<Shift>('');
  const [erOnly, setErOnly] = useState(false);
  const [sections, setSections] = useState(() => emptySections());
  const [range, setRange] = useState<SearchRange | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const started = useRef(false);
  const filterForm = useRef<HTMLFormElement>(null);
  const data: Partial<Values> = { ...sections.summary.data, ...sections.deaths.data };
  const hasSummary = sections.summary.data !== null;
  const hospitalName = connection?.hospital ?? 'รอเชื่อมต่อโรงพยาบาล';
  const number = (key: MetricKey) => data?.[key] == null ? '—' : new Intl.NumberFormat('th-TH', { maximumFractionDigits: key.endsWith('hours') ? 2 : 0 }).format(data[key]!);
  const percent = (part: MetricKey, total: MetricKey) => data && data[part] != null && data[total] != null && data[total]! > 0 ? Math.round(data[part]! / data[total]! * 100) : null;

  function failed(reason: unknown) {
    if (reason instanceof SessionError) { generation.current++; setConnection(null); setSections(emptySections()); setRange(null); setBusy(false); }
    setError(reason instanceof Error ? reason.message : 'ไม่สามารถโหลดข้อมูลได้');
  }
  async function fetchSections(next: Connection, request: SearchRange, current: number) {
    validateDates(request.start, request.end);
    setRange(request);
    // Clear old results so a new date/filter selection cannot mix reporting periods.
    setSections(emptySections(true));
    await loadSections(next, request, (key, state) => {
      if (current !== generation.current) return;
      if (state.error instanceof SessionError) { failed(state.error); return; }
      setSections(previous => ({ ...previous, [key]: state }));
    });
  }
  async function connect(id: string) {
    const current = ++generation.current;
    setBusy(true); setError(''); setSections(emptySections()); setRange(null); setConnection(null); setSessionId('');
    try {
      const next = await connectSession(id.trim());
      if (current !== generation.current) return;
      setConnection(next);
      await fetchSections(next, { start, end, filters: { shift, erOnly } }, current);
    } catch (reason) { if (current === generation.current) failed(reason); }
    finally { if (current === generation.current) setBusy(false); }
  }
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const url = new URL(window.location.href);
    const id = url.searchParams.get('bms-session-id');
    if (id) { url.searchParams.delete('bms-session-id'); window.history.replaceState({}, '', url); void connect(id); }
    // Connect once using the initial date range; credentials stay in memory.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function refresh(event: FormEvent) {
    event.preventDefault();
    void search(start, end);
  }
  async function search(rangeStart: string, rangeEnd: string) {
    if (!connection || busy || !filterForm.current?.reportValidity()) return;
    const current = ++generation.current;
    setBusy(true); setError('');
    try { await fetchSections(connection, { start: rangeStart, end: rangeEnd, filters: { shift, erOnly } }, current); }
    catch (reason) { if (current === generation.current) failed(reason); }
    finally { if (current === generation.current) setBusy(false); }
  }
  function disconnect() { generation.current++; setConnection(null); setSections(emptySections()); setRange(null); setSessionId(''); setBusy(false); setError(''); }
  const minutes = (key: MetricKey) => data?.[key] == null ? '—' : new Intl.NumberFormat('th-TH', { maximumFractionDigits: 1 }).format(data[key]! * 60);
  const waitingNumber = (key: keyof WaitingTimes) => sections.waiting.data?.[key] == null ? '—' : sections.waiting.data[key]!.toLocaleString('th-TH', { maximumFractionDigits: 1 });
  const group = (kind: 'resus' | 'emergency') => {
    const isResus = kind === 'resus';
    const total: MetricKey = isResus ? 'resuscitation' : 'emergency';
    const rows: [string, MetricKey | null][] = [
      [`Screen <= ${isResus ? '4' : '15'} min`, isResus ? 'resus_screen' : 'emergency_screen'],
      ['total time <= 2 Hr.', isResus ? 'resus_los_within_2h' : 'emergency_los_within_2h'],
      ['total time <= 4 Hr.', isResus ? 'resus_los_2to4h' : 'emergency_los_2to4h'],
      ['total time > 4 Hr.', isResus ? 'resus_los_over_4h' : 'emergency_los_over_4h'],
    ];
    return <section className={`care-group ${kind}`} aria-label={isResus ? 'Resuscitation' : 'Emergency'}>
      <img className="group-ribbon" src={isResus ? resuscitation : emergency} alt={isResus ? 'Resuscitation' : 'Emergency'}/>
      <div className="group-content"><div className="indicator-panel">
        <h2><ContactRound/>ตัวชี้วัดการดูแล</h2>
        <div className="indicator-body"><div className="group-totals"><label>จำนวน<ValueBox large>{number(total)}</ValueBox></label><label>สัดส่วน<ValueBox large>{percent(total, 'total_er') == null ? '—' : `${percent(total, 'total_er')}%`}</ValueBox></label></div>
        <div className="measure-table"><div className="table-labels"><span>จำนวน</span><span>สัดส่วน</span><span/></div>{rows.map(([label, key], i) => <div className={`measure-row row-${i}`} key={label}><ValueBox>{key ? number(key) : '—'}</ValueBox><ValueBox>{key && percent(key, total) != null ? `${percent(key, total)}%` : '— %'}</ValueBox><span>{label}</span></div>)}</div></div>
      </div><div className="outcome-panel"><h2><ClipboardCheck/>ผลลัพธ์การรักษา</h2><div className="table-labels"><span>จำนวน</span><span>สัดส่วน</span><span/></div>{(['admit', 'refer', 'discharge', 'death'] as const).map((outcome, i) => { const key = `${kind}_${outcome}` as MetricKey; return <div className="measure-row" key={outcome}><ValueBox>{number(key)}</ValueBox><ValueBox>{percent(key, total) == null ? '— %' : `${percent(key, total)}%`}</ValueBox><span>{['Admit', 'Refer', 'D/C', 'Death'][i]}{outcome === 'death' && <small>เฉพาะ Death ที่ ER</small>}</span></div>; })}</div></div>
      <div className="average"><Clock3/><ValueBox>{minutes(isResus ? 'resus_avg_los_hours' : 'emergency_avg_los_hours')}</ValueBox><span>Average {isResus ? 'resuscitation' : 'emergency'} total time service (min.)</span></div>
    </section>;
  };
  const outcomes: [string, MetricKey, string][] = [['Admit', 'admit', '#1598ef'], ['Refer', 'refer', '#ff9a00'], ['D/C', 'discharge', '#52cc46'], ['Death', 'death', '#df3145']];
  const chartTotal = data?.critical_total ?? 0;
  let cumulative = 0;
  const segments = outcomes.map(([,key,color]) => { const from = cumulative; cumulative += chartTotal ? (data?.[key] ?? 0) / chartTotal * 100 : 0; return `${color} ${from}% ${cumulative}%`; });
  return <main className="dashboard">
    <header className="dashboard-header"><div className="hospital-brand"><div><strong>{hospitalName}</strong></div></div><img className="dashboard-title" src={title} alt="FFM Dashboard สรุปผลการดูแลผู้ป่วยวิกฤตฉุกเฉิน"/>
      <form ref={filterForm} className="filters" onSubmit={refresh}><div className="date-filters"><ThaiDatePicker label="ช่วง" value={start} onChange={setStart} disabled={busy}/><ThaiDatePicker label="ถึง" value={end} onChange={setEnd} onCommit={date => { void search(start, date); }} min={start} disabled={busy}/></div><div className="shift-filters"><label>เวร<select aria-label="เวร" value={shift} onChange={event => setShift(event.target.value as Shift)} disabled={busy}><option value="">ทุกเวร</option><option value="night">ดึก</option><option value="morning">เช้า</option><option value="afternoon">บ่าย</option></select></label><label className="er-filter"><input type="checkbox" checked={erOnly} onChange={event => setErOnly(event.target.checked)} disabled={busy}/>เฉพาะ ER</label><button className="refresh-button" aria-label="โหลดข้อมูล" title="โหลดข้อมูล" disabled={!connection || busy}><RefreshCw size={18} className={busy ? 'spin' : ''}/></button></div></form>
    </header>
    <div className="session-toolbar"><div className="session-controls">{connection ? <><span className="connected-dot"/><span>เชื่อมต่อ BMS แล้ว</span><button onClick={disconnect}><LogOut size={14}/>ออกจากระบบ</button></> : <form onSubmit={e => { e.preventDefault(); void connect(sessionId); }}><label htmlFor="session">BMS Session</label><input id="session" type="password" value={sessionId} onChange={e => setSessionId(e.target.value)} placeholder="กรอกรหัส Session" required autoComplete="off" maxLength={128} disabled={busy}/><button disabled={busy}>{busy ? 'กำลังเชื่อมต่อ…' : 'เชื่อมต่อ'}</button></form>}</div><span className="er-total-summary" aria-live="polite" aria-busy={sections.summary.loading}>จำนวนผู้ป่วย ER ทุกประเภท = <strong>{number('total_er')}</strong> ราย</span></div>
    <div className="report-toolbar"><p>{range ? `ข้อมูล ${formatThaiDate(range.start)} – ${formatThaiDate(range.end)} · เวร${({ night: 'ดึก', morning: 'เช้า', afternoon: 'บ่าย', '': 'ทั้งหมด' })[range.filters.shift ?? '']} · ${range.filters.erOnly ? 'เฉพาะ ER' : 'ทุกแผนก'}` : 'เลือกช่วงวันที่และเชื่อมต่อเพื่อแสดงข้อมูล'}{busy && ' · กำลังโหลดบางส่วน…'}</p><button type="button" onClick={() => window.print()} disabled={busy || !Object.values(sections).some(section => section.data !== null)}><Printer size={17}/>พิมพ์ / บันทึก PDF</button></div>
    {error && <div className="error-banner" role="alert">{error}</div>}
    <SectionNotice state={sections.summary} label="ตัวชี้วัดและผลลัพธ์"/>
    <SectionNotice state={sections.deaths} label="Death"/>
    <div className="care-grid" aria-busy={sections.summary.loading}>{group('resus')}{group('emergency')}</div>
    <div className="bottom-grid"><section className="summary-panel visits-panel"><h2><UsersRound/>จำนวนผู้ป่วย Resus / Emer</h2><SectionNotice state={sections.monthly} label="กราฟรายเดือน"/><MonthlyChart points={sections.monthly.data ?? undefined} start={range?.start ?? start} end={range?.end ?? end}/></section>
    <section className="summary-panel disposition-panel"><h2><ChartPie className="pie-icon"/>ผลลัพธ์การรักษา Resus+Emer</h2><div className="disposition-content"><div className={`donut ${chartTotal ? '' : 'empty'}`} style={{ background: chartTotal ? `conic-gradient(${segments.join(',')}, #dce5ed ${cumulative}% 100%)` : undefined }}><div><span>รวมทั้งหมด</span><strong>{hasSummary ? new Intl.NumberFormat('th-TH').format(chartTotal) : '—'}</strong><span>ราย</span></div></div><div className="chart-legend">{outcomes.map(([label,key,color]) => <div key={key}><i style={{ background: color }}/><strong>{label}</strong><span>{number(key)} ราย</span><span>({percent(key, 'critical_total') ?? '—'}%)</span></div>)}</div></div></section>
    <section className="summary-panel service-panel"><h2><Clock3/>service time resus+emer</h2><SectionNotice state={sections.waiting} label="เวลารอ LAB/X-ray"/>{[['Average time (min.)', minutes('total_avg_los_hours')], ['Waiting LAB (min.)', waitingNumber('lab_avg_minutes')], ['Waiting X-ray (min.)', waitingNumber('xray_avg_minutes')]].map(([label,value], i) => <div className="service-row" key={label}><ValueBox large>{value}</ValueBox><div>{label}{i > 0 && <span>{i === 1 ? 'Order → Report' : 'Order → Examined'}</span>}</div></div>)}</section></div>
    <p className="footnote">ช่อง ≤4 ชม. นับช่วง 121–240 นาที · ช่อง &gt;4 ชม. รวมรายการที่คำนวณเวลาไม่ได้ · LAB เฉลี่ยต่อ visit ที่มี LAB (Order → Report ไม่เกิน 3 ชม.) · X-ray เฉลี่ยต่อ visit ที่มี X-ray (Order → Examined) · เฉพาะ Resus+Emer ที่มีเวลาครบและไม่ติดลบ</p>
    <p className="footnote">Death: dch=4, death_place='1', HN และวันเสียชีวิตตรงกับวัน visit · รายที่ข้ามวันหรือมีหลาย Death visit ในวันเดียวกันยังยืนยันไม่ได้และไม่นับ · สีเทาในกราฟคือผลลัพธ์ที่ยังไม่อยู่ใน 4 กลุ่มหรือ Death ที่ยังยืนยันไม่ได้</p>
  </main>;
}
