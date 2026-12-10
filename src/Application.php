<?php
declare(strict_types=1);

namespace ErDashboard;

final class Response
{
    public function __construct(public int $status, public string $body, public array $headers = []) {}
}

final class Application
{
    private array $state;
    private \Closure $clock;
    private \Closure $regenerate;
    public bool $deleteCookie = false;

    public function __construct(private BmsClient $bms, array &$state, ?callable $clock = null, ?callable $regenerate = null)
    {
        $this->state =& $state;
        $this->clock = $clock === null ? static fn(): int => time() : \Closure::fromCallable($clock);
        $this->regenerate = $regenerate === null ? static fn() => null : \Closure::fromCallable($regenerate);
    }

    private function initialize(): void
    {
        if (isset($this->state['expires']) && $this->state['expires'] <= ($this->clock)()) {
            $this->state = [];
            ($this->regenerate)();
        }
        if (!isset($this->state['csrf'])) {
            $this->state = ['csrf' => bin2hex(random_bytes(32)), 'expires' => ($this->clock)() + 900,
                'connection' => null, 'dashboard' => null, 'start_display' => '01/10/2569',
                'end_display' => '31/10/2569', 'message' => '', 'error' => false];
        }
    }

    private function csrf(array $form): void
    {
        $value = $form['csrf'] ?? '';
        if (!is_string($value) || !hash_equals($this->state['csrf'], $value)) {
            throw new DashboardError('แบบฟอร์มหมดอายุ กรุณาเปิดหน้าใหม่แล้วลองอีกครั้ง', 400);
        }
    }

    private function requireConnection(): array
    {
        if (!$this->state['connection']) {
            throw new DashboardError('กรุณาเชื่อมต่อ BMS Session ใหม่', 401);
        }
        return $this->state['connection'];
    }

    private function clearCredentials(): void
    {
        $this->state['connection'] = null;
        $this->state['dashboard'] = null;
        $this->state['expires'] = ($this->clock)() + 900;
    }

    private function connect(mixed $code): void
    {
        $connection = $this->bms->connect($code);
        ($this->regenerate)();
        $this->state = [];
        $this->initialize();
        $this->state['connection'] = $connection;
        $this->state['expires'] = ($this->clock)() + min(604800, $connection['expiry_seconds']);
    }

    private function load(string $start, string $end): array
    {
        try {
            $result = $this->bms->dashboard($this->requireConnection(), $start, $end);
        } catch (DashboardError $error) {
            if ($error->status === 401) {
                $this->clearCredentials();
            }
            throw $error;
        }
        $this->state['dashboard'] = $result;
        $this->state['start_display'] = Dates::display($start);
        $this->state['end_display'] = Dates::display($end);
        $this->state['message'] = $result['values']['total_er'] === 0
            ? 'ไม่พบรายการในช่วงวันที่นี้' : 'เชื่อมต่อแล้ว • โหลดข้อมูลสำเร็จ';
        $this->state['error'] = false;
        return $result;
    }

