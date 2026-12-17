export const metrics = [
  ['total_er', 'ผู้รับบริการ ER ทั้งหมด', 'รายการ'], ['resuscitation', 'Resuscitation', 'รายการ'],
  ['emergency', 'Emergency', 'รายการ'], ['resus_treatment_within_4min', 'รักษาภายใน 4 นาที', 'รายการ'],
  ['resus_los_within_2h', 'อยู่ ER ไม่เกิน 2 ชั่วโมง', 'รายการ'], ['resus_los_over_4h', 'อยู่ ER มากกว่า 4 ชั่วโมง', 'รายการ'],
  ['resus_avg_los_hours', 'ระยะเวลาเฉลี่ย Resuscitation', 'ชั่วโมง'], ['emergency_los_within_2h', 'อยู่ ER ไม่เกิน 2 ชั่วโมง', 'รายการ'],
  ['emergency_los_over_4h', 'อยู่ ER มากกว่า 4 ชั่วโมง', 'รายการ'], ['emergency_avg_los_hours', 'ระยะเวลาเฉลี่ย Emergency', 'ชั่วโมง'],
  ['admit', 'รับไว้รักษาต่อ', 'รายการ'], ['refer', 'ส่งต่อ', 'รายการ'], ['discharge', 'จำหน่ายกลับบ้าน', 'รายการ'],
  ['total_avg_los_hours', 'ระยะเวลาอยู่ ER เฉลี่ยรวม', 'ชั่วโมง'],
  ['resus_screen', 'Screen ภายใน 4 นาที', 'รายการ'], ['emergency_screen', 'Screen ภายใน 15 นาที', 'รายการ'],
  ['resus_los_2to4h', 'Resuscitation 121–240 นาที', 'รายการ'], ['emergency_los_2to4h', 'Emergency 121–240 นาที', 'รายการ'],
  ['resus_admit', 'Resuscitation Admit', 'รายการ'], ['resus_refer', 'Resuscitation Refer', 'รายการ'],
  ['resus_discharge', 'Resuscitation D/C', 'รายการ'], ['resus_death', 'Resuscitation Death', 'รายการ'],
  ['emergency_admit', 'Emergency Admit', 'รายการ'], ['emergency_refer', 'Emergency Refer', 'รายการ'],
  ['emergency_discharge', 'Emergency D/C', 'รายการ'], ['emergency_death', 'Emergency Death', 'รายการ'],
  ['death', 'Death', 'รายการ'], ['critical_total', 'Resus+Emer ทั้งหมด', 'รายการ'],
] as const;
export type MetricKey = typeof metrics[number][0];
export type Values = Record<MetricKey, number | null>;
export interface Connection { url: string; token: string; hospital: string; dialect: 'mysql' | 'postgresql'; expires: number }
export class SessionError extends Error {}

export type Shift = '' | 'night' | 'morning' | 'afternoon';
export type Filters = { shift?: Shift; erOnly?: boolean };
export type MonthlyPoint = { month: string; total_er: number; resuscitation: number; emergency: number };
export type WaitingTimes = { lab_avg_minutes: number | null; xray_avg_minutes: number | null };
export type DeathStats = { death: number; resus_death: number; emergency_death: number };
const deathKeys = new Set<MetricKey>(['death', 'resus_death', 'emergency_death']);
const sqlText = (dialect: Connection['dialect'], column: string) => `NULLIF(TRIM(CAST(${column} AS ${dialect === 'postgresql' ? 'TEXT' : 'CHAR'})),'')`;

