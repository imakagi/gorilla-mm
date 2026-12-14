<?php

require_once __DIR__ . '/db.php';

function is_local_dev() {
    $host = $_SERVER['HTTP_HOST'] ?? $_SERVER['SERVER_NAME'] ?? '';
    $host = strtolower(preg_replace('/:\d+$/', '', $host));
    return in_array($host, ['localhost', '127.0.0.1', '::1', '0.0.0.0'], true)
        || preg_match('/^192\.168\./', $host)
        || preg_match('/\.local$/', $host)
        || preg_match('/\.test$/', $host);
}

/* ── Global exception/error handler — never leak internals
   in production, but show full detail on localhost. ─────────── */
set_exception_handler(function ($e) {
    $msg = $e->getMessage() . ' @ ' . basename($e->getFile()) . ':' . $e->getLine();
    error_log('[gorilla] uncaught: ' . $msg);
    if (!headers_sent()) {
        http_response_code(500);
        header('Content-Type: application/json');
    }
    $body = ['success' => false, 'error' => 'Something went wrong. Please try again.'];
    if (is_local_dev()) {
        $body['error']  = $e->getMessage();
        $body['where']  = basename($e->getFile()) . ':' . $e->getLine();
        $body['_debug'] = 'localhost';
    }
    echo json_encode($body);
    exit();
});

set_error_handler(function ($severity, $message, $file, $line) {
    if (!(error_reporting() & $severity)) return false;
    error_log("[gorilla] PHP $severity: $message @ $file:$line");
    return true;
});

function respond($success, array $data = [], $code = 200) {
    http_response_code($code);
    echo json_encode(array_merge(['success' => (bool)$success], $data));
    exit();
}

function respond_error($publicMessage, $logDetail = null, $code = 400) {
    if ($logDetail) error_log('[gorilla] ' . $publicMessage . ' :: ' . $logDetail);
    respond(false, ['error' => $publicMessage], $code);
}

function _gm_origin_allowed(string $origin, string $host): bool {
    if ($origin === '' || $host === '') return false;
    $parts = parse_url($origin);
    if (!$parts || empty($parts['host'])) return false;

    $originHostPort = strtolower($parts['host']) .
        (isset($parts['port']) ? ':' . $parts['port'] : '');
    $hostHeader = strtolower($host);

    if ($originHostPort === $hostHeader) return true;
    if (strtolower($parts['host']) === preg_replace('/:\d+$/', '', $hostHeader)) return true;

    $allowList = defined('GORILLA_ALLOWED_ORIGINS') ? GORILLA_ALLOWED_ORIGINS : '';
    if ($allowList !== '') {
        foreach (explode(',', $allowList) as $allowed) {
            $allowed = trim($allowed);
            if ($allowed !== '' && strcasecmp($allowed, $origin) === 0) return true;
        }
    }

    if (defined('GORILLA_DEV') && GORILLA_DEV) {
        $h = strtolower($parts['host']);
        if (in_array($h, ['localhost', '127.0.0.1', '::1'], true)) return true;
        if (preg_match('/\.local$/', $h) || preg_match('/\.test$/', $h)) return true;
        if (preg_match('/^192\.168\./', $h)) return true;
    }
    return false;
}

function send_json_headers() {
    header('Content-Type: application/json; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: SAMEORIGIN');
    header('Referrer-Policy: strict-origin-when-cross-origin');
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    header('Pragma: no-cache');

    $origin = isset($_SERVER['HTTP_ORIGIN']) ? $_SERVER['HTTP_ORIGIN'] : '';
    $host   = isset($_SERVER['HTTP_HOST'])   ? $_SERVER['HTTP_HOST']   : '';
    if (_gm_origin_allowed($origin, $host)) {
        header('Access-Control-Allow-Origin: ' . $origin);
        header('Vary: Origin');
        header('Access-Control-Allow-Credentials: true');
    }
    header('Access-Control-Allow-Methods: POST, GET, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, X-Requested-With');

    $method = isset($_SERVER['REQUEST_METHOD']) ? $_SERVER['REQUEST_METHOD'] : '';
    if ($method === 'OPTIONS') {
        http_response_code(204);
        exit();
    }
}