    private function page(?string $message = null, bool $isError = false, int $status = 200): Response
    {
        $dashboard = $this->state['dashboard'];
        $connected = $this->state['connection'] !== null;
        $cards = [];
        foreach (Queries::METRICS as $key => $label) {
            $value = $dashboard['values'][$key] ?? null;
            $hours = str_contains($key, 'hours');
            $cards[] = ['key' => $key, 'label' => $label,
                'value' => $value === null ? '—' : number_format($value, $hours ? 2 : 0, '.', ','),
                'unit' => $hours ? 'ชั่วโมง' : 'รายการ',
                'group' => str_starts_with($key, 'resus') ? 'resus' : (str_starts_with($key, 'emergency') ? 'emergency' : '')];
        }
        if ($message === null) {
            $message = $this->state['message'] ?: ($connected ? 'เชื่อมต่อแล้ว • เลือกช่วงวันที่และกดแสดงข้อมูล' : 'ยังไม่เชื่อมต่อ');
            $isError = $this->state['error'];
        }
        $context = ['connected' => $connected, 'hospital' => $this->state['connection']['hospital'] ?? '',
            'csrf' => $this->state['csrf'], 'start' => $this->state['start_display'], 'end' => $this->state['end_display'],
            'cards' => $cards, 'status' => $message, 'is_error' => $isError, 'dashboard' => $dashboard];
        $escape = static fn(mixed $value): string => htmlspecialchars((string) $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        ob_start();
        try {
            require dirname(__DIR__) . '/index.html';
            $html = ob_get_contents();
        } finally {
            ob_end_clean();
        }
        return new Response($status, $html, ['Content-Type' => 'text/html; charset=utf-8']);
    }

    private function json(array $data, int $status = 200): Response
    {
        return new Response($status, json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
            ['Content-Type' => 'application/json; charset=utf-8']);
    }

    private function redirect(): Response
    {
        return new Response(303, '', ['Location' => '/']);
    }

    public function handle(string $method, string $path, array $query = [], array $form = [], mixed $json = null, array $headers = []): Response
    {
        if ($method === 'GET' && $path === '/health') {
            return $this->json(['ok' => true]);
        }
        $this->initialize();
        try {
            if (!in_array($method, ['GET', 'HEAD', 'OPTIONS'], true)) {
                if (($headers['sec-fetch-site'] ?? '') === 'cross-site') {
                    throw new DashboardError('ไม่อนุญาตคำขอข้ามเว็บไซต์', 403);
                }
                if (isset($headers['origin'])) {
                    $origin = parse_url($headers['origin']);
                    $host = ($origin['host'] ?? '') . (isset($origin['port']) ? ':' . $origin['port'] : '');
                    if ($host === '' || strtolower($host) !== strtolower($headers['host'] ?? '')) {
                        throw new DashboardError('ไม่อนุญาตคำขอจากเว็บไซต์นี้', 403);
                    }
                }
            }
            if ($method === 'GET' && in_array($path, ['/', '/index.php', '/index.html'], true)) {
                if (array_key_exists('bms-session-id', $query)) {
                    try {
                        $this->connect($query['bms-session-id']);
                        $this->load('2026-10-01', '2026-10-31');
                    } catch (DashboardError $error) {
                        $this->state['message'] = $error->getMessage();
                        $this->state['error'] = true;
                    }
                    return $this->redirect();
                }
                return $this->page();
            }
            if ($method === 'POST' && $path === '/connect') {
                $this->csrf($form);
                try {
                    $code = $form['session_id'] ?? '';
                    $this->connect(is_string($code) ? trim($code) : $code);
                    $this->load('2026-10-01', '2026-10-31');
                } catch (DashboardError $error) {
                    $this->state['message'] = $error->getMessage();
                    $this->state['error'] = true;
                }
                return $this->redirect();
            }
            if ($method === 'POST' && $path === '/dashboard') {
                $this->csrf($form);
                $this->state['start_display'] = is_string($form['start'] ?? null) ? $form['start'] : '';
                $this->state['end_display'] = is_string($form['end'] ?? null) ? $form['end'] : '';
                try {
                    $this->requireConnection();
                    $start = Dates::toApi($this->state['start_display']);
                    $end = Dates::toApi($this->state['end_display']);
                    Dates::params($start, $end);
                    $this->load($start, $end);
                } catch (DashboardError $error) {
                    $this->state['message'] = $error->getMessage() . ' • ข้อมูลยังไม่อัปเดต';
                    $this->state['error'] = true;
                }
                return $this->redirect();
            }
            if ($method === 'POST' && $path === '/disconnect') {
                $this->csrf($form);
                $this->state = [];
                $this->deleteCookie = true;
                return $this->redirect();
            }
            if ($path === '/api/session' && in_array($method, ['GET', 'POST', 'DELETE'], true)) {
                if ($method === 'DELETE') {
                    $this->state = [];
                    $this->deleteCookie = true;
                    return $this->json(['connected' => false]);
                }
                if ($method === 'POST') {
                    if (!is_array($json)) {
                        throw new DashboardError('รูปแบบข้อมูลคำขอไม่ถูกต้อง', 400);
                    }
                    $this->connect($json['sessionId'] ?? null);
                }
                return $this->json(['connected' => $this->state['connection'] !== null,
                    'hospital' => $this->state['connection']['hospital'] ?? '']);
            }
            if ($method === 'GET' && $path === '/api/dashboard') {
                $this->requireConnection();
                $start = $query['start'] ?? null;
                $end = $query['end'] ?? null;
                Dates::params($start, $end);
                return $this->json($this->load($start, $end));
            }
            $known = ['/', '/index.php', '/index.html', '/connect', '/dashboard', '/disconnect', '/api/session', '/api/dashboard', '/health'];
            throw new DashboardError(in_array($path, $known, true) ? 'ไม่รองรับวิธีเรียกใช้งานนี้' : 'ไม่พบหน้าที่ร้องขอ',
                in_array($path, $known, true) ? 405 : 404);
        } catch (DashboardError $error) {
            if ($error->status === 401) {
                $this->clearCredentials();
            }
            return str_starts_with($path, '/api/')
                ? $this->json(['error' => $error->getMessage()], $error->status)
                : $this->page($error->getMessage(), true, $error->status);
        }
    }
}
