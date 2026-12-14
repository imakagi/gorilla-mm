<?php

require_once __DIR__ . '/helpers.php';

if (!headers_sent()) {
    header('Content-Type: text/event-stream');
    header('Cache-Control: no-cache, no-store');
    header('X-Accel-Buffering: no');
    header('Connection: keep-alive');
}

@ini_set('output_buffering', '0');
@ini_set('implicit_flush', '1');
if (function_exists('ob_end_clean') && ob_get_level()) @ob_end_clean();

$token = $_GET['token'] ?? '';
if (!$token) {
    echo "event: error\ndata: {\"error\":\"no token\"}\n\n";
    flush();
    exit;
}

$pdo = get_pdo();

$user = null;
try {
    $s = $pdo->prepare(
        'SELECT u.id FROM users u
           JOIN sessions s ON s.user_id = u.id
          WHERE s.id = ? AND s.expires_at > NOW()'
    );
    $s->execute([$token]);
    $user = $s->fetch();
} catch (Throwable $e) {}

if (!$user) {
    echo "event: error\ndata: {\"error\":\"unauthorized\"}\n\n";
    flush();
    exit;
}

$userId   = (int)$user['id'];
$maxId    = 0;
$started  = time();
$MAX_SECS = 55;
$SLEEP_MS = 1500000;

// Bootstrap: find the current max id so we don't replay old notifications
try {
    $bs = $pdo->prepare('SELECT COALESCE(MAX(id),0) AS m FROM notifications WHERE user_id = ?');
    $bs->execute([$userId]);
    $maxId = (int)($bs->fetch()['m'] ?? 0);
} catch (Throwable $e) {}

echo "event: ping\ndata: {\"t\":" . time() . "}\n\n";
flush();

while (true) {

    if ((time() - $started) >= $MAX_SECS) {
        echo "event: ping\ndata: {\"t\":" . time() . ",\"reconnect\":true}\n\n";
        flush();
        break;
    }

    if (connection_aborted()) break;

    try {
        $s = $pdo->prepare(
            'SELECT id, kind, title, body, link, created_at
               FROM notifications
              WHERE user_id = ? AND id > ?
              ORDER BY id ASC
              LIMIT 20'
        );
        $s->execute([$userId, $maxId]);
        $rows = $s->fetchAll();
    } catch (Throwable $e) {

        usleep($SLEEP_MS * 2);
        continue;
    }

    foreach ($rows as $row) {
        $id = (int)$row['id'];
        if ($id > $maxId) $maxId = $id;
        $payload = json_encode([
            'id'         => $id,
            'kind'       => $row['kind'],
            'title'      => $row['title'],
            'body'       => $row['body'],
            'link'       => $row['link'],
            'created_at' => $row['created_at'],
        ]);
        echo "id: {$id}\nevent: notification\ndata: {$payload}\n\n";
        flush();
    }

    static $pingCount = 0;
    $pingCount++;
    if ($pingCount % 20 === 0) {
        echo "event: ping\ndata: {\"t\":" . time() . "}\n\n";
        flush();
    }

    usleep($SLEEP_MS);
}
