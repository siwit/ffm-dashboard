<?php
declare(strict_types=1);

namespace ErDashboard;

final class Dates
{
    public static function toApi(string $value): string
    {
        $value = strtr(trim($value), array_combine(
            ['๐', '๑', '๒', '๓', '๔', '๕', '๖', '๗', '๘', '๙'], range(0, 9)
        ));
        if (!preg_match('~^([0-9]{1,2})/([0-9]{1,2})/([0-9]{4})$~D', $value, $parts)) {
            throw new DashboardError('กรอกวันที่เป็น วว/ดด/พ.ศ. เช่น 01/10/2569', 400);
        }
        [, $day, $month, $year] = array_map('intval', $parts);
        $year -= 543;
        if ($year < 1 || $year > 9999 || !checkdate($month, $day, $year)) {
            throw new DashboardError('วันที่ไม่มีอยู่จริง กรุณาตรวจสอบวัน เดือน และปี พ.ศ.', 400);
        }
        return sprintf('%04d-%02d-%02d', $year, $month, $day);
    }

    public static function validIso(mixed $value): bool
    {
        return is_string($value) && preg_match('/^([0-9]{4})-([0-9]{2})-([0-9]{2})$/D', $value, $parts)
            && (int) $parts[1] >= 1 && checkdate((int) $parts[2], (int) $parts[3], (int) $parts[1]);
    }

    public static function params(mixed $start, mixed $end): array
    {
        if (!self::validIso($start) || !self::validIso($end) || $start > $end) {
            throw new DashboardError('ช่วงวันที่ไม่ถูกต้อง วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด', 400);
        }
        return [
            'start_date' => ['value' => $start, 'value_type' => 'date'],
            'end_date' => ['value' => $end, 'value_type' => 'date'],
        ];
    }

    public static function display(string $value): string
    {
        if (!self::validIso($value)) {
            throw new DashboardError('รูปแบบวันที่จากระบบไม่ถูกต้อง');
        }
        [$year, $month, $day] = array_map('intval', explode('-', $value));
        return sprintf('%02d/%02d/%04d', $day, $month, $year + 543);
    }

    public static function timestamp(string $value): string
    {
        try {
            if (!preg_match('/(?:Z|[+-][0-9]{2}:[0-9]{2})$/D', $value)) {
                throw new \Exception();
            }
            $local = (new \DateTimeImmutable($value))->setTimezone(new \DateTimeZone('Asia/Bangkok'));
        } catch (\Exception) {
            throw new DashboardError('เวลาอัปเดตจากระบบไม่ถูกต้อง');
        }
        return self::display($local->format('Y-m-d')) . ' ' . $local->format('H:i:s');
    }
}
