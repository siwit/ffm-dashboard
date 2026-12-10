<?php
declare(strict_types=1);

require dirname(__DIR__) . '/src/bootstrap.php';

use ErDashboard\Application;
use ErDashboard\BmsClient;
use ErDashboard\DashboardError;
use ErDashboard\Dates;
use ErDashboard\Queries;
use ErDashboard\Response;

set_error_handler(static function (int $severity, string $message, string $file, int $line): never {
    throw new ErrorException($message, 0, $severity, $file, $line);
});

function equal(mixed $expected, mixed $actual): void
{
    if ($expected !== $actual) {
        throw new RuntimeException('Expected ' . var_export($expected, true) . '; got ' . var_export($actual, true));
    }
}

function contains(string $needle, string $haystack): void
{
    if (!str_contains($haystack, $needle)) {
        throw new RuntimeException('Missing expected text: ' . $needle);
    }
}

function rejects(callable $action, int $status = 400): void
{
    try {
        $action();
    } catch (DashboardError $error) {
        equal($status, $error->status);
        return;
    }
    throw new RuntimeException('Expected DashboardError');
}

function wire(array $data, int $status = 200): array
{
    return ['status' => $status, 'body' => json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)];
}

function lookup(array $overrides = [], array $resultOverrides = []): array
{
    return wire(['MessageCode' => 200, 'result' => array_replace([
        'user_info' => array_replace(['bms_url' => 'https://fixture.tunnel.hosxp.net',
            'bms_session_code' => 'fixture-bearer-token', 'bms_database_type' => 'MariaDB',
            'location' => 'โรงพยาบาลทดสอบ'], $overrides), 'expired_second' => 3600,
    ], $resultOverrides)]);
}

function stats(array $overrides = []): array
{
    return wire(['MessageCode' => 200, 'data' => [array_replace(array_fill_keys(array_keys(Queries::METRICS), 0),
        ['total_er' => '5705', 'resuscitation' => '147', 'emergency' => '296',
         'resus_avg_los_hours' => '0.16', 'emergency_avg_los_hours' => null], $overrides)]]);
}

final class Fixture
{
    public array $state = [];
    public array $calls = [];
    public array $queue = [];
    public int $now = 1000;
    public int $rotations = 0;
    public Application $app;

    public function __construct()
    {
        $bms = new BmsClient(transport: function (string $method, string $url, array $headers, ?array $body): array {
            $this->calls[] = compact('method', 'url', 'headers', 'body');
            $response = array_shift($this->queue);
            if ($response instanceof Throwable) {
                throw $response;
            }
            if ($response === null) {
                throw new RuntimeException('Unexpected upstream request');
            }
            return $response;
        });
        $this->app = new Application($bms, $this->state, fn(): int => $this->now,
            function (): void { $this->rotations++; });
    }

    public function login(): Response
    {
        $this->queue[] = lookup();
        $response = $this->app->handle('POST', '/api/session', json: ['sessionId' => 'fixture-session-1234']);
        equal(200, $response->status);
        return $response;
    }
}

$tests = [];
$test = static function (string $name, callable $action) use (&$tests): void { $tests[$name] = $action; };

