<?php
declare(strict_types=1);

// Smoke-test an already running Nginx + PHP instance. Never calls real BMS.
$base = rtrim($argv[1] ?? 'http://127.0.0.1', '/');
$curl = curl_init();
curl_setopt_array($curl, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HEADER => true,
    CURLOPT_COOKIEFILE => '', CURLOPT_FOLLOWLOCATION => false, CURLOPT_TIMEOUT => 10]);
$request = static function (string $path, string $method = 'GET', ?string $body = null, array $headers = []) use ($base, $curl): array {
    curl_setopt_array($curl, [CURLOPT_URL => $base . $path, CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_POSTFIELDS => $body ?? '', CURLOPT_HTTPHEADER => $headers]);
    $raw = curl_exec($curl);
    if ($raw === false) {
        throw new RuntimeException('HTTP smoke request failed: ' . curl_error($curl));
    }
    $length = (int) curl_getinfo($curl, CURLINFO_HEADER_SIZE);
    return ['status' => (int) curl_getinfo($curl, CURLINFO_HTTP_CODE),
        'headers' => substr($raw, 0, $length), 'body' => substr($raw, $length)];
};
$check = static function (bool $condition, string $message): void {
    if (!$condition) {
        throw new RuntimeException($message);
    }
};
try {
    $health = $request('/health');
    $check($health['status'] === 200 && json_decode($health['body'], true) === ['ok' => true], 'Healthcheck failed');
    $check(!str_contains(strtolower($health['headers']), 'set-cookie:'), 'Healthcheck must not allocate sessions');
    $page = $request('/');
    $check($page['status'] === 200 && substr_count($page['body'], 'data-metric="') === 14, 'Expected 14 server-rendered cards');
    $check(str_contains($page['body'], 'ผู้ป่วยทั้งหมด (ER)') && str_contains($page['body'], '01/10/2569'), 'Thai labels or Buddhist dates missing');
    $check(!str_contains($page['body'], '<?php') && !str_contains($page['body'], '{{'), 'Template source was exposed');
    $check(str_contains(strtolower($page['headers']), 'httponly') && str_contains(strtolower($page['headers']), 'samesite=lax'), 'Cookie protections missing');
    $check(str_contains(strtolower($page['headers']), 'charset=utf-8'), 'UTF-8 response missing');
    $check($request('/assets/style.css')['status'] === 200, 'Stylesheet unavailable');
    foreach (['/.env', '/src/BmsClient.php', '/docker/nginx.conf', '/tests/run.php', '/Dockerfile'] as $path) {
        $check($request($path)['status'] === 404, 'Private file exposed: ' . $path);
    }
    $check($request('/api/dashboard?start=2026-10-01&end=2026-10-31')['status'] === 401, 'Unauthenticated query accepted');
    $badJson = $request('/api/session', 'POST', '{', ['Content-Type: application/json']);
    $check($badJson['status'] === 400, 'Malformed JSON accepted');
    $check($request('/connect', 'POST', 'csrf=invalid&session_id=invalid', ['Content-Type: application/x-www-form-urlencoded'])['status'] === 400, 'Invalid CSRF accepted');
    $redirect = $request('/?bms-session-id=invalid!');
    $check($redirect['status'] === 303 && preg_match('~^Location: /\r?$~mi', $redirect['headers']) === 1, 'Session URL not cleaned');
    $check($request('/api/session', 'DELETE')['status'] === 200, 'Logout failed');
    $tooLarge = $request('/api/session', 'POST', str_repeat('x', 5000), ['Content-Type: application/json']);
    $check($tooLarge['status'] === 413, 'Request size limit missing');
    echo "PASS: Nginx/PHP HTTP smoke test at $base (health, native cookie, 14 cards, Thai dates, protected files, auth, CSRF, redirect, body limit)\n";
} finally {
    curl_close($curl);
}