function require_user(PDO $pdo, $token) {
    if (!$token || strlen($token) < 32) {
        respond(false, ['error' => 'Not authenticated.'], 401);
    }

    try {
        $stmt = $pdo->prepare(
            'SELECT u.* FROM users u JOIN sessions s ON s.user_id = u.id
             WHERE s.id = ? AND s.expires_at > NOW()'
        );
        $stmt->execute([$token]);
        $user = $stmt->fetch();
    } catch (Throwable $e) {
        error_log('[gorilla] require_user db error: ' . $e->getMessage());
        respond(false, ['error' => 'Service unavailable. Please try again.'], 503);
    }

    if (!$user) respond(false, ['error' => 'Session expired.'], 401);
    return $user;
}

function _gm_ip_in_cidr(string $ip, string $cidr): bool {
    if (strpos($cidr, '/') === false) return $ip === $cidr;
    list($subnet, $bits) = explode('/', $cidr, 2);
    $bits = (int)$bits;
    $ipBin     = @inet_pton($ip);
    $subnetBin = @inet_pton($subnet);
    if ($ipBin === false || $subnetBin === false || strlen($ipBin) !== strlen($subnetBin)) return false;
    $bytes = intdiv($bits, 8);
    $rem   = $bits % 8;
    if ($bytes && substr($ipBin, 0, $bytes) !== substr($subnetBin, 0, $bytes)) return false;
    if ($rem === 0) return true;
    $mask = chr((0xff << (8 - $rem)) & 0xff);
    return (ord($ipBin[$bytes]) & ord($mask)) === (ord($subnetBin[$bytes]) & ord($mask));
}

function _gm_remote_addr_trusted(): bool {
    $remote = $_SERVER['REMOTE_ADDR'] ?? '';
    if (!$remote) return false;
    $list = defined('GORILLA_TRUSTED_PROXIES') ? GORILLA_TRUSTED_PROXIES : '';
    if ($list === '') return false;
    foreach (explode(',', $list) as $cidr) {
        $cidr = trim($cidr);
        if ($cidr !== '' && _gm_ip_in_cidr($remote, $cidr)) return true;
    }
    return false;
}

function client_ip() {
    $remote = $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0';
    if (_gm_remote_addr_trusted()) {

        $cf = $_SERVER['HTTP_CF_CONNECTING_IP'] ?? '';
        if (filter_var($cf, FILTER_VALIDATE_IP)) return $cf;

        $xff = $_SERVER['HTTP_X_FORWARDED_FOR'] ?? '';
        if ($xff) {
            $first = trim(explode(',', $xff)[0]);
            if (filter_var($first, FILTER_VALIDATE_IP)) return $first;
        }
    }
    return filter_var($remote, FILTER_VALIDATE_IP) ? $remote : '0.0.0.0';
}

function rate_limit_check($bucket, $maxAttempts, $windowSec) {
    $dir = sys_get_temp_dir() . '/gm_rl';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    if (!is_dir($dir) || !is_writable($dir)) {

        error_log('[gorilla] rate_limit_check: temp dir not writable, skipping');
        return true;
    }
    $file = $dir . '/' . hash('sha256', $bucket);

    $now = time();
    $attempts = [];
    if (is_file($file)) {
        $raw = @file_get_contents($file);
        if ($raw) {
            $cutoff = $now - $windowSec;
            $lines = explode("\n", trim($raw));
            foreach ($lines as $line) {
                $t = (int)$line;
                if ($t > $cutoff) $attempts[] = $t;
            }
        }
    }
    if (count($attempts) >= $maxAttempts) return false;
    $attempts[] = $now;
    @file_put_contents($file, implode("\n", $attempts), LOCK_EX);
    return true;
}

function telegram_notify(PDO $pdo, $userId, $kind, $text) {
    try {
        return _telegram_notify_inner($pdo, $userId, $kind, $text);
    } catch (Throwable $e) {
        error_log('[gorilla] telegram_notify suppressed: ' . $e->getMessage());
        return false;
    }
}

