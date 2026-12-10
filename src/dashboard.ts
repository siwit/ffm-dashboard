export const metrics = [
  ['total_er', 'ผู้รับบริการ ER ทั้งหมด', 'รายการ'], ['resuscitation', 'Resuscitation', 'รายการ'],
  ['emergency', 'Emergency', 'รายการ'], ['resus_treatment_within_4min', 'รักษาภายใน 4 นาที', 'รายการ'],
  ['resus_los_within_2h', 'อยู่ ER ไม่เกิน 2 ชั่วโมง', 'รายการ'], ['resus_los_over_4h', 'อยู่ ER มากกว่า 4 ชั่วโมง', 'รายการ'],
  ['resus_avg_los_hours', 'ระยะเวลาเฉลี่ย Resuscitation', 'ชั่วโมง'], ['emergency_los_within_2h', 'อยู่ ER ไม่เกิน 2 ชั่วโมง', 'รายการ'],
  ['emergency_los_over_4h', 'อยู่ ER มากกว่า 4 ชั่วโมง', 'รายการ'], ['emergency_avg_los_hours', 'ระยะเวลาเฉลี่ย Emergency', 'ชั่วโมง'],
  ['admit', 'รับไว้รักษาต่อ', 'รายการ'], ['refer', 'ส่งต่อ', 'รายการ'], ['discharge', 'จำหน่ายกลับบ้าน', 'รายการ'],
  ['total_avg_los_hours', 'ระยะเวลาอยู่ ER เฉลี่ยรวม', 'ชั่วโมง'],
] as const;
export type MetricKey = typeof metrics[number][0];
export type Values = Record<MetricKey, number | null>;
export interface Connection { url: string; token: string; hospital: string; dialect: 'mysql' | 'postgresql'; expires: number }
export class SessionError extends Error {}

export function buildSql(dialect: Connection['dialect']) {
  const pg = dialect === 'postgresql';
  const count = (condition: string) => `COALESCE(SUM(CASE WHEN ${condition} THEN 1 ELSE 0 END),0)`;
  const avg = (column: string) => `ROUND(${pg ? `CAST(AVG(${column}) / 3600 AS NUMERIC)` : `AVG(${column}) / 3600`},2)`;
  const seconds = (end: string) => pg ? `TRUNC(EXTRACT(EPOCH FROM (${end}-enter_er_time)))` : `TIMESTAMPDIFF(SECOND,enter_er_time,${end})`;
  const expressions = ['COUNT(*)', count('level=1'), count('level=2'), count('level=1 AND d2d<=240'), count('level=1 AND los<=7200'), count('level=1 AND los>14400'), avg('CASE WHEN level=1 THEN los END'), count('level=2 AND los<=7200'), count('level=2 AND los>14400'), avg('CASE WHEN level=2 THEN los END'), count('dch=3'), count('dch=2'), count('dch=1'), avg('los')];
  return `SELECT ${metrics.map(([key], i) => `${expressions[i]} AS ${key}`).join(', ')} FROM (SELECT er_emergency_level_id AS level, er_dch_type AS dch, ${seconds('finish_time')} AS los, ${seconds('doctor_tx_time')} AS d2d FROM er_regist WHERE vstdate BETWEEN :start_date AND :end_date) t`;
}

async function request(url: string, init?: RequestInit) {
  let response: Response;
  try { response = await fetch(url, { ...init, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(65000) }); }
  catch { throw new Error('เชื่อมต่อ BMS ไม่สำเร็จ กรุณาตรวจเครือข่ายและการอนุญาต CORS ของ BMS'); }
  let data;
  try { data = await response.json(); } catch { throw new Error('BMS ส่งข้อมูลที่ไม่ใช่ JSON'); }
  const code = Number(data.MessageCode);
  if ([401, 501].includes(response.status) || [401, 501].includes(code)) throw new SessionError('Session หมดอายุ กรุณาเชื่อมต่อใหม่');
  if (!response.ok || code !== 200) throw new Error(`BMS ไม่สามารถประมวลผลคำขอได้ (${Number.isFinite(code) ? code : response.status})`);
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
  return { url: endpoint, token, hospital: String(info.location || info.hospital_code || 'โรงพยาบาล'), dialect: type.includes('postgres') ? 'postgresql' : 'mysql', expires: Date.now() + ttl * 1000 };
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
    if (raw === null && hours) return [key, null];
    if ((typeof raw !== 'number' && typeof raw !== 'string') || String(raw).trim() === '' || !Number.isFinite(Number(raw)) || (!hours && (!Number.isSafeInteger(Number(raw)) || Number(raw) < 0))) throw new Error('BMS ส่งข้อมูลสรุปไม่ครบถ้วนหรือรูปแบบไม่ถูกต้อง');
    return [key, Number(raw)];
  })) as Values;
}
export async function loadDashboard(connection: Connection, start: string, end: string): Promise<Values> {
  validateDates(start, end);
  if (connection.expires <= Date.now()) throw new SessionError('Session หมดอายุ กรุณาเชื่อมต่อใหม่');
  const result = await sql(connection, buildSql(connection.dialect), { start_date: { value: start, value_type: 'string' }, end_date: { value: end, value_type: 'string' } });
  if (!Array.isArray(result.data) || result.data.length !== 1 || !result.data[0] || typeof result.data[0] !== 'object') throw new Error('BMS ส่งข้อมูลสรุปไม่ครบถ้วน');
  return parseValues(result.data[0]);
}
