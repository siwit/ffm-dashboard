/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildMonthlySql, buildSql, buildDeathSql, buildWaitingSql, loadWaiting, type Connection, type Filters } from '../src/dashboard';

afterEach(() => vi.unstubAllGlobals());

// Execute the generated MySQL aggregate in memory using compatible time helpers.
// This checks counting and joins, but does not replace validation on MySQL/HOSxP.
function fixture() {
  const db = new DatabaseSync(':memory:');
  db.function('TIME_TO_SEC', value => value == null ? null : String(value).split(':').map(Number).reduce((total, part) => total * 60 + part, 0));
  db.function('DATE_FORMAT', (value, _format) => String(value).slice(0, 7));
  db.function('REGEXP', (pattern, value) => new RegExp(String(pattern)).test(String(value)) ? 1 : 0);
  db.exec(`CREATE TABLE er_regist(vn TEXT,er_emergency_level_id INTEGER,er_dch_type TEXT);
    CREATE TABLE ovst(vn TEXT,vstdate TEXT,vsttime TEXT,main_dep TEXT,hn TEXT);
    CREATE TABLE service_time(vn TEXT,service3 TEXT,service4 TEXT,service5 TEXT,service12 TEXT,service11 TEXT);
    CREATE TABLE kskdepartment(depcode TEXT,department TEXT);
    CREATE TABLE death(hn TEXT,death_place TEXT,death_date TEXT);`);
  db.prepare('INSERT INTO kskdepartment VALUES (?,?)').run('ER', 'อุบัติเหตุฉุกเฉิน');
  db.prepare('INSERT INTO kskdepartment VALUES (?,?)').run('OPD', 'ทั่วไป');
  function add(vn: string, level: number, dch: string | null, times: (string | null)[], visitTime = '08:00:00', date = '2026-10-01', dep = 'ER') {
    db.prepare('INSERT INTO er_regist VALUES (?,?,?)').run(vn, level, dch);
    db.prepare('INSERT INTO ovst VALUES (?,?,?,?,?)').run(vn, date, visitTime, dep, `hn-${vn}`);
    db.prepare('INSERT INTO service_time VALUES (?,?,?,?,?,?)').run(vn, ...times);
  }
  add('a', 1, '3', ['08:00:00', '08:04:00', '10:00:00', null, null]); // 120 min
  add('b', 1, '2', ['08:00:00', '08:05:00', '', '12:00:00', '09:00:00']); // fallback 12, 240 min
  add('c', 1, null, [null, null, null, null, null], '00:00:00'); // unknown -> >4h + D/C
  add('d', 2, '4', ['23:00:00', '23:15:00', null, null, '01:01:00'], '16:00:00'); // midnight, 121 min
  add('e', 2, '5', ['08:00:00', '08:16:00', '12:01:00', null, null]); // 241 min
  add('f', 2, '', ['23:00:00', '23:15:00', '24:00:00', null, null]); // 60 min
  add('g', 3, '3', [null, null, null, null, null], '07:59:59', '2026-10-01', 'OPD');
  add('h', 2, '1', ['08:00:00', '08:10:00', '10:00:59', null, null], '08:00:00', '2026-11-01'); // outside date range
  db.prepare('INSERT INTO death VALUES (?,?,?)').run('hn-d', '1', '2026-10-01');
  const query = (filters: Filters = {}) => {
    const params = { start_date: '2026-10-01', end_date: '2026-10-31' };
    return { ...db.prepare(buildSql('mysql', filters)).get(params)!, ...db.prepare(buildDeathSql('mysql', filters)).get(params)! };
  };
  return { db, query };
}

