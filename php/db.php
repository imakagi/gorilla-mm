<?php

require_once __DIR__ . '/../vendor/autoload.php';

$dotenv = Dotenv\Dotenv::createUnsafeImmutable(__DIR__ . '/../');
$dotenv->safeLoad();

error_reporting(E_ALL);
ini_set('display_errors', '0');
ini_set('log_errors',     '1');

if (!defined('GORILLA_DEV')) {
    define('GORILLA_DEV', getenv('GORILLA_DEV') === '1');
}

function _gm_required_env(string $name): string {
    $v = getenv($name);
    if ($v !== false && $v !== '') return $v;

    error_log("[gorilla] CRITICAL: required env var $name is not set");
    if (!headers_sent()) {
        header('Content-Type: application/json');
        http_response_code(500);
    }
    die(json_encode([
        'success' => false,
        'error'   => 'Server misconfigured. Contact the operator.',
    ]));
}

function _gm_optional_env(string $name, string $default = ''): string {
    $v = getenv($name);
    return ($v !== false && $v !== '') ? $v : $default;
}

define('DB_HOST',    _gm_optional_env('GORILLA_DB_HOST', 'localhost'));
define('DB_NAME',    _gm_optional_env('GORILLA_DB_NAME', 'gorilla_mm'));
define('DB_USER',    _gm_optional_env('GORILLA_DB_USER', 'root'));
define('DB_PASS',    _gm_required_env('GORILLA_DB_PASS'));
define('DB_CHARSET', 'utf8mb4');

define('GLOBAL_TELEGRAM_BOT_TOKEN', _gm_optional_env('GORILLA_TELEGRAM_BOT_TOKEN', ''));
define('GLOBAL_TELEGRAM_CHAT_ID',   _gm_optional_env('GORILLA_TELEGRAM_CHAT_ID',   ''));

define('BOT_SECRET',
    _gm_required_env('BOT_SECRET'));
define('VERIFY_BOT_SECRET',
    _gm_required_env('VERIFY_BOT_SECRET'));

$_gm_weak = ['change_me_in_production', 'changeme', 'change_me', 'CHANGE_ME', ''];
foreach (['BOT_SECRET' => BOT_SECRET, 'VERIFY_BOT_SECRET' => VERIFY_BOT_SECRET] as $k => $v) {
    if (in_array($v, $_gm_weak, true) && !GORILLA_DEV) {
        error_log("[gorilla] CRITICAL: $k is a known-weak placeholder");
        if (!headers_sent()) {
            header('Content-Type: application/json');
            http_response_code(500);
        }
        die(json_encode(['success' => false, 'error' => 'Server misconfigured.']));
    }
}

define('GORILLA_TRUSTED_PROXIES', _gm_optional_env('GORILLA_TRUSTED_PROXIES', ''));
define('GORILLA_ALLOWED_ORIGINS', _gm_optional_env('GORILLA_ALLOWED_ORIGINS', ''));

define('LOG_RETENTION_HOURS', 48);
define('CHAT_UPLOAD_MAX_BYTES', 4 * 1024 * 1024);

$pdo = null;

function get_pdo(): PDO {
    global $pdo;
    if ($pdo instanceof PDO) return $pdo;
    $dsn = "mysql:host=" . DB_HOST . ";dbname=" . DB_NAME . ";charset=" . DB_CHARSET;
    try {
        $pdo = new PDO($dsn, DB_USER, DB_PASS, [
            PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES   => false,
        ]);
    } catch (PDOException $e) {
        error_log('[gorilla] DB connect failed: ' . $e->getMessage());
        if (!headers_sent()) {
            header('Content-Type: application/json');
            http_response_code(500);
        }
        die(json_encode([
            'success' => false,
            'error'   => 'Database unavailable. Please try again later.',
        ]));
    }
    return $pdo;
}
function getPdo(): PDO { return get_pdo(); }

register_shutdown_function(function () {
    $err = error_get_last();
    if ($err && in_array($err['type'], [E_ERROR, E_PARSE, E_COMPILE_ERROR, E_CORE_ERROR], true)) {
        error_log('[gorilla] PHP fatal: ' . $err['message'] . ' in ' . $err['file'] . ':' . $err['line']);
        if (!headers_sent()) {
            header('Content-Type: application/json');
            http_response_code(500);
        }
        echo json_encode([
            'success' => false,
            'error'   => 'Server error. Please try again or contact support.',
        ]);
    }
});
