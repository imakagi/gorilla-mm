<?php

declare(strict_types=1);
header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');

require_once __DIR__ . '/db.php';

$raw   = file_get_contents('php://input');
$input = json_decode($raw ?: '{}', true) ?? [];

function checkBotSig(string $body): void {
    $sig = $_SERVER['HTTP_X_BOT_SIGNATURE'] ?? '';
    if (!$sig) {
        http_response_code(401);
        echo json_encode(['success' => false, 'error' => 'Unauthorized.']);
        exit;
    }
    $expected = hash_hmac('sha256', $body, BOT_SECRET);
    if (!hash_equals($expected, $sig)) {
        http_response_code(401);
        echo json_encode(['success' => false, 'error' => 'Unauthorized.']);
        exit;
    }
}

checkBotSig($raw);

$pdo    = get_pdo();
$action = $input['action'] ?? '';

switch ($action) {

    case 'pending_for_tg': {
        $tgUserId = (int)($input['telegram_user_id'] ?? 0);
        if (!$tgUserId) {
            http_response_code(400);
            echo json_encode(['success' => false, 'error' => 'Missing telegram_user_id.']);
            exit;
        }

        $st = $pdo->prepare(
            'SELECT bo.id, bo.token_id, bo.user_id
             FROM bot_orders bo
             WHERE bo.telegram_user_id = ? AND bo.status = "pending"
             ORDER BY bo.created_at ASC LIMIT 1'
        );
        $st->execute([$tgUserId]);
        $row = $st->fetch(PDO::FETCH_ASSOC);

        if (!$row) {
            $st2 = $pdo->prepare(
                'SELECT bo.id, bo.token_id, bo.user_id
                 FROM bot_orders bo
                 JOIN telegram_verifications tv ON tv.verification_id = bo.token_id
                 WHERE tv.telegram_user_id = ? AND bo.status = "pending"
                 ORDER BY bo.created_at ASC LIMIT 1'
            );
            $st2->execute([$tgUserId]);
            $row = $st2->fetch(PDO::FETCH_ASSOC);
        }

        // we must NOT hand back someone else's order — that would let a

        if (!$row) {
            http_response_code(404);
            echo json_encode(['success' => false, 'error' => 'No pending order found for this user.']);
            exit;
        }

        // Stamp the binding for fast future lookups (idempotent).
        $pdo->prepare('UPDATE bot_orders SET telegram_user_id = ? WHERE id = ?')
            ->execute([$tgUserId, (int)$row['id']]);

        echo json_encode([
            'success' => true,
            'data'    => [
                'token_id' => (int)$row['token_id'],
                'user_id'  => (int)$row['user_id'],
            ],
        ]);
        exit;
    }

    default:
        http_response_code(400);
        echo json_encode(['success' => false, 'error' => 'Unknown action.']);
        exit;
}