$test('Buddhist dates become bound Gregorian parameters', static function (): void {
    equal(['start_date' => ['value' => '2026-10-01', 'value_type' => 'date'],
        'end_date' => ['value' => '2026-10-31', 'value_type' => 'date']],
        Dates::params(Dates::toApi('01/10/2569'), Dates::toApi('31/10/2569')));
});
$test('Thai numerals and zero padding', static function (): void {
    equal('2026-10-01', Dates::toApi(' ๑/๑๐/๒๕๖๙ '));
    equal('01/02/2569', Dates::display(Dates::toApi('1/2/2569')));
});
$test('Gregorian leap year rules are preserved', static function (): void {
    equal('2024-02-29', Dates::toApi('29/02/2567'));
    equal('2000-02-29', Dates::toApi('29/02/2543'));
    foreach (['29/02/2569', '29/02/2643', '31/04/2569', '00/10/2569', '01/13/2569'] as $value) {
        rejects(static fn() => Dates::toApi($value));
    }
});
$test('Malformed dates and reversed ranges are rejected', static function (): void {
    foreach (['2026-10-01', '1/1/69', '', '01/01/0000'] as $value) {
        rejects(static fn() => Dates::toApi($value));
    }
    rejects(static fn() => Dates::params('2026-10-31', '2026-10-01'));
    rejects(static fn() => Dates::params('2026-02-30', '2026-03-01'));
    rejects(static fn() => Dates::params(null, null));
});
$test('Bangkok timestamp, midnight and Buddhist year rollover', static function (): void {
    equal('10/12/2569 18:08:51', Dates::timestamp('2026-12-10T11:08:51Z'));
    equal('01/01/2570 01:05:06', Dates::timestamp('2026-12-31T18:05:06Z'));
    equal('02/10/2569 00:00:00', Dates::timestamp('2026-10-01T17:00:00Z'));
});
$test('PHP renders 14 Thai cards without JavaScript or template source', static function (): void {
    $fixture = new Fixture();
    $response = $fixture->app->handle('GET', '/');
    equal(200, $response->status);
    equal(14, substr_count($response->body, 'data-metric="'));
    contains('ผู้ป่วยทั้งหมด (ER)', $response->body);
    contains('value="01/10/2569"', $response->body);
    foreach (['<script', '<?php', '???', '{{'] as $text) {
        equal(false, str_contains($response->body, $text));
    }
    equal([], $fixture->calls);
});
$test('Healthcheck does not allocate a session or call BMS', static function (): void {
    $fixture = new Fixture();
    equal(['ok' => true], json_decode($fixture->app->handle('GET', '/health')->body, true));
    equal([], $fixture->state);
    equal([], $fixture->calls);
});
$test('Source and configuration paths are not public routes', static function (): void {
    $fixture = new Fixture();
    foreach (['/.env', '/src/BmsClient.php', '/index.html.bak', '/Dockerfile', '/tests/run.php'] as $path) {
        equal(404, $fixture->app->handle('GET', $path)->status);
    }
});
$test('Web connect renders real response data and rotates session ID', static function (): void {
    $fixture = new Fixture();
    $fixture->app->handle('GET', '/');
    $fixture->queue = [lookup(), stats()];
    $response = $fixture->app->handle('POST', '/connect', form: ['csrf' => $fixture->state['csrf'], 'session_id' => 'fixture-session-1234']);
    equal(303, $response->status);
    equal('/', $response->headers['Location']);
    equal(1, $fixture->rotations);
    $page = $fixture->app->handle('GET', '/')->body;
    foreach (['โรงพยาบาลทดสอบ', '5,705', '0.16', 'ช่วงข้อมูล 01/10/2569 ถึง 31/10/2569', 'id="logout"'] as $text) {
        contains($text, $page);
    }
    equal(false, str_contains($page, 'id="connect"'));
    equal(false, str_contains($page, 'fixture-bearer-token'));
    equal(false, str_contains($page, 'fixture-session-1234'));
});
$test('URL session code is removed on failure as well as success', static function (): void {
    $fixture = new Fixture();
    $fixture->queue[] = new DashboardError('เชื่อมต่อ BMS ไม่สำเร็จ');
    $response = $fixture->app->handle('GET', '/', ['bms-session-id' => 'fixture-session-1234']);
    equal(303, $response->status);
    equal('/', $response->headers['Location']);
    $page = $fixture->app->handle('GET', '/')->body;
    contains('เชื่อมต่อ BMS ไม่สำเร็จ', $page);
    equal(false, str_contains($page, 'fixture-session-1234'));
});
$test('Session API exposes only status and hospital', static function (): void {
    $fixture = new Fixture();
    $response = $fixture->login();
    equal(['connected' => true, 'hospital' => 'โรงพยาบาลทดสอบ'], json_decode($response->body, true));
    equal(false, str_contains($response->body, 'fixture-bearer-token'));
    contains('Action=GET&code=fixture-session-1234', $fixture->calls[0]['url']);
});
$test('SQL is fixed and dates are sent as named parameters', static function (): void {
    $fixture = new Fixture();
    $fixture->login();
    $fixture->queue[] = stats();
    $response = $fixture->app->handle('GET', '/api/dashboard', ['start' => '2026-10-01', 'end' => '2026-10-31', 'sql' => 'DROP TABLE er_regist']);
    equal(200, $response->status);
    $data = json_decode($response->body, true);
    equal(5705, $data['values']['total_er']);
    equal(null, $data['values']['emergency_avg_los_hours']);
    $sent = $fixture->calls[1];
    equal(['Authorization: Bearer fixture-bearer-token'], $sent['headers']);
    equal(['value' => '2026-10-01', 'value_type' => 'date'], $sent['body']['params']['start_date']);
    equal(false, str_contains($sent['body']['sql'], 'DROP'));
    equal(false, str_contains($response->body, 'fixture-bearer-token'));
});
$test('Invalid date keeps old card values and old data period', static function (): void {
    $fixture = new Fixture();
    $fixture->login();
    $fixture->queue[] = stats();
    $fixture->app->handle('POST', '/dashboard', form: ['csrf' => $fixture->state['csrf'], 'start' => '๑/๑๐/๒๕๖๙', 'end' => '31/10/2569']);
    $calls = count($fixture->calls);
    $fixture->app->handle('POST', '/dashboard', form: ['csrf' => $fixture->state['csrf'], 'start' => '31/02/2569', 'end' => '31/10/2569']);
    $page = $fixture->app->handle('GET', '/')->body;
    foreach (['วันที่ไม่มีอยู่จริง', '5,705', 'ช่วงข้อมูล 01/10/2569 ถึง 31/10/2569'] as $text) {
        contains($text, $page);
    }
    equal($calls, count($fixture->calls));
});
$test('CSRF and cross-origin mutations are rejected before calling BMS', static function (): void {
    $fixture = new Fixture();
    foreach (['', 'invalid', 'ทดสอบ'] as $csrf) {
        equal(400, $fixture->app->handle('POST', '/connect', form: ['csrf' => $csrf, 'session_id' => 'fixture-session-1234'])->status);
    }
    equal(403, $fixture->app->handle('POST', '/api/session', json: ['sessionId' => 'fixture-session-1234'],
        headers: ['origin' => 'https://other.example', 'host' => 'localhost'])->status);
    equal(403, $fixture->app->handle('DELETE', '/api/session', headers: ['sec-fetch-site' => 'cross-site'])->status);
    equal([], $fixture->calls);
});
$test('Expiry blocks queries even when the cookie remains', static function (): void {
    $fixture = new Fixture();
    $fixture->login();
    $fixture->now += 3601;
    equal(401, $fixture->app->handle('GET', '/api/dashboard', ['start' => '2026-10-01', 'end' => '2026-10-31'])->status);
    equal(1, count($fixture->calls));
    equal(false, json_decode($fixture->app->handle('GET', '/api/session')->body, true)['connected']);
});
$test('Logout clears native session data and requests cookie deletion', static function (): void {
    $fixture = new Fixture();
    $fixture->login();
    equal(303, $fixture->app->handle('POST', '/disconnect', form: ['csrf' => $fixture->state['csrf']])->status);
    equal([], $fixture->state);
    equal(true, $fixture->app->deleteCookie);
});
$test('Upstream HTTP 501 invalidates authentication', static function (): void {
    $fixture = new Fixture();
    $fixture->login();
    $fixture->queue[] = wire([], 501);
    equal(401, $fixture->app->handle('GET', '/api/dashboard', ['start' => '2026-10-01', 'end' => '2026-10-31'])->status);
    equal(null, $fixture->state['connection']);
});
$test('SQL MessageCode 500 keeps valid authentication and hides upstream details', static function (): void {
    $fixture = new Fixture();
    $fixture->login();
    $fixture->queue[] = wire(['MessageCode' => 500, 'Message' => 'private SQL details']);
    $response = $fixture->app->handle('GET', '/api/dashboard', ['start' => '2026-10-01', 'end' => '2026-10-31']);
    equal(502, $response->status);
    equal(true, $fixture->state['connection'] !== null);
    equal(false, str_contains($response->body, 'private SQL details'));
});
$test('Session lookup MessageCode 500 means expired session', static function (): void {
    $fixture = new Fixture();
    $fixture->queue[] = wire(['MessageCode' => 500]);
    equal(401, $fixture->app->handle('POST', '/api/session', json: ['sessionId' => 'fixture-session-1234'])->status);
});
$test('Malformed JSON, event streams and invalid aggregates never become zero data', static function (): void {
    $fixture = new Fixture();
    $fixture->login();
    $cases = [wire(['MessageCode' => 200, 'data' => []]), stats(['total_er' => 'NaN']),
        stats(['total_er' => null]), stats(['total_er' => -1]),
        ['status' => 200, 'body' => "event: ping\ndata: {}\n\n"]];
    foreach ($cases as $case) {
        $fixture->queue[] = $case;
        equal(502, $fixture->app->handle('GET', '/api/dashboard', ['start' => '2026-10-01', 'end' => '2026-10-31'])->status);
    }
});
$test('Endpoint allowlist rejects local hosts and upstream redirects', static function (): void {
    $client = new BmsClient();
    foreach (['http://fixture.tunnel.hosxp.net', 'https://localhost', 'https://127.0.0.1',
        'https://fixture.tunnel.hosxp.net.evil.example', 'https://user:pass@fixture.tunnel.hosxp.net'] as $url) {
        rejects(static fn() => $client->endpoint($url), 502);
    }
    $fixture = new Fixture();
    $fixture->queue[] = wire([], 302);
    equal(502, $fixture->app->handle('POST', '/api/session', json: ['sessionId' => 'fixture-session-1234'])->status);
});
$test('Hospital names and submitted date values are escaped as HTML', static function (): void {
    $fixture = new Fixture();
    $fixture->queue = [lookup(['location' => '<script>alert("test")</script>']), stats()];
    $fixture->app->handle('GET', '/');
    $fixture->app->handle('POST', '/connect', form: ['csrf' => $fixture->state['csrf'], 'session_id' => 'fixture-session-1234']);
    $page = $fixture->app->handle('GET', '/')->body;
    equal(false, str_contains($page, '<script>'));
    contains('&lt;script&gt;', $page);
});
$test('Empty dataset shows zero counts and unknown averages', static function (): void {
    $fixture = new Fixture();
    $fixture->login();
    $values = [];
    foreach (Queries::METRICS as $key => $label) {
        $values[$key] = str_contains($key, 'hours') ? null : 0;
    }
    $fixture->queue[] = stats($values);
    $fixture->app->handle('POST', '/dashboard', form: ['csrf' => $fixture->state['csrf'], 'start' => '01/10/2569', 'end' => '31/10/2569']);
    $page = $fixture->app->handle('GET', '/')->body;
    contains('ไม่พบรายการในช่วงวันที่นี้', $page);
    contains('class="value">0</div>', $page);
    contains('class="value">—</div>', $page);
});
$test('Fallback key and database detection follow the BMS guide', static function (): void {
    $fixture = new Fixture();
    $fixture->queue = [lookup(['bms_session_code' => '', 'bms_database_type' => ''], ['key_value' => 'fixture-fallback-token']),
        wire(['MessageCode' => 200, 'data' => [['version' => 'PostgreSQL 16']]])];
    equal(200, $fixture->app->handle('POST', '/api/session', json: ['sessionId' => 'fixture-session-1234'])->status);
    equal('postgresql', $fixture->state['connection']['database_type']);
    equal(['Authorization: Bearer fixture-fallback-token'], $fixture->calls[1]['headers']);
    equal('SELECT VERSION() AS version', $fixture->calls[1]['body']['sql']);
});
$test('SQL aliases, thresholds and named parameters match for both dialects', static function (): void {
    foreach (['MySQL', 'MariaDB', 'PostgreSQL'] as $dialect) {
        $sql = Queries::build($dialect);
        foreach (Queries::METRICS as $key => $label) {
            contains(' AS ' . $key, $sql);
        }
        foreach (['d2d<=240', 'los<=7200', 'los>14400', 'vstdate BETWEEN :start_date AND :end_date'] as $text) {
            contains($text, $sql);
        }
    }
});
$test('SQL boundary cases, NULL, negative times and inclusive date range', static function (): void {
    $db = new PDO('sqlite::memory:');
    $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $db->sqliteCreateFunction('TIMESTAMPDIFF', static fn($unit, $start, $end) => $start === null || $end === null ? null : strtotime($end) - strtotime($start), 3);
    $db->exec('CREATE TABLE er_regist (er_emergency_level_id INTEGER, er_dch_type INTEGER, enter_er_time TEXT, finish_time TEXT, doctor_tx_time TEXT, vstdate TEXT)');
    $insert = $db->prepare('INSERT INTO er_regist VALUES (?,?,?,?,?,?)');
    $base = new DateTimeImmutable('2026-10-01T10:00:00Z');
    $cases = [[1,3,7199,239,'2026-10-01'], [1,2,7200,240,'2026-10-31'],
        [1,1,7201,241,'2026-10-15'], [1,3,14400,null,'2026-10-15'], [1,2,14401,240,'2026-10-15'],
        [1,null,null,null,'2026-10-15'], [1,null,-60,-1,'2026-10-15'],
        [2,3,7200,null,'2026-10-15'], [2,2,14400,null,'2026-10-15'], [2,1,14401,null,'2026-10-15'],
        [3,1,3600,null,'2026-10-15'], [1,3,100,1,'2026-09-30'], [1,3,100,1,'2026-11-01']];
    foreach ($cases as [$level, $dch, $los, $d2d, $day]) {
        $finish = $los === null ? null : $base->modify("$los seconds")->format('c');
        $doctor = $d2d === null ? null : $base->modify("$d2d seconds")->format('c');
        $insert->execute([$level, $dch, $base->format('c'), $finish, $doctor, $day]);
    }
    // SQLite shim executes the migrated SQL; live database dialect acceptance is separate.
    $sql = str_replace('TIMESTAMPDIFF(SECOND,', "TIMESTAMPDIFF('SECOND',", Queries::build('MySQL'));
    $statement = $db->prepare($sql);
    $statement->execute(['start_date' => '2026-10-01', 'end_date' => '2026-10-31']);
    $result = $statement->fetch(PDO::FETCH_ASSOC);
    $expected = ['total_er' => 11, 'resuscitation' => 7, 'emergency' => 3,
        'resus_treatment_within_4min' => 4, 'resus_los_within_2h' => 3, 'resus_los_over_4h' => 1,
        'resus_avg_los_hours' => 2.33, 'emergency_los_within_2h' => 1, 'emergency_los_over_4h' => 1,
        'emergency_avg_los_hours' => 3.33, 'admit' => 3, 'refer' => 3, 'discharge' => 3, 'total_avg_los_hours' => 2.50];
    foreach ($expected as $key => $value) {
        equal((float) $value, (float) $result[$key]);
    }
});
$test('Docker uses PHP-FPM and Nginx on port 80', static function (): void {
    $root = dirname(__DIR__);
    $dockerfile = file_get_contents($root . '/Dockerfile');
    contains('FROM php:', $dockerfile);
    contains('EXPOSE 80', $dockerfile);
    contains('nginx', $dockerfile);
    contains('listen 80;', file_get_contents($root . '/docker/nginx.conf'));
    contains(':80', file_get_contents($root . '/compose.yaml'));
    equal(false, is_file($root . '/app.py'));
    equal(false, is_file($root . '/package.json'));
});

$failed = 0;
foreach ($tests as $name => $action) {
    try {
        $action();
        echo "PASS: $name\n";
    } catch (Throwable $error) {
        $failed++;
        fwrite(STDERR, "FAIL: $name\n" . $error->getMessage() . "\n");
    }
}
echo count($tests) . ' tests, ' . $failed . " failures\n";
exit($failed === 0 ? 0 : 1);
