/// <reference types="node" />
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildSql, buildDeathSql, buildMonthlySql, buildWaitingSql, type Filters } from '../src/dashboard';

describe('PostgreSQL execution with HOSxP character fields', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`CREATE TABLE er_regist(vn varchar(13),er_emergency_level_id char(1),er_dch_type char(1));
      CREATE TABLE ovst(vn varchar(13),hn varchar(9),vstdate date,vsttime time,main_dep char(3));
      CREATE TABLE service_time(vn varchar(13),service3 time,service4 time,service5 time,service12 time,service11 time);
      CREATE TABLE death(hn varchar(9),death_place char(1),death_date date);
      CREATE TABLE kskdepartment(depcode char(3),department varchar(100));
      CREATE TABLE lab_head(vn varchar(13),order_date date,order_time time,report_date date,report_time time);
      CREATE TABLE xray_report(vn varchar(13),order_datetime timestamp,request_date date,request_time time,examined_date date,examined_time time);
      INSERT INTO kskdepartment VALUES ('ER','อุบัติเหตุฉุกเฉิน');
      INSERT INTO er_regist VALUES ('a','1','4'),('b','2','4'),('c','2','1');
      INSERT INTO ovst VALUES ('a','hn-a','2026-12-01','00:00:00','ER'),('b','hn-b','2026-12-01','08:00:00','ER'),('c','hn-c','2026-12-01','16:00:00','ER');
      INSERT INTO service_time VALUES ('a','23:00:00','23:04:00','24:00:00',NULL,NULL),('b','08:00:00','08:15:00',NULL,'10:01:00',NULL);
      INSERT INTO death VALUES ('hn-a','1','2026-12-01'),('hn-a','1','2026-12-01'),('hn-b','1','2026-12-02');
      INSERT INTO lab_head VALUES
        ('a','2026-12-01','08:00:00','2026-12-01','11:00:00'),
        ('b','2026-12-01','08:00:00','2026-12-01','11:00:01'),
        ('c','2026-12-01','23:50:00','2026-12-02','00:10:00');
      INSERT INTO xray_report VALUES
        ('a',NULL,'2026-12-01','23:50:00','2026-12-02','00:20:00'),
        ('b','2026-12-01 08:00:00',NULL,NULL,'2026-12-01','08:10:00');`);
  }, 30000);
  afterAll(async () => { await db?.close(); });

  async function query(builder: (dialect: 'postgresql', filters?: Filters) => string, filters: Filters = {}) {
    const sql = builder('postgresql', filters).replaceAll(':start_date', '$1').replaceAll(':end_date', '$2');
    return (await db.query<Record<string, unknown>>(sql, ['2026-12-01', '2026-12-01'])).rows[0]!;
  }
  it('executes summary SQL with character level/disposition fields and preserves missing Death', async () => {
    const row = await query(buildSql);
    expect(Number(row.total_er)).toBe(3);
    expect(Number(row.resus_screen)).toBe(1);
    expect(Number(row.emergency_screen)).toBe(1);
    expect(Number(row.resus_los_within_2h)).toBe(1);
    expect(Number(row.emergency_los_2to4h)).toBe(1);
    expect(Number(row.emergency_los_over_4h)).toBe(1);
    expect(row.death).toBeNull();
  });
  it('executes death_place char(1) comparison and does not reuse another date or duplicate death row', async () => {
    const row = await query(buildDeathSql);
    expect(Number(row.death)).toBe(1);
    expect(Number(row.resus_death)).toBe(1);
    expect(Number(row.emergency_death)).toBe(0);
  });
  it('executes monthly SQL with department regexp and shift filters', async () => {
    const row = await query(buildMonthlySql, { erOnly: true, shift: 'morning' });
    expect(row.month).toBe('2026-12');
    expect(Number(row.total_er)).toBe(1);
    expect(Number(row.emergency)).toBe(1);
  });
  it('executes date/time arithmetic, LAB 3-hour cutoff, and X-ray examined time', async () => {
    const row = await query(buildWaitingSql);
    expect(Number(row.lab_avg_minutes)).toBe(100); // (180 + 20) / 2; 180:01 excluded
    expect(Number(row.xray_avg_minutes)).toBe(20); // (30 + 10) / 2
  });
  it('also executes when a hospital stores level/disposition/place as integer fields', async () => {
    await db.exec(`ALTER TABLE er_regist ALTER COLUMN er_emergency_level_id TYPE integer USING TRIM(er_emergency_level_id)::integer;
      ALTER TABLE er_regist ALTER COLUMN er_dch_type TYPE integer USING TRIM(er_dch_type)::integer;
      ALTER TABLE death ALTER COLUMN death_place TYPE integer USING TRIM(death_place)::integer;`);
    expect(Number((await query(buildSql)).total_er)).toBe(3);
    expect(Number((await query(buildDeathSql)).death)).toBe(1);
    expect(Number((await query(buildMonthlySql)).emergency)).toBe(2);
    expect(Number((await query(buildWaitingSql)).lab_avg_minutes)).toBe(100);
  });
});
