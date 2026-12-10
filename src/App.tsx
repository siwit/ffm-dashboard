import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Activity, ArrowDownLeft, ArrowUpRight, ArrowRight, Building2, CalendarDays, Check, ChevronRight, Clock3, HeartPulse, LayoutDashboard, Link2, LogOut, RefreshCw, ShieldCheck, Siren, Users, Zap } from 'lucide-react';
import { connectSession, loadDashboard, metrics, SessionError, type Connection, type MetricKey, type Values } from './dashboard';

const dateLabel = (value: string) => new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' }).format(new Date(`${value}T00:00:00+07:00`));
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const initialStart = `${today.slice(0, 7)}-01`;
type Snapshot = { values: Values; start: string; end: string; updated: Date };

export default function App() {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [sessionId, setSessionId] = useState('');
  const [start, setStart] = useState(initialStart);
  const [end, setEnd] = useState(today);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const started = useRef(false);
  const data = snapshot?.values;
  const number = (key: MetricKey) => data?.[key] == null ? '—' : new Intl.NumberFormat('th-TH', { maximumFractionDigits: key.endsWith('hours') ? 2 : 0 }).format(data[key]!);
  const percent = (part: MetricKey, total: MetricKey) => data && data[part] != null && data[total] != null && data[total]! > 0 ? Math.round(data[part]! / data[total]! * 100) : null;
  const within = percent('resus_treatment_within_4min', 'resuscitation');
  function failed(reason: unknown) {
    if (reason instanceof SessionError) { setConnection(null); setSnapshot(null); }
    setError(reason instanceof Error ? reason.message : 'ไม่สามารถโหลดข้อมูลได้');
  }
  async function connect(id: string) {
    const current = ++generation.current;
    setBusy(true); setError(''); setSnapshot(null); setConnection(null); setSessionId('');
    try {
      const next = await connectSession(id.trim());
      if (current !== generation.current) return;
      setConnection(next);
      const values = await loadDashboard(next, start, end);
      if (current === generation.current) setSnapshot({ values, start, end, updated: new Date() });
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
  async function refresh(event: FormEvent) {
    event.preventDefault(); if (!connection || busy) return;
    const current = ++generation.current;
    setBusy(true); setError('');
    try { const values = await loadDashboard(connection, start, end); if (current === generation.current) setSnapshot({ values, start, end, updated: new Date() }); }
    catch (reason) { if (current === generation.current) failed(reason); }
    finally { if (current === generation.current) setBusy(false); }
  }
  function disconnect() { generation.current++; setConnection(null); setSnapshot(null); setSessionId(''); setBusy(false); setError(''); }
  const card = (key: MetricKey, accent = '') => {
    const metric = metrics.find(([id]) => id === key)!;
    return <div className={`mini-card ${accent}`} key={key}><span>{metric[1]}</span><strong>{number(key)} <small>{metric[2]}</small></strong></div>;
  };
  return <div className="app-shell">
    <aside className="sidebar"><a className="brand" href="#overview"><div className="brand-mark"><HeartPulse size={25}/></div><span>ER<span className="brand-light">pulse</span><small>EMERGENCY INTELLIGENCE</small></span></a><div className="nav-label">WORKSPACE</div><a className="nav-item active" href="#overview"><LayoutDashboard size={19}/>ภาพรวมบริการ<ChevronRight size={16}/></a><a className="nav-item" href="#performance"><Zap size={19}/>ประสิทธิภาพการรักษา</a><a className="nav-item" href="#outcomes"><ArrowUpRight size={19}/>ผลลัพธ์การให้บริการ</a><div className="sidebar-bottom"><div className="secure-icon"><ShieldCheck size={21}/></div><strong>BMS Session</strong><p>เชื่อมต่ออย่างปลอดภัย<br/>แสดงเฉพาะข้อมูลสรุป</p><span className="version">ER DASHBOARD / V1.0</span></div></aside>
    <div className="workspace"><header className="topbar"><div className="breadcrumb">ห้องฉุกเฉิน <ChevronRight size={14}/><strong>ภาพรวมบริการ</strong></div><div className="top-meta"><span className={`status-dot ${connection ? 'online' : ''}`}/>{connection ? 'เชื่อมต่อ BMS แล้ว' : 'ยังไม่ได้เชื่อมต่อ'}<span className="avatar">ER</span></div></header>
    <main id="overview"><div className="page-heading"><div><div className="eyebrow"><span/>EMERGENCY ROOM ANALYTICS</div><h1>ทุกนาที มีความหมาย<span>.</span></h1><p>แดชบอร์ด ER 4 นาที · ติดตามคุณภาพการดูแลผู้รับบริการห้องฉุกเฉิน</p></div><div className="hospital"><Building2 size={21}/><div><small>หน่วยบริการ</small><strong>{connection?.hospital || 'รอเชื่อมต่อโรงพยาบาล'}</strong></div></div></div>
      <section className="connection-panel" aria-label="เชื่อมต่อ BMS"><div className="connection-copy"><div className="connection-icon"><Link2 size={21}/></div><div><strong>{connection ? 'พร้อมติดตามข้อมูลของคุณ' : 'เชื่อมต่อข้อมูลโรงพยาบาล'}</strong><p>{connection ? 'ใช้ข้อมูลจริงจาก BMS ตามช่วงวันที่ที่เลือก' : 'กรอกรหัส BMS Session เพื่อเริ่มดูสถิติการให้บริการ'}</p></div></div>{connection ? <button className="button ghost" onClick={disconnect}><LogOut size={16}/>ตัดการเชื่อมต่อ</button> : <form onSubmit={e => { e.preventDefault(); void connect(sessionId); }}><label className="sr-only" htmlFor="session">รหัส BMS Session</label><input id="session" type="password" placeholder="รหัส BMS Session" value={sessionId} onChange={e => setSessionId(e.target.value)} required maxLength={128} autoComplete="off" disabled={busy}/><button className="button primary" disabled={busy}>{busy ? 'กำลังเชื่อมต่อ…' : 'เชื่อมต่อ'}<ArrowRight size={16}/></button></form>}</section>
      <form className="filters" onSubmit={refresh}><div className="filter-title"><CalendarDays size={19}/><strong>ช่วงข้อมูล</strong></div><label>ตั้งแต่วันที่<input aria-label="ตั้งแต่วันที่" type="date" value={start} onChange={e => setStart(e.target.value)} required disabled={busy}/></label><span className="date-arrow">—</span><label>ถึงวันที่<input aria-label="ถึงวันที่" type="date" value={end} min={start} onChange={e => setEnd(e.target.value)} required disabled={busy}/></label><button className="button dark" disabled={!connection || busy}><RefreshCw size={16} className={busy ? 'spin' : ''}/>{busy ? 'กำลังโหลด…' : 'แสดงข้อมูล'}</button></form>
      {error && <div className="error-banner" role="alert">{error}{snapshot && <span> · ข้อมูลด้านล่างเป็นผลที่โหลดสำเร็จครั้งก่อน</span>}</div>}
      <div className="section-heading"><div><h2>ภาพรวมการให้บริการ</h2><p>{snapshot ? `${dateLabel(snapshot.start)} — ${dateLabel(snapshot.end)}` : 'เลือกช่วงวันที่และเชื่อมต่อเพื่อแสดงข้อมูลจริง'}</p></div><div className="updated"><Clock3 size={14}/>{snapshot ? `อัปเดต ${snapshot.updated.toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' })} น.` : 'ยังไม่มีข้อมูล'}</div></div>
      <div className={`overview-grid ${busy ? 'loading' : ''}`} aria-busy={busy}>
        <article className="stat-card total"><div className="stat-top"><span>ผู้รับบริการ ER ทั้งหมด</span><div className="stat-icon"><Users size={22}/></div></div><div className="stat-value">{number('total_er')}<small>รายการ</small></div><div className="stat-footer"><Activity size={14}/>จำนวนครั้งที่เข้ารับบริการ</div></article>
        <article className="stat-card"><div className="stat-top"><span>Resuscitation</span><div className="stat-icon red"><Siren size={22}/></div></div><div className="stat-value">{number('resuscitation')}<small>รายการ</small></div><div className="stat-footer"><span className="tag red">LEVEL 1</span>ผู้ป่วยฉุกเฉินวิกฤต</div></article>
        <article className="stat-card"><div className="stat-top"><span>Emergency</span><div className="stat-icon amber"><HeartPulse size={22}/></div></div><div className="stat-value">{number('emergency')}<small>รายการ</small></div><div className="stat-footer"><span className="tag amber">LEVEL 2</span>ผู้ป่วยฉุกเฉินเร่งด่วน</div></article>
        <article className="stat-card"><div className="stat-top"><span>ระยะเวลาอยู่ ER เฉลี่ย</span><div className="stat-icon teal"><Clock3 size={22}/></div></div><div className="stat-value">{number('total_avg_los_hours')}<small>ชั่วโมง</small></div><div className="stat-footer">เฉพาะรายการที่มีเวลาสิ้นสุด</div></article>
      </div>
      <section className="performance-layout" id="performance"><article className="target-panel"><div className="target-badge"><Zap size={15}/> THE FIRST 4 MINUTES</div><h2>เริ่มรักษาเร็ว<br/>เพิ่มโอกาสการดูแล</h2><p>Resuscitation ที่ได้รับการรักษา<br/>ภายใน 4 นาทีหลังเข้าห้องฉุกเฉิน</p><div className="target-result"><strong>{within ?? '—'}<small>%</small></strong><span><b>{number('resus_treatment_within_4min')}</b> / {number('resuscitation')} รายการ</span></div><div className="progress-track" role="progressbar" aria-label="สัดส่วน Resuscitation รักษาภายใน 4 นาที" aria-valuenow={within ?? undefined} aria-valuemin={0} aria-valuemax={100}><div style={{ width: `${Math.min(within ?? 0, 100)}%` }}/></div><div className="target-note"><ShieldCheck size={15}/>เกณฑ์เวลาไม่เกิน 240 วินาที</div></article>
        <div className="care-panels"><article className="care-panel"><div className="care-heading"><div><span className="level-dot red"/><h3>Resuscitation</h3><span className="level-label">วิกฤต</span></div><span className="tag red">LEVEL 1</span></div><div className="mini-grid">{card('resus_los_within_2h', 'positive')}{card('resus_los_over_4h', 'warning')}{card('resus_avg_los_hours')}</div></article><article className="care-panel"><div className="care-heading"><div><span className="level-dot amber"/><h3>Emergency</h3><span className="level-label">เร่งด่วน</span></div><span className="tag amber">LEVEL 2</span></div><div className="mini-grid">{card('emergency_los_within_2h', 'positive')}{card('emergency_los_over_4h', 'warning')}{card('emergency_avg_los_hours')}</div></article></div>
      </section>
      <section id="outcomes"><div className="section-heading"><div><h2>ผลลัพธ์การให้บริการ</h2><p>สรุปการจำหน่ายผู้รับบริการจากห้องฉุกเฉิน</p></div><span className="section-caption">PATIENT DISPOSITION</span></div><div className="outcomes-grid">{(['admit', 'refer', 'discharge'] as const).map((key, i) => { const Icon = [Building2, ArrowUpRight, ArrowDownLeft][i]!; const ratio = percent(key, 'total_er'); return <article className="outcome-card" key={key}><div className={`outcome-icon outcome-${i}`}><Icon size={23}/></div><div className="outcome-body"><h3>{metrics.find(([id]) => id === key)![1]}<span>{['ADMIT', 'REFER', 'DISCHARGE'][i]}</span></h3><strong>{number(key)}<small>รายการ</small></strong><div className="outcome-track"><div style={{ width: `${Math.min(ratio ?? 0, 100)}%` }}/></div><p>{ratio === null ? 'ยังไม่มีข้อมูลสัดส่วน' : `${ratio}% ของผู้รับบริการ ER ทั้งหมด`}</p></div></article>; })}</div></section>
      {!connection && !busy && <div className="empty-hint"><ShieldCheck size={17}/><span>ตัวเลขจะแสดงเมื่อเชื่อมต่อ BMS สำเร็จ · ไม่มีการใช้ข้อมูลจำลอง</span></div>}
      <footer><div><HeartPulse size={17}/><strong>ERpulse</strong><span>ดูแลทุกนาที ด้วยข้อมูลที่เข้าใจง่าย</span></div><p>จำนวนนับเป็นรายการ ER ไม่ใช่ผู้ป่วยไม่ซ้ำ · เวลาเฉลี่ยไม่รวม NULL<br/>เกณฑ์ 4 นาทีอ้างอิง doctor_tx_time · วันที่แสดงตามเวลาประเทศไทย</p><span className="footer-check"><Check size={13}/>READ-ONLY ANALYTICS</span></footer>
    </main></div></div>;
}