function visitConditions(dialect: Connection['dialect'], filters: Filters) {
  const shifts = { night: ['00:00:00', '08:00:00'], morning: ['08:00:00', '16:00:00'], afternoon: ['16:00:00', '24:00:00'] } as const;
  const shift = filters.shift ? shifts[filters.shift] : null;
  const conditions = ['o.vstdate BETWEEN :start_date AND :end_date'];
  if (shift) conditions.push(`o.vsttime >= '${shift[0]}' AND o.vsttime < '${shift[1]}'`);
  if (filters.erOnly) conditions.push(`o.main_dep IN (SELECT depcode FROM kskdepartment WHERE department ${dialect === 'postgresql' ? '~' : 'REGEXP'} 'อุบัติเหตุ')`);
  return conditions.join(' AND ');
}

function visitSource(dialect: Connection['dialect'], filters: Filters) {
  const pg = dialect === 'postgresql';
  const text = (column: string) => `NULLIF(TRIM(CAST(${column} AS ${pg ? 'TEXT' : 'CHAR'})),'')`;
  const timeSeconds = (column: string) => pg ? `EXTRACT(EPOCH FROM CAST(${text(column)} AS TIME))` : `TIME_TO_SEC(${text(column)})`;
  const finish = `COALESCE(${text('st.service5')},${text('st.service12')},${text('st.service11')})`;
  const finishSeconds = pg ? `EXTRACT(EPOCH FROM CAST(${finish} AS TIME))` : `TIME_TO_SEC(${finish})`;
  return `SELECT CASE ${text('er.er_emergency_level_id')} WHEN '1' THEN 1 WHEN '2' THEN 2 ELSE 0 END AS level, ${text('er.er_dch_type')} AS dch, o.vstdate,
    ${finishSeconds}-${timeSeconds('st.service3')} AS raw_los,
    ${timeSeconds('st.service4')}-${timeSeconds('st.service3')} AS raw_screen
    FROM er_regist er
    LEFT JOIN service_time st ON st.vn=er.vn
    INNER JOIN ovst o ON o.vn=er.vn
    WHERE ${visitConditions(dialect, filters)}`;
}

export function buildSql(dialect: Connection['dialect'], filters: Filters = {}) {
  const pg = dialect === 'postgresql';
  const count = (condition: string) => `COALESCE(SUM(CASE WHEN ${condition} THEN 1 ELSE 0 END),0)`;
  const avg = (column: string) => `ROUND(${pg ? `CAST(AVG(${column}) / 3600 AS NUMERIC)` : `AVG(${column}) / 3600`},6)`;
  const dc = "(dch IN ('1','5') OR dch IS NULL)";
  const over4 = '(los>14400 OR los IS NULL)';
  const expressions: Record<MetricKey, string> = {
    total_er: 'COUNT(*)', resuscitation: count('level=1'), emergency: count('level=2'),
    // Retained alias for compatibility; the UI uses the explicit screening metric.
    resus_treatment_within_4min: count('level=1 AND screen BETWEEN 0 AND 240'),
    resus_screen: count('level=1 AND screen BETWEEN 0 AND 240'), emergency_screen: count('level=2 AND screen BETWEEN 0 AND 900'),
    resus_los_within_2h: count('level=1 AND los BETWEEN 0 AND 7200'), emergency_los_within_2h: count('level=2 AND los BETWEEN 0 AND 7200'),
    resus_los_2to4h: count('level=1 AND los>7200 AND los<=14400'), emergency_los_2to4h: count('level=2 AND los>7200 AND los<=14400'),
    resus_los_over_4h: count(`level=1 AND ${over4}`), emergency_los_over_4h: count(`level=2 AND ${over4}`),
    resus_avg_los_hours: avg('CASE WHEN level=1 THEN los END'), emergency_avg_los_hours: avg('CASE WHEN level=2 THEN los END'),
    total_avg_los_hours: avg('CASE WHEN level IN (1,2) THEN los END'),
    admit: count("level IN (1,2) AND dch='3'"), refer: count("level IN (1,2) AND dch='2'"), discharge: count(`level IN (1,2) AND ${dc}`), death: 'NULL',
    critical_total: count('level IN (1,2)'),
    resus_admit: count("level=1 AND dch='3'"), resus_refer: count("level=1 AND dch='2'"), resus_discharge: count(`level=1 AND ${dc}`), resus_death: 'NULL',
    emergency_admit: count("level=2 AND dch='3'"), emergency_refer: count("level=2 AND dch='2'"), emergency_discharge: count(`level=2 AND ${dc}`), emergency_death: 'NULL',
  };
  return `SELECT ${metrics.map(([key]) => `${expressions[key]} AS ${key}`).join(', ')}
    FROM (SELECT level, dch, FLOOR((CASE WHEN raw_los<0 THEN raw_los+86400 ELSE raw_los END)/60)*60 AS los,
    CASE WHEN raw_screen<0 THEN raw_screen+86400 ELSE raw_screen END AS screen
    FROM (${visitSource(dialect, filters)}) raw_visits) t`;
}

