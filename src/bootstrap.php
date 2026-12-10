<?php
declare(strict_types=1);

require_once __DIR__ . '/DashboardError.php';
require_once __DIR__ . '/Dates.php';
require_once __DIR__ . '/Queries.php';
require_once __DIR__ . '/BmsClient.php';
require_once __DIR__ . '/Application.php';

function dashboard_config(): array
{
    $file = dirname(__DIR__) . '/.env';
    $local = is_file($file) ? (parse_ini_file($file, false, INI_SCANNER_RAW) ?: []) : [];
    $read = static function (string $name, string $default) use ($local): string {
        $value = getenv($name);
        return $value !== false ? $value : (string) ($local[$name] ?? $default);
    };
    return [
        'secure_cookie' => $read('COOKIE_SECURE', 'false') === 'true',
        'allowed_hosts' => $read('BMS_ALLOWED_HOSTS', '.tunnel.hosxp.net'),
        'connect_timeout' => max(1, (int) $read('BMS_CONNECT_TIMEOUT', '10')),
        'read_timeout' => max(1, (int) $read('BMS_READ_TIMEOUT', '65')),
        'session_path' => $read('SESSION_SAVE_PATH', sys_get_temp_dir() . '/er-dashboard-sessions'),
    ];
}
