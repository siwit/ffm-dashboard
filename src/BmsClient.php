<?php
declare(strict_types=1);

namespace ErDashboard;

final class BmsClient
{
    private array $allowedHosts;
    private ?\Closure $transport;

    public function __construct(string $allowedHosts = '.tunnel.hosxp.net',
        private int $connectTimeout = 10, private int $readTimeout = 65, ?callable $transport = null)
    {
        $this->allowedHosts = array_filter(array_map('trim', explode(',', strtolower($allowedHosts))));
        $this->transport = $transport === null ? null : \Closure::fromCallable($transport);
    }

    public function endpoint(mixed $raw): string
    {
        $url = is_string($raw) ? parse_url($raw) : false;
        $host = strtolower($url['host'] ?? '');
        $allowed = false;
        foreach ($this->allowedHosts as $item) {
            if (str_starts_with($item, '.') ? str_ends_with($host, $item) : $host === $item) {
                $allowed = true;
            }
        }
        if (!$url || !$allowed || ($url['scheme'] ?? '') !== 'https' || isset($url['user']) || isset($url['pass'])
            || (isset($url['port']) && $url['port'] !== 443) || str_contains($raw, '\\')
            || preg_match('/[\x00-\x20\x7f]/', $raw)) {
            throw new DashboardError('ปลายทาง BMS ไม่อยู่ในรายการที่อนุญาต');
        }
        return 'https://' . $host . '/api/sql';
    }