export function buildMonthlySql(dialect: Connection['dialect'], filters: Filters = {}) {
  const month = dialect === 'postgresql' ? "TO_CHAR(o.vstdate,'YYYY-MM')" : "DATE_FORMAT(o.vstdate,'%Y-%m')";
  // Monthly counts do not join service_time, so time records cannot multiply visits.
  return `SELECT ${month} AS month, COUNT(*) AS total_er,
    COALESCE(SUM(CASE WHEN ${sqlText(dialect, 'er.er_emergency_level_id')}='1' THEN 1 ELSE 0 END),0) AS resuscitation,
    COALESCE(SUM(CASE WHEN ${sqlText(dialect, 'er.er_emergency_level_id')}='2' THEN 1 ELSE 0 END),0) AS emergency
    FROM er_regist er INNER JOIN ovst o ON o.vn=er.vn WHERE ${visitConditions(dialect, filters)}
    GROUP BY ${month} ORDER BY month`;
}

export function buildWaitingSql(dialect: Connection['dialect'], filters: Filters = {}) {
  const pg = dialect === 'postgresql';
  const text = (column: string) => `NULLIF(TRIM(CAST(${column} AS ${pg ? 'TEXT' : 'CHAR'})),'')`;
  // Seconds since midnight also handles 24:00:00 as midnight on the following day.
  const datetime = (date: string, time: string) => pg
    ? `(CAST(${text(date)} AS DATE) + EXTRACT(EPOCH FROM CAST(${text(time)} AS TIME))*INTERVAL '1 second')`
    : `DATE_ADD(CAST(${text(date)} AS DATETIME), INTERVAL TIME_TO_SEC(${text(time)}) SECOND)`;
  const minutes = (from: string, to: string) => pg ? `TRUNC(EXTRACT(EPOCH FROM (${to}-${from}))/60)` : `TIMESTAMPDIFF(MINUTE,${from},${to})`;
  const eligible = (alias: string) => `EXISTS (SELECT 1 FROM er_regist er INNER JOIN ovst o ON o.vn=er.vn WHERE er.vn=${alias}.vn AND ${text('er.er_emergency_level_id')} IN ('1','2') AND ${visitConditions(dialect, filters)})`;
  const lab = minutes('lab.order_time', 'lab.report_time');
  const xray = minutes('xr.order_time', 'xr.exam_time');
  const average = (value: string, from: string, to: string, maxSeconds?: number) => {
    const seconds = pg ? `EXTRACT(EPOCH FROM (${to}-${from}))` : `TIMESTAMPDIFF(SECOND,${from},${to})`;
    const limit = maxSeconds == null ? '' : ` AND ${seconds}<=${maxSeconds}`;
    return `ROUND(${pg ? 'CAST(' : ''}AVG(CASE WHEN ${to}>=${from}${limit} THEN ${value} END)${pg ? ' AS NUMERIC)' : ''},1)`;
  };
  return `SELECT ${average(lab, 'lab.order_time', 'lab.report_time', 10800)} AS lab_avg_minutes,
    ${average(xray, 'xr.order_time', 'xr.exam_time')} AS xray_avg_minutes
    FROM (SELECT DISTINCT er.vn FROM er_regist er INNER JOIN ovst o ON o.vn=er.vn
      WHERE ${text('er.er_emergency_level_id')} IN ('1','2') AND ${visitConditions(dialect, filters)}) visits
    LEFT JOIN (SELECT l.vn, MIN(${datetime('l.order_date', 'l.order_time')}) AS order_time,
      MAX(${datetime('l.report_date', 'l.report_time')}) AS report_time
      FROM lab_head l WHERE ${eligible('l')} GROUP BY l.vn) lab ON lab.vn=visits.vn
    LEFT JOIN (SELECT x.vn, MIN(COALESCE(CAST(${text('x.order_datetime')} AS ${pg ? 'TIMESTAMP' : 'DATETIME'}),${datetime('x.request_date', 'x.request_time')})) AS order_time,
      MIN(${datetime('x.examined_date', 'x.examined_time')}) AS exam_time
      FROM xray_report x WHERE ${eligible('x')} GROUP BY x.vn) xr ON xr.vn=visits.vn`;
}