describe('dashboard SQL counting with synthetic visits', () => {
  it('does not attribute a death on another date to historical visits with the same HN', () => {
    const { db, query } = fixture();
    try {
      db.exec("UPDATE death SET death_date='2026-11-01'");
      expect(query().death).toBe(0);
      expect(query().total_er).toBe(7);
    } finally { db.close(); }
  });
  it('leaves ambiguous same-day death visits unconfirmed instead of counting one death twice', () => {
    const { db, query } = fixture();
    try {
      db.exec("UPDATE ovst SET hn='hn-d' WHERE vn='a'; UPDATE er_regist SET er_dch_type='4' WHERE vn='a'");
      expect(query().death).toBe(0);
      expect(query().total_er).toBe(7);
    } finally { db.close(); }
  });
  it.each([
    [[], 0],
    [[2], 0],
    [[null], 0],
    [[1], 1],
    [[1, 1, 2], 1],
  ] as const)('requires matching HN and death_place=1 without multiplying visits: %j', (places, expected) => {
    const { db, query } = fixture();
    try {
      db.exec('DELETE FROM death');
      for (const place of places) db.prepare('INSERT INTO death VALUES (?,?,?)').run('hn-d', place == null ? null : String(place), '2026-10-01');
      db.prepare('INSERT INTO death VALUES (?,?,?)').run('unrelated-hn', '1', '2026-10-01');
      const row = query();
      expect(row.emergency_death).toBe(expected);
      expect(row.death).toBe(expected);
      expect(row.total_er).toBe(7);
      expect(row.emergency).toBe(3);
      expect(row.emergency_los_2to4h).toBe(1);
    } finally { db.close(); }
  });
  it('applies the death-place requirement to Resuscitation and combined outcomes', () => {
    const { db, query } = fixture();
    try {
      db.exec("UPDATE er_regist SET er_dch_type='4' WHERE vn='a'");
      db.prepare('INSERT INTO death VALUES (?,?,?)').run('hn-a', '1', '2026-10-01');
      // A matching HN alone must not classify an Admit visit as Death.
      db.prepare('INSERT INTO death VALUES (?,?,?)').run('hn-g', '1', '2026-10-01');
      const row = query();
      expect(row.resus_death).toBe(1);
      expect(row.emergency_death).toBe(1);
      expect(row.death).toBe(2);
      expect(row.total_er).toBe(7);
    } finally { db.close(); }
  });
  it.each([
    ['08:14:59', 1],
    ['08:15:00', 1],
    ['08:15:01', 0],
    [null, 0],
  ] as const)('checks Emergency screening from 08:00:00 to %s against 15 minutes', (screenTime, expected) => {
    const { db } = fixture();
    try {
      db.prepare("UPDATE service_time SET service4=? WHERE vn='h'").run(screenTime);
      const row = db.prepare(buildSql('mysql')).get({ start_date: '2026-11-01', end_date: '2026-11-01' })!;
      expect(row.emergency).toBe(1);
      expect(row.emergency_screen).toBe(expected);
    } finally { db.close(); }
  });
  it('partitions duration buckets and includes missing duration in >4h', () => {
    const { db, query } = fixture();
    try {
      const row = query();
      expect(row.total_er).toBe(7);
      expect([row.resuscitation, row.emergency, row.critical_total]).toEqual([3, 3, 6]);
      expect([row.resus_los_within_2h, row.resus_los_2to4h, row.resus_los_over_4h]).toEqual([1, 1, 1]);
      expect([row.emergency_los_within_2h, row.emergency_los_2to4h, row.emergency_los_over_4h]).toEqual([1, 1, 1]);
      expect([row.resus_screen, row.emergency_screen]).toEqual([1, 2]);
      expect([row.admit, row.refer, row.discharge, row.death]).toEqual([1, 1, 3, 1]);
      expect(row.total_avg_los_hours).toBeCloseTo((120 + 240 + 121 + 241 + 60) / 5 / 60, 5);
    } finally { db.close(); }
  });
  it('applies shift boundaries without losing midnight and filters only ER', () => {
    const { db, query } = fixture();
    try {
      expect(query({ shift: 'night' }).total_er).toBe(2);
      expect(query({ shift: 'morning' }).total_er).toBe(4);
      expect(query({ shift: 'afternoon' }).total_er).toBe(1);
      expect(query({ erOnly: true }).total_er).toBe(6);
      expect(query({ shift: 'night', erOnly: true }).total_er).toBe(1);
    } finally { db.close(); }
  });
  it('returns all ER levels in monthly totals, including noncritical cases', () => {
    const { db } = fixture();
    try {
      const rows = db.prepare(buildMonthlySql('mysql')).all({ start_date: '2026-10-01', end_date: '2026-11-30' });
      expect(rows.map(row => ({ ...row }))).toEqual([
        { month: '2026-10', total_er: 7, resuscitation: 3, emergency: 3 },
        { month: '2026-11', total_er: 1, resuscitation: 0, emergency: 1 },
      ]);
    } finally { db.close(); }
  });
  it('truncates fractional minutes consistently at the 120-minute boundary', () => {
    const { db } = fixture();
    try {
      const row = db.prepare(buildSql('mysql')).get({ start_date: '2026-11-01', end_date: '2026-11-01' })!;
      expect(row.emergency_los_within_2h).toBe(1);
      expect(row.emergency_los_2to4h).toBe(0);
    } finally { db.close(); }
  });
});