    private function request(string $method, string $url, array $headers = [], ?array $body = null, bool $lookup = false): array
    {
        if ($this->transport !== null) {
            $response = ($this->transport)($method, $url, $headers, $body);
        } else {
            if (!extension_loaded('curl')) {
                throw new DashboardError('เซิร์ฟเวอร์ยังไม่ได้เปิด PHP cURL');
            }
            $curl = curl_init($url);
            $content = '';
            $options = [
                CURLOPT_CUSTOMREQUEST => $method,
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_CONNECTTIMEOUT => $this->connectTimeout,
                CURLOPT_TIMEOUT => $this->connectTimeout + $this->readTimeout,
                CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
                CURLOPT_NOSIGNAL => true,
                CURLOPT_WRITEFUNCTION => static function ($handle, string $chunk) use (&$content): int {
                    if (strlen($content) + strlen($chunk) > 1048576) {
                        return 0;
                    }
                    $content .= $chunk;
                    return strlen($chunk);
                },
            ];
            if ($body !== null) {
                $headers[] = 'Content-Type: application/json';
                $options[CURLOPT_POSTFIELDS] = json_encode($body, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
            }
            $options[CURLOPT_HTTPHEADER] = $headers;
            curl_setopt_array($curl, $options);
            $success = curl_exec($curl);
            $status = (int) curl_getinfo($curl, CURLINFO_HTTP_CODE);
            curl_close($curl);
            if ($success === false) {
                throw new DashboardError('เชื่อมต่อ BMS ไม่สำเร็จ หรือหมดเวลารอข้อมูล');
            }
            $response = ['status' => $status, 'body' => $content];
        }
        $status = $response['status'];
        if (in_array($status, [401, 501], true)) {
            throw new DashboardError('Session ไม่ถูกต้องหรือหมดอายุ กรุณาเชื่อมต่อใหม่', 401);
        }
        if ($status < 200 || $status >= 300) {
            throw new DashboardError("เชื่อมต่อ BMS ไม่สำเร็จ (HTTP $status)");
        }
        try {
            $data = json_decode($response['body'], true, 64, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new DashboardError('BMS ส่งข้อมูลไม่ถูกต้อง');
        }
        $code = is_array($data) ? ($data['MessageCode'] ?? null) : null;
        if (!is_int($code) && !(is_string($code) && ctype_digit($code))) {
            throw new DashboardError('BMS ส่งรหัสสถานะไม่ถูกต้อง');
        }
        $code = (int) $code;
        if ($code !== 200) {
            if (in_array($code, [401, 501], true) || ($lookup && $code === 500)) {
                throw new DashboardError('Session ไม่ถูกต้องหรือหมดอายุ กรุณาเชื่อมต่อใหม่', 401);
            }
            throw new DashboardError("BMS แจ้งข้อผิดพลาด รหัส $code");
        }
        return $data;
    }

    public function connect(mixed $sessionId): array
    {
        if (!is_string($sessionId) || !preg_match('/^[a-zA-Z0-9-]{8,128}$/D', $sessionId)) {
            throw new DashboardError('รหัส BMS Session ไม่ถูกต้อง', 400);
        }
        $url = 'https://hosxp.net/phapi/PasteJSON?' . http_build_query(['Action' => 'GET', 'code' => $sessionId]);
        $data = $this->request('GET', $url, lookup: true);
        $result = $data['result'] ?? null;
        $info = is_array($result) ? ($result['user_info'] ?? null) : null;
        if (!is_array($info)) {
            throw new DashboardError('Session ไม่มีข้อมูลการเชื่อมต่อ BMS ครบถ้วน');
        }
        $token = $info['bms_session_code'] ?? null;
        if ($token === null || $token === '') {
            $token = $result['key_value'] ?? null;
        }
        if (!is_string($token) || $token === '' || preg_match('/[\r\n]/', $token)) {
            throw new DashboardError('Session ไม่มีรหัสการเชื่อมต่อ BMS ที่ถูกต้อง');
        }
        $endpoint = $this->endpoint($info['bms_url'] ?? null);
        $expiry = $result['expired_second'] ?? 36000;
        if (!is_numeric($expiry) || !is_finite((float) $expiry) || (float) $expiry <= 0) {
            throw new DashboardError('Session หมดอายุ กรุณาเชื่อมต่อใหม่', 401);
        }
        try {
            $type = Queries::dialect($info['bms_database_type'] ?? '');
        } catch (DashboardError) {
            $version = $this->sql($endpoint, $token, 'SELECT VERSION() AS version');
            $type = Queries::dialect($version['data'][0]['version'] ?? '');
        }
        $hospital = $info['location'] ?? $info['hospital_code'] ?? '';
        return ['url' => $endpoint, 'token' => $token, 'database_type' => $type,
            'hospital' => is_string($hospital) ? $hospital : '', 'expiry_seconds' => (float) $expiry];
    }

    private function sql(string $url, string $token, string $sql, ?array $params = null): array
    {
        $body = ['sql' => $sql, 'app' => 'BMS.Dashboard.ER4Min'];
        if ($params !== null) {
            $body['params'] = $params;
        }
        return $this->request('POST', $url, ['Authorization: Bearer ' . $token], $body);
    }

    public function dashboard(array $connection, string $start, string $end): array
    {
        $params = Dates::params($start, $end);
        $data = $this->sql($connection['url'], $connection['token'], Queries::build($connection['database_type']), $params);
        $rows = $data['data'] ?? null;
        if (!is_array($rows) || count($rows) !== 1 || !isset($rows[0]) || !is_array($rows[0])) {
            throw new DashboardError('BMS ส่งข้อมูลสรุปไม่ครบถ้วน');
        }
        $values = [];
        foreach (Queries::METRICS as $key => $label) {
            if (!array_key_exists($key, $rows[0])) {
                throw new DashboardError('BMS ส่งข้อมูลสรุปไม่ครบถ้วน');
            }
            $value = $rows[0][$key];
            $hours = str_contains($key, 'hours');
            if ($value === null && $hours) {
                $values[$key] = null;
                continue;
            }
            if (!is_numeric($value) || !is_finite((float) $value)
                || (!$hours && ((float) $value < 0 || floor((float) $value) !== (float) $value || (float) $value >= PHP_INT_MAX))) {
                throw new DashboardError('รูปแบบข้อมูลสรุปไม่ถูกต้อง');
            }
            $values[$key] = $hours ? (float) $value : (int) $value;
        }
        return ['values' => $values, 'start' => $start, 'end' => $end,
            'updated' => gmdate('Y-m-d\TH:i:s\Z')];
    }
}