export function buildDeathSql(dialect: Connection['dialect'], filters: Filters = {}) {
  const text = (column: string) => sqlText(dialect, column);
  // The supplied death schema has no VN. Accept only a unique death-disposition
  // visit for this HN on the recorded death date; never match HN history alone.
  const relation = `death_er.death_date=o.vstdate AND NOT EXISTS (
    SELECT 1 FROM er_regist er2 INNER JOIN ovst o2 ON o2.vn=er2.vn
    WHERE o2.hn=o.hn AND o2.vstdate=o.vstdate AND er2.vn<>er.vn AND ${text('er2.er_dch_type')}='4')`;
  const count = (level: string) => `COALESCE(SUM(CASE WHEN ${level} AND death_er.hn IS NOT NULL THEN 1 ELSE 0 END),0)`;
  return `SELECT ${count(`${text('er.er_emergency_level_id')} IN ('1','2')`)} AS death,
    ${count(`${text('er.er_emergency_level_id')}='1'`)} AS resus_death,
    ${count(`${text('er.er_emergency_level_id')}='2'`)} AS emergency_death
    FROM er_regist er INNER JOIN ovst o ON o.vn=er.vn
    LEFT JOIN (SELECT DISTINCT hn, death_date FROM death WHERE ${text('death_place')}='1') death_er
      ON death_er.hn=o.hn AND ${relation}
    WHERE ${text('er.er_dch_type')}='4' AND ${visitConditions(dialect, filters)}`;
}

export async function loadDeaths(connection: Connection, start: string, end: string, filters: Filters = {}): Promise<DeathStats> {
  validateDates(start, end);
  if (connection.expires <= Date.now()) throw new SessionError('Session หมดอายุ กรุณาเชื่อมต่อใหม่');
  const result = await sql(connection, buildDeathSql(connection.dialect, filters), { start_date: { value: start, value_type: 'date' }, end_date: { value: end, value_type: 'date' } });
  if (!Array.isArray(result.data) || result.data.length !== 1) throw new Error('BMS ส่งข้อมูล Death ไม่ครบถ้วน');
  const values = {} as Pick<DeathStats, 'death' | 'resus_death' | 'emergency_death'>;
  for (const key of ['death', 'resus_death', 'emergency_death'] as const) {
    const raw = result.data[0]?.[key];
    if ((typeof raw !== 'number' && typeof raw !== 'string') || String(raw).trim() === '' || !Number.isSafeInteger(Number(raw)) || Number(raw) < 0) throw new Error('BMS ส่งข้อมูล Death ไม่ถูกต้อง');
    values[key] = Number(raw);
  }
  return values;
}

