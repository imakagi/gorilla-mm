<?php

require_once __DIR__ . '/helpers.php';
send_json_headers();

$input  = json_decode(file_get_contents('php://input'), true) ?? [];
$action = $input['action'] ?? $_GET['action'] ?? '';
$token  = $input['token']  ?? $_GET['token']  ?? '';

switch ($action) {

    case 'list': {
        $user = require_user($pdo, $token);
$pdo = get_pdo();
        $sinceId = (int)($input['since_id'] ?? $_GET['since_id'] ?? 0);
        $limit   = 30;

        if ($sinceId > 0) {
            $stmt = $pdo->prepare(
                'SELECT id, kind, title, body, link, read_at, created_at
                   FROM notifications
                  WHERE user_id = ? AND id > ?
                  ORDER BY id DESC
                  LIMIT ' . (int)$limit
            );
            $stmt->execute([(int)$user['id'], $sinceId]);
        } else {
            $stmt = $pdo->prepare(
                'SELECT id, kind, title, body, link, read_at, created_at
                   FROM notifications
                  WHERE user_id = ?
                  ORDER BY id DESC
                  LIMIT ' . (int)$limit
            );
            $stmt->execute([(int)$user['id']]);
        }
        $rows = $stmt->fetchAll();

        $cnt = $pdo->prepare(
            'SELECT COUNT(*) AS c FROM notifications
              WHERE user_id = ? AND read_at IS NULL'
        );
        $cnt->execute([(int)$user['id']]);
        $unread = (int)($cnt->fetch()['c'] ?? 0);

        $items = array_map(function ($r) {
            return [
                'id'         => (int)$r['id'],
                'kind'       => $r['kind'],
                'title'      => $r['title'],
                'body'       => $r['body'],
                'link'       => $r['link'],
                'read'       => $r['read_at'] !== null,
                'created_at' => $r['created_at'],
            ];
        }, $rows);

        $maxId = 0;
        foreach ($items as $it) if ($it['id'] > $maxId) $maxId = $it['id'];

        respond(true, [
            'items'        => $items,
            'unread_count' => $unread,
            'max_id'       => $maxId,
        ]);
    }

    case 'mark_read': {
        $user = require_user($pdo, $token);
        $id = (int)($input['id'] ?? 0);
        if ($id <= 0) respond(false, ['error' => 'Bad id.'], 400);
        // Predicate on user_id is the security boundary — a token for

        $pdo->prepare(
            'UPDATE notifications SET read_at = NOW()
              WHERE id = ? AND user_id = ? AND read_at IS NULL'
        )->execute([$id, (int)$user['id']]);
        respond(true, ['message' => 'OK']);
    }

    case 'mark_all_read': {
        $user = require_user($pdo, $token);
        $pdo->prepare(
            'UPDATE notifications SET read_at = NOW()
              WHERE user_id = ? AND read_at IS NULL'
        )->execute([(int)$user['id']]);
        respond(true, ['message' => 'OK']);
    }

    case 'clear_all': {
        $user = require_user($pdo, $token);
        $pdo->prepare(
            'DELETE FROM notifications WHERE user_id = ?'
        )->execute([(int)$user['id']]);
        respond(true, ['message' => 'Cleared.']);
    }

    default:
        respond(false, ['error' => 'Unknown action.'], 400);
}