describe('waiting LAB / X-ray queries', () => {
  it('averages each eligible visit once, excludes missing/negative times, and uses examined time for X-ray', () => {
    const { db } = fixture();
    try {
      // Adapt only MySQL date-function syntax for the in-memory SQLite fixture.
      db.function('DATE_ADD', (date, seconds) => date == null || seconds == null ? null
        : new Date(Date.parse(`${date}T00:00:00Z`) + Number(seconds) * 1000).toISOString().slice(0, 19).replace('T', ' '));
      db.function('TIMESTAMPDIFF', (unit, from, to) => from == null || to == null ? null
        : Math.trunc((Date.parse(String(to).replace(' ', 'T') + 'Z') - Date.parse(String(from).replace(' ', 'T') + 'Z')) / (unit === 'SECOND' ? 1000 : 60000)));
      db.exec(`CREATE TABLE lab_head(vn TEXT,order_date TEXT,order_time TEXT,report_date TEXT,report_time TEXT);
        CREATE TABLE xray_report(vn TEXT,order_datetime TEXT,request_date TEXT,request_time TEXT,examined_date TEXT,examined_time TEXT);
        INSERT INTO lab_head VALUES
          ('a','2026-10-01','08:00:00','2026-10-01','08:10:00'),
          ('a','2026-10-01','08:05:00','2026-10-01','08:20:00'),
          ('b','2026-10-01','08:00:00','2026-10-01','08:40:00'),
          ('e','2026-10-01','08:00:00',NULL,NULL),
          ('f','2026-10-01','08:00:00','2026-10-01','07:00:00'),
          ('g','2026-10-01','08:00:00','2026-10-01','23:00:00');
        INSERT INTO xray_report VALUES
          ('a','2026-10-01 08:00:00',NULL,NULL,'2026-10-01','08:10:00'),
          ('a','2026-10-01 08:05:00',NULL,NULL,'2026-10-01','08:20:00'),
          ('d',NULL,'2026-10-01','23:50:00','2026-10-02','00:20:00'),
          ('e','2026-10-01 08:00:00',NULL,NULL,NULL,NULL),
          ('f','2026-10-01 08:00:00',NULL,NULL,'2026-10-01','07:00:00'),
          ('g','2026-10-01 08:00:00',NULL,NULL,'2026-10-01','23:00:00');
        INSERT INTO er_regist SELECT * FROM er_regist WHERE vn='a';`);
      const query = buildWaitingSql('mysql')
        .replaceAll(' AS DATETIME)', ' AS TEXT)')
        .replaceAll('INTERVAL TIME_TO_SEC', 'TIME_TO_SEC')
        .replaceAll(' SECOND)', ')')
        .replaceAll('TIMESTAMPDIFF(MINUTE,', "TIMESTAMPDIFF('MINUTE',")
        .replaceAll('TIMESTAMPDIFF(SECOND,', "TIMESTAMPDIFF('SECOND',");
      const params = { start_date: '2026-10-01', end_date: '2026-10-31' };
      const row = db.prepare(query).get(params)!;
      // a: LAB 20 / X-ray 10, b: LAB 40, d: X-ray 30 (next day).
      expect(row.lab_avg_minutes).toBe(30);
      expect(row.xray_avg_minutes).toBe(20);
      // Exactly 3 hours stays in LAB's denominator; 3 hours + 1 second does not.
      db.exec("UPDATE lab_head SET report_time='11:00:00' WHERE vn='b'");
      db.exec("INSERT INTO lab_head VALUES ('c','2026-10-01','08:00:00','2026-10-01','11:00:01')");
      expect(db.prepare(query).get(params)!.lab_avg_minutes).toBe(100); // (20 + 180) / 2
      db.exec("UPDATE lab_head SET report_time='11:00:01' WHERE vn='b'");
      expect(db.prepare(query).get(params)!.lab_avg_minutes).toBe(20);
      expect(db.prepare(query).get(params)!.xray_avg_minutes).toBe(20);
      db.exec("UPDATE lab_head SET report_time='11:00:01' WHERE vn='a'");
      expect(db.prepare(query).get(params)!.lab_avg_minutes).toBeNull();
      db.exec('DELETE FROM lab_head; DELETE FROM xray_report;');
      const empty = db.prepare(query).get(params)!;
      expect(empty.lab_avg_minutes).toBeNull();
      expect(empty.xray_avg_minutes).toBeNull();
    } finally { db.close(); }
  });
  it.each(['mysql', 'postgresql'] as const)('uses per-visit LAB order-to-report and X-ray order-to-exam for %s', dialect => {
    const query = buildWaitingSql(dialect, { shift: 'night', erOnly: true });
    expect(query).toContain('FROM lab_head l');
    expect(query).toContain('GROUP BY l.vn');
    expect(query).toContain('FROM xray_report x');
    expect(query).toContain('GROUP BY x.vn');
    expect(query).toContain('x.order_datetime');
    expect(query).toContain('x.request_date');
    expect(query).toContain('x.examined_date');
    expect(query).toContain('x.examined_time');
    expect(query).not.toContain('confirm_read');
    expect(query).toContain('SELECT DISTINCT er.vn');
    expect(query).toContain('MIN(');
    expect(query).toContain('MAX(');
    expect(query).toContain('lab.report_time>=lab.order_time');
    expect(query).toContain('<=10800');
    expect(query).toContain('xr.exam_time>=xr.order_time');
    expect(query).toContain("IN ('1','2')");
    expect(query).not.toContain('<=60');
    expect(query).not.toContain('opdconfig');
  });
  const connection: Connection = { url: 'https://fixture.tunnel.hosxp.net/api/sql', token: 'fixture', hospital: 'fixture', dialect: 'mysql', expires: Date.now() + 60000 };
  it('preserves absent reports as null and binds filter dates', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ MessageCode: 200, data: [{ lab_avg_minutes: null, xray_avg_minutes: '35.5' }] }));
    vi.stubGlobal('fetch', fetch);
    expect(await loadWaiting(connection, '2026-10-01', '2026-10-31')).toEqual({ lab_avg_minutes: null, xray_avg_minutes: 35.5 });
    expect(JSON.parse(fetch.mock.calls[0]![1].body).params.start_date).toEqual({ value: '2026-10-01', value_type: 'date' });
  });
  it('rejects incomplete or negative results rather than displaying zero', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ MessageCode: 200, data: [{ lab_avg_minutes: -1, xray_avg_minutes: 0 }] })));
    await expect(loadWaiting(connection, '2026-10-01', '2026-10-31')).rejects.toThrow();
  });
});
