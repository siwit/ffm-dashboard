<?php
declare(strict_types=1);

use ErDashboard\Application;
use ErDashboard\BmsClient;

require dirname(__DIR__) . '/src/bootstrap.php';

header('Cache-Control: no-store');
header('Referrer-Policy: no-referrer');
header('X-Content-Type-Options: nosniff');
header("Content-Security-Policy: default-src 'self'; script-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");

$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

// PHP's development server uses the same explicit static allowlist as Nginx.
if (PHP_SAPI === 'cli-server' && $method === 'GET' && $path === '/assets/style.css') {
    header('Content-Type: text/css; charset=utf-8');
    readfile(__DIR__ . '/assets/style.css');
    return;
}

try {
    if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 4096) {
        http_response_code(413);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode(['error' => 'คำขอมีขนาดเกินกำหนด'], JSON_UNESCAPED_UNICODE);
        return;
    }
    $config = dashboard_config();
    $health = $method === 'GET' && $path === '/health';
    if (!$health) {
        $directory = $config['session_path'];
        if (!is_dir($directory) && !mkdir($directory, 0700, true) && !is_dir($directory)) {
            throw new RuntimeException('Session storage unavailable');
        }
        ini_set('session.use_strict_mode', '1');
        ini_set('session.use_only_cookies', '1');
        ini_set('session.use_trans_sid', '0');
        ini_set('session.gc_maxlifetime', '604800');
        session_save_path($directory);
        session_name('er_session');
        session_set_cookie_params(['lifetime' => 604800, 'path' => '/',
            'secure' => $config['secure_cookie'], 'httponly' => true, 'samesite' => 'Lax']);
        if (!session_start()) {
            throw new RuntimeException('Session start failed');
        }
        $state =& $_SESSION;
    } else {
        $state = [];
    }
    $bms = new BmsClient($config['allowed_hosts'], $config['connect_timeout'], $config['read_timeout']);
    $application = new Application($bms, $state, regenerate: static function (): void {
        if (session_status() === PHP_SESSION_ACTIVE && !session_regenerate_id(true)) {
            throw new RuntimeException('Session rotation failed');
        }
    });
    $json = null;
    if (str_starts_with(strtolower($_SERVER['CONTENT_TYPE'] ?? ''), 'application/json')) {
        $body = file_get_contents('php://input', false, null, 0, 4097);
        if (strlen($body) > 4096) {
            http_response_code(413);
            header('Content-Type: application/json; charset=utf-8');
            echo json_encode(['error' => 'คำขอมีขนาดเกินกำหนด'], JSON_UNESCAPED_UNICODE);
            return;
        }
        $json = json_decode($body, true);
    }
    $headers = ['host' => $_SERVER['HTTP_HOST'] ?? ''];
    foreach (['origin' => 'HTTP_ORIGIN', 'sec-fetch-site' => 'HTTP_SEC_FETCH_SITE'] as $name => $key) {
        if (isset($_SERVER[$key])) {
            $headers[$name] = $_SERVER[$key];
        }
    }
    $response = $application->handle($method, $path, $_GET, $_POST, $json, $headers);
    if ($application->deleteCookie && session_status() === PHP_SESSION_ACTIVE) {
        session_destroy();
        setcookie('er_session', '', ['expires' => time() - 3600, 'path' => '/',
            'secure' => $config['secure_cookie'], 'httponly' => true, 'samesite' => 'Lax']);
    } elseif (session_status() === PHP_SESSION_ACTIVE) {
        session_write_close();
    }
    http_response_code($response->status);
    foreach ($response->headers as $name => $value) {
        header($name . ': ' . $value);
    }
    echo $response->body;
} catch (Throwable) {
    // Do not log exception details, request URLs, upstream credentials or SQL.
    error_log('ER Dashboard: internal request failure');
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['error' => 'ไม่สามารถประมวลผลคำขอได้'], JSON_UNESCAPED_UNICODE);
}
