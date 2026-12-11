import type { MonthlyPoint } from './dashboard';

const series = [
  { key: 'resuscitation', label: 'Resuscitation', color: '#df1029' },
  { key: 'emergency', label: 'Emergency', color: '#f59200' },
] as const;

export default function MonthlyChart({ points, start, end }: { points?: MonthlyPoint[]; start: string; end: string }) {
  const months: string[] = [];
  let cursor = start.slice(0, 7);
  while (cursor <= end.slice(0, 7)) {
    months.push(cursor);
    const [year, month] = cursor.split('-').map(Number);
    cursor = `${month === 12 ? year + 1 : year}-${String(month === 12 ? 1 : month + 1).padStart(2, '0')}`;
  }
  const byMonth = new Map(points?.map(point => [point.month, point]));
  const rows = months.map(month => byMonth.get(month) ?? { month, total_er: 0, resuscitation: 0, emergency: 0 });
  const max = Math.max(4, ...rows.flatMap(row => series.map(({ key }) => row[key])));
  const step = Math.max(1, Math.ceil(max / 4));
  const ceiling = step * 4;
  const x = (index: number) => rows.length === 1 ? 390 : 55 + index / (rows.length - 1) * 665;
  const y = (value: number) => 215 - value / ceiling * 180;
  const label = (month: string) => new Intl.DateTimeFormat('th-TH', { month: 'short', year: '2-digit', timeZone: 'Asia/Bangkok' }).format(new Date(`${month}-01T00:00:00+07:00`));
  return <div className="monthly-line-chart">
    <div className="line-legend">{series.map(item => <span key={item.key}><i style={{ background: item.color }}/>{item.label}</span>)}</div>
    <svg viewBox="0 0 750 260" role="img" aria-label="จำนวนผู้ป่วยรายเดือน แยก Resuscitation และ Emergency">
      <title>{points ? 'จำนวนผู้ป่วยรายเดือนตามช่วงวันที่และตัวกรองที่ค้นหา' : 'รอเชื่อมต่อ BMS เพื่อแสดงจำนวนผู้ป่วยรายเดือน'}</title>
      {[0, 1, 2, 3, 4].map(tick => <g key={tick}><line x1="55" x2="720" y1={y(tick * step)} y2={y(tick * step)} stroke="#d1deeb"/><text x="45" y={y(tick * step) + 5} textAnchor="end">{tick * step}</text></g>)}
      {rows.map((row, i) => (i % Math.max(1, Math.ceil(rows.length / 10)) === 0 || i === rows.length - 1) && <text key={row.month} x={x(i)} y="243" textAnchor="middle">{label(row.month)}</text>)}
      {points ? series.map(({ key, label: name, color }) => <g key={key}>
        <polyline fill="none" stroke={color} strokeWidth="3" points={rows.map((row, i) => `${x(i)},${y(row[key])}`).join(' ')}/>
        {rows.map((row, i) => <circle key={row.month} cx={x(i)} cy={y(row[key])} r="4" fill={color}><title>{label(row.month)} · {name}: {row[key]} ราย</title></circle>)}
      </g>) : <text x="390" y="125" textAnchor="middle">รอข้อมูลจำนวนผู้ป่วยรายเดือน</text>}
    </svg>
  </div>;
}