function _telegram_notify_inner(PDO $pdo, $userId, $kind, $text) {
    $stmt = $pdo->prepare('SELECT * FROM telegram_settings WHERE user_id = ?');
    $stmt->execute([$userId]);
    $cfg = $stmt->fetch();

    $token = null; $chatId = null;

    if ($cfg && $cfg['enabled']) {

        $col = null;
        if      ($kind === 'login')  $col = 'notify_login';
        else if ($kind === 'handle') $col = 'notify_handle';
        else if ($kind === 'deal')   $col = 'notify_handle';
        else if ($kind === 'chat')   $col = 'notify_chat';

        if ($col !== null && empty($cfg[$col])) {
            log_notification($pdo, $userId, $kind, 'skipped', 'event toggle off');
            return false;
        }
        $token  = $cfg['bot_token'];
        $chatId = $cfg['chat_id'];
    }

    if (!$token || !$chatId) {
        if (defined('GLOBAL_TELEGRAM_BOT_TOKEN') && defined('GLOBAL_TELEGRAM_CHAT_ID')
            && GLOBAL_TELEGRAM_BOT_TOKEN && GLOBAL_TELEGRAM_CHAT_ID) {
            $token  = GLOBAL_TELEGRAM_BOT_TOKEN;
            $chatId = GLOBAL_TELEGRAM_CHAT_ID;
        } else {
            log_notification($pdo, $userId, $kind, 'skipped', 'no bot configured');
            return false;
        }
    }

    return telegram_send_raw($pdo, $userId, $kind, $token, $chatId, $text);
}

function telegram_send_raw(PDO $pdo, $userId, $kind, $token, $chatId, $text) {
    $url = "https://api.telegram.org/bot{$token}/sendMessage";
    $payload = http_build_query([
        'chat_id'    => $chatId,
        'text'       => $text,
        'parse_mode' => 'HTML',
        'disable_web_page_preview' => 'true',
    ]);

    if (!function_exists('curl_init')) {
        log_notification($pdo, $userId, $kind, 'failed', 'curl not available');
        return false;
    }

    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_POST           => true,
        CURLOPT_POSTFIELDS     => $payload,
        CURLOPT_TIMEOUT        => 6,
        CURLOPT_CONNECTTIMEOUT => 4,
        CURLOPT_SSL_VERIFYPEER => true,
    ]);
    $resp     = curl_exec($ch);
    $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err      = curl_error($ch);
    curl_close($ch);

    if ($resp === false || $httpCode !== 200) {
        $detail = $err ? $err : "HTTP $httpCode";
        log_notification($pdo, $userId, $kind, 'failed', substr($detail, 0, 200));
        return false;
    }

    $data = json_decode($resp, true);
    if (!isset($data['ok']) || !$data['ok']) {
        $desc = isset($data['description']) ? $data['description'] : 'unknown error';
        log_notification($pdo, $userId, $kind, 'failed', substr($desc, 0, 200));
        return false;
    }

    log_notification($pdo, $userId, $kind, 'sent', null);
    return true;
}

function log_notification(PDO $pdo, $userId, $kind, $status, $detail) {
    try {
        $stmt = $pdo->prepare(
            'INSERT INTO notification_log (user_id, kind, status, detail) VALUES (?, ?, ?, ?)'
        );
        $stmt->execute([$userId, $kind, $status, $detail]);
    } catch (Throwable $e) {  }
}

function tg_escape($s) {
    return str_replace(
        ['&', '<', '>'],
        ['&amp;', '&lt;', '&gt;'],
        (string)$s
    );
}

function mask_email($email) {
    $email = (string)$email;
    if (strpos($email, '@') === false) return $email;
    list($user, $domain) = explode('@', $email, 2);
    if (!$user || !$domain) return $email;
    $visible = substr($user, 0, 2);
    return $visible . str_repeat('*', max(1, strlen($user) - 2)) . '@' . $domain;
}

function app_notify(PDO $pdo, int $userId, string $kind, string $title, ?string $body = null, ?string $link = null): bool {
    if ($userId <= 0 || $kind === '' || $title === '') return false;
    try {
        $pdo->prepare(
            'INSERT INTO notifications (user_id, kind, title, body, link) VALUES (?, ?, ?, ?, ?)'
        )->execute([
            $userId,
            mb_substr($kind, 0, 24),
            mb_substr($title, 0, 160),
            $body !== null ? mb_substr($body, 0, 500) : null,
            $link !== null ? mb_substr($link, 0, 255) : null,
        ]);
        return true;
    } catch (Throwable $e) {

        error_log('[gorilla] app_notify suppressed: ' . $e->getMessage());
        return false;
    }
}