async function request(url: string, init?: RequestInit) {
  let response: Response;
  try { response = await fetch(url, { ...init, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(65000) }); }
  catch { throw new Error('เชื่อมต่อ BMS ไม่สำเร็จ กรุณาตรวจเครือข่ายและการอนุญาต CORS ของ BMS'); }
  if ([401, 501].includes(response.status)) throw new SessionError('Session หมดอายุ กรุณาเชื่อมต่อใหม่');
  let data;
  try { data = await response.json(); } catch { throw new Error('BMS ส่งข้อมูลที่ไม่ใช่ JSON'); }
  const code = Number(data.MessageCode);
  if ([401, 501].includes(response.status) || [401, 501].includes(code)) throw new SessionError('Session หมดอายุ กรุณาเชื่อมต่อใหม่');
  if (!response.ok || code !== 200) {
    let detail = typeof data.Message === 'string' ? data.Message : '';
    const bearer = new Headers(init?.headers).get('Authorization')?.replace(/^Bearer\s+/i, '');
    const sessionCode = new URL(url).searchParams.get('code');
    for (const secret of [bearer, sessionCode]) if (secret) detail = detail.split(secret).join('[ปกปิดรหัส]');
    detail = detail.replace(/Bearer\s+[^\s"']+/gi, 'Bearer [ปกปิดรหัส]').slice(0, 2000);
    throw new Error(`BMS (${Number.isFinite(code) ? code : response.status})${detail ? `: ${detail}` : ': ไม่ระบุสาเหตุ กรุณาตรวจสอบกับผู้ดูแล BMS'}`);
  }
  return data;
}
async function sql(connection: Pick<Connection, 'url' | 'token'>, query: string, params?: object) {
  return request(connection.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${connection.token}` }, body: JSON.stringify({ sql: query, app: 'BMS.Dashboard.ER4Min', ...(params ? { params } : {}) }) });
}
export async function connectSession(id: string): Promise<Connection> {
  if (!/^[a-zA-Z0-9-]{8,128}$/.test(id)) throw new Error('กรุณากรอกรหัส BMS Session ให้ถูกต้อง');
  const data = await request(`https://hosxp.net/phapi/PasteJSON?Action=GET&code=${encodeURIComponent(id)}`);
  const info = data.result?.user_info;
  const token = info?.bms_session_code || data.result?.key_value;
  if (!info?.bms_url || typeof token !== 'string' || !token || /[\r\n]/.test(token)) throw new Error('Session ไม่มีข้อมูลการเชื่อมต่อครบถ้วน');
  const url = new URL(info.bms_url);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.tunnel.hosxp.net') || url.username || url.password || (url.port && url.port !== '443')) throw new Error('ปลายทาง BMS ไม่อยู่ในโดเมนที่รองรับ');
  const endpoint = `${url.origin}/api/sql`;
  let type = String(info.bms_database_type || '').toLowerCase();
  if (!/postgres|mysql|maria/.test(type)) {
    const version = await sql({ url: endpoint, token }, 'SELECT VERSION() AS version');
    type = String(version.data?.[0]?.version || '').toLowerCase();
  }
  if (!/postgres|mysql|maria/.test(type)) throw new Error('ไม่รองรับชนิดฐานข้อมูลนี้');
  const ttl = Number(data.result?.expired_second ?? 36000);
  if (!Number.isFinite(ttl) || ttl <= 0) throw new SessionError('Session หมดอายุ กรุณาเชื่อมต่อใหม่');
  return { url: endpoint, token, hospital: String(info.location ?? '').trim() || 'ไม่ระบุชื่อโรงพยาบาล', dialect: type.includes('postgres') ? 'postgresql' : 'mysql', expires: Date.now() + ttl * 1000 };
}
export function validateDates(start: string, end: string) {
  for (const date of [start, end]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('กรุณาเลือกวันที่ให้ครบถ้วน');
    const parsed = new Date(`${date}T00:00:00Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) throw new Error('วันที่ไม่ถูกต้อง');
  }
  if (start > end) throw new Error('วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด');
}
export function parseValues(row: Record<string, unknown>): Values {
  return Object.fromEntries(metrics.map(([key]) => {
    const raw = row[key];
    const hours = key.endsWith('hours');
    if (raw === null && (hours || deathKeys.has(key))) return [key, null];
    if ((typeof raw !== 'number' && typeof raw !== 'string') || String(raw).trim() === '' || !Number.isFinite(Number(raw)) || (!hours && (!Number.isSafeInteger(Number(raw)) || Number(raw) < 0))) throw new Error('BMS ส่งข้อมูลสรุปไม่ครบถ้วนหรือรูปแบบไม่ถูกต้อง');
    return [key, Number(raw)];
  })) as Values;
}
export async function loadDashboard(connection: Connection, start: string, end: string, filters: Filters = {}): Promise<Values> {
  validateDates(start, end);
  if (connection.expires <= Date.now()) throw new SessionError('Session หมดอายุ กรุณาเชื่อมต่อใหม่');
  const result = await sql(connection, buildSql(connection.dialect, filters), { start_date: { value: start, value_type: 'date' }, end_date: { value: end, value_type: 'date' } });
  if (!Array.isArray(result.data) || result.data.length !== 1 || !result.data[0] || typeof result.data[0] !== 'object') throw new Error('BMS ส่งข้อมูลสรุปไม่ครบถ้วน');
  return parseValues(result.data[0]);
}

export async function loadMonthly(connection: Connection, start: string, end: string, filters: Filters = {}): Promise<MonthlyPoint[]> {
  validateDates(start, end);
  if (connection.expires <= Date.now()) throw new SessionError('Session หมดอายุ กรุณาเชื่อมต่อใหม่');
  const result = await sql(connection, buildMonthlySql(connection.dialect, filters), { start_date: { value: start, value_type: 'date' }, end_date: { value: end, value_type: 'date' } });
  if (!Array.isArray(result.data)) throw new Error('BMS ส่งข้อมูลกราฟไม่ถูกต้อง');
  return result.data.map((row: Record<string, unknown>) => {
    if (typeof row.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month)) throw new Error('เดือนของข้อมูลกราฟไม่ถูกต้อง');
    const counts = ['total_er', 'resuscitation', 'emergency'].map(key => {
      const raw = row[key];
      if ((typeof raw !== 'number' && typeof raw !== 'string') || String(raw).trim() === '' || !Number.isSafeInteger(Number(raw)) || Number(raw) < 0) throw new Error('จำนวนผู้ป่วยในกราฟไม่ถูกต้อง');
      return Number(raw);
    });
    return { month: row.month, total_er: counts[0], resuscitation: counts[1], emergency: counts[2] };
  });
}

export async function loadWaiting(connection: Connection, start: string, end: string, filters: Filters = {}): Promise<WaitingTimes> {
  validateDates(start, end);
  if (connection.expires <= Date.now()) throw new SessionError('Session หมดอายุ กรุณาเชื่อมต่อใหม่');
  const result = await sql(connection, buildWaitingSql(connection.dialect, filters), { start_date: { value: start, value_type: 'date' }, end_date: { value: end, value_type: 'date' } });
  if (!Array.isArray(result.data) || result.data.length !== 1) throw new Error('BMS ส่งข้อมูลเวลารอไม่ถูกต้อง');
  const values = ['lab_avg_minutes', 'xray_avg_minutes'].map(key => {
    const raw = result.data[0]?.[key];
    if (raw === null) return null;
    if ((typeof raw !== 'number' && typeof raw !== 'string') || String(raw).trim() === '' || !Number.isFinite(Number(raw)) || Number(raw) < 0) throw new Error('BMS ส่งข้อมูลเวลารอไม่ถูกต้อง');
    return Number(raw);
  });
  return { lab_avg_minutes: values[0], xray_avg_minutes: values[1] };
}
