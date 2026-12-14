<?php

declare(strict_types=1);
require_once __DIR__ . '/db.php';

header('Content-Type: application/json');

$isCli = (php_sapi_name() === 'cli');

if (!$isCli) {
    $expected = _gm_required_env('CLEANUP_KEY', GORILLA_DEV ? 'dev-cleanup-key' : null);
$pdo = get_pdo();
    $key      = $_GET['key'] ?? '';
    if (!hash_equals($expected, (string)$key)) {
        http_response_code(403);
        echo json_encode(['success' => false, 'error' => 'forbidden']);
        exit;
    }
}

$hours = (int) LOG_RETENTION_HOURS;
$report = [];

try {
    $pdo->beginTransaction();

    $r1 = $pdo->exec(
        "DELETE FROM chat_messages    WHERE created_at < (NOW() - INTERVAL $hours HOUR)"
    );
    $r2 = $pdo->exec(
        "DELETE FROM notification_log WHERE created_at < (NOW() - INTERVAL $hours HOUR)"
    );
    $r3 = $pdo->exec("DELETE FROM sessions WHERE expires_at < NOW()");

    $stmt = $pdo->prepare(
        "UPDATE deals
            SET status = 'cancelled', updated_at = NOW()
          WHERE status IN ('proposed', 'accepted')
            AND deadline_at IS NOT NULL
            AND deadline_at < NOW()"
    );
    $stmt->execute();
    $r4 = $stmt->rowCount();

    $pdo->commit();

    $report = [
        'success'             => true,
        'retention_hours'     => $hours,
        'chat_messages_purged'=> (int)$r1,
        'notif_logs_purged'   => (int)$r2,
        'expired_sessions'    => (int)$r3,
        'deals_expired'       => (int)$r4,
        'when'                => date('c'),
    ];
} catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    error_log('[gorilla/cleanup] ' . $e->getMessage());
    http_response_code(500);
    $report = ['success' => false, 'error' => 'cleanup failed'];
}

echo json_encode($report);
