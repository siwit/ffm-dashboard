<?php
declare(strict_types=1);

namespace ErDashboard;

final class Queries
{
    public const METRICS = [
        'total_er' => 'ผู้ป่วยทั้งหมด (ER)',
        'resuscitation' => 'Resuscitation',
        'emergency' => 'Emergency',
        'resus_treatment_within_4min' => 'Resus ได้รับการรักษาภายใน 4 นาที',
        'resus_los_within_2h' => 'Resus อยู่ ER ไม่เกิน 2 ชม.',
        'resus_los_over_4h' => 'Resus อยู่ ER มากกว่า 4 ชม.',
        'resus_avg_los_hours' => 'Resus ระยะเวลาเฉลี่ย (ชม.)',
        'emergency_los_within_2h' => 'Emergency อยู่ ER ไม่เกิน 2 ชม.',
        'emergency_los_over_4h' => 'Emergency อยู่ ER มากกว่า 4 ชม.',
        'emergency_avg_los_hours' => 'Emergency ระยะเวลาเฉลี่ย (ชม.)',
        'admit' => 'รับไว้รักษาต่อ (Admit)',
        'refer' => 'ส่งต่อ (Refer)',
        'discharge' => 'จำหน่ายกลับบ้าน (D/C)',
        'total_avg_los_hours' => 'ระยะเวลาอยู่ ER เฉลี่ยรวม (ชม.)',
    ];

    public static function dialect(mixed $type): string
    {
        $type = is_string($type) ? strtolower($type) : '';
        if (str_contains($type, 'postgres')) {
            return 'postgresql';
        }
        if (str_contains($type, 'mysql') || str_contains($type, 'maria')) {
            return 'mysql';
        }
        throw new DashboardError('ไม่รองรับชนิดฐานข้อมูลนี้');
    }

    public static function build(string $type): string
    {
        $pg = self::dialect($type) === 'postgresql';
        $count = static fn(string $condition): string => "COALESCE(SUM(CASE WHEN $condition THEN 1 ELSE 0 END),0)";
        $average = static function (string $column) use ($pg): string {
            $expression = "AVG($column) / 3600";
            return 'ROUND(' . ($pg ? "CAST($expression AS NUMERIC)" : $expression) . ',2)';
        };
        $seconds = static fn(string $end): string => $pg
            ? "TRUNC(EXTRACT(EPOCH FROM ($end-enter_er_time)))"
            : "TIMESTAMPDIFF(SECOND,enter_er_time,$end)";
        $expressions = [
            'COUNT(*)', $count('level=1'), $count('level=2'),
            $count('level=1 AND d2d<=240'), $count('level=1 AND los<=7200'),
            $count('level=1 AND los>14400'), $average('CASE WHEN level=1 THEN los END'),
            $count('level=2 AND los<=7200'), $count('level=2 AND los>14400'),
            $average('CASE WHEN level=2 THEN los END'),
            $count('dch=3'), $count('dch=2'), $count('dch=1'), $average('los'),
        ];
        $columns = array_map(static fn(string $expression, string $key): string => "$expression AS $key",
            $expressions, array_keys(self::METRICS));
        return 'SELECT ' . implode(', ', $columns)
            . ' FROM (SELECT er_emergency_level_id AS level, er_dch_type AS dch, '
            . $seconds('finish_time') . ' AS los, ' . $seconds('doctor_tx_time')
            . ' AS d2d FROM er_regist WHERE vstdate BETWEEN :start_date AND :end_date) t';
    }
}
