<?php

declare(strict_types=1);
header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/helpers.php';

$raw   = file_get_contents('php://input');
$input = json_decode($raw ?: '{}', true) ?? [];
$action = $input['action'] ?? '';

function vRespond(bool $ok, array $data = [], int $code = 200): void {
    http_response_code($code);
    echo json_encode(array_merge(['success' => $ok], $data));
    exit;
}

function v_user_from_token(PDO $pdo, string $token): ?array {
    if (!$token || strlen($token) < 32) return null;
    $st = $pdo->prepare(
        'SELECT u.id, u.username, u.verified, u.two_fa_enabled
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.id = ? AND s.expires_at > NOW() LIMIT 1'
    );
    $st->execute([$token]);
    return $st->fetch(PDO::FETCH_ASSOC) ?: null;
}

function v_get_lockout(PDO $pdo, int $userId): ?array {
    $st = $pdo->prepare(
        'SELECT * FROM verification_lockouts WHERE user_id = ? ORDER BY id DESC LIMIT 1'
    );
    $st->execute([$userId]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    if (!$row) return null;
    if ((int)$row['is_permanent'] === 1) return $row;
    if ($row['expires_at'] && strtotime($row['expires_at']) > time()) return $row;
    return null;
}

function v_lockout_message(array $row): string {
    if ((int)$row['is_permanent'] === 1) {
        return 'Your account is permanently locked from verification. Contact support.';
    }
    $until = date('Y-m-d H:i', strtotime($row['expires_at']));
    return "Too many failed attempts. Locked until {$until} UTC.";
}

function v_generate_code(): array {
    $nonce = bin2hex(random_bytes(16));
    $hmac  = hash_hmac('sha256', $nonce, VERIFY_BOT_SECRET);
    $code  = strtoupper(substr($hmac, 0, 9));
    return ['nonce' => $nonce, 'code' => $code, 'hmac' => $hmac];
}

function v_verify_bot_signature(string $rawBody): bool {
    $sig = $_SERVER['HTTP_X_BOT_SIGNATURE'] ?? '';
    if (!$sig) return false;
    $expected = hash_hmac('sha256', $rawBody, BOT_SECRET);
    return hash_equals($expected, $sig);
}

$pdo = get_pdo();

switch ($action) {

    case 'status': {
        $tok  = $input['token'] ?? '';
        $user = v_user_from_token($pdo, $tok);
        if (!$user) vRespond(false, ['error' => 'Not authenticated.'], 401);

        if ((int)$user['verified'] === 1) vRespond(true, ['verified' => true]);

        $lockout = v_get_lockout($pdo, (int)$user['id']);
        if ($lockout) {
            vRespond(true, [
                'verified'        => false,
                'locked_out'      => true,
                'lockout_message' => v_lockout_message($lockout),
            ]);
        }

        $st = $pdo->prepare(
            'SELECT id, expires_at FROM verification_tokens
             WHERE user_id = ? AND is_used = 0 AND is_cancelled = 0
               AND expires_at > NOW() LIMIT 1'
        );
        $st->execute([(int)$user['id']]);
        $active = $st->fetch(PDO::FETCH_ASSOC);

        vRespond(true, [
            'verified'         => false,
            'locked_out'       => false,
            'has_active_token' => (bool)$active,
            'token_expires_at' => $active ? $active['expires_at'] : null,
        ]);
    }

    case 'request': {
        $tok  = $input['token'] ?? '';
        $user = v_user_from_token($pdo, $tok);
        if (!$user) vRespond(false, ['error' => 'Not authenticated.'], 401);
        if ((int)$user['verified'] === 1) vRespond(false, ['error' => 'Already verified.'], 400);

        $lockout = v_get_lockout($pdo, (int)$user['id']);
        if ($lockout) vRespond(false, ['error' => v_lockout_message($lockout)], 403);

        if (!rate_limit_check('verify_request_uid:' . (int)$user['id'], 1, 30)) {
            vRespond(false, ['error' => 'Please wait a moment and try again.'], 429);
        }

        $st = $pdo->prepare(
            'SELECT id, expires_at FROM verification_tokens
             WHERE user_id = ? AND is_used = 0 AND is_cancelled = 0
               AND expires_at > NOW() LIMIT 1'
        );
        $st->execute([(int)$user['id']]);
        $existing = $st->fetch(PDO::FETCH_ASSOC);
        if ($existing) {
            vRespond(true, [
                'token_id'   => (int)$existing['id'],
                'expires_at' => $existing['expires_at'],
                'message'    => 'Verification code already pending — check your Telegram bot.',
            ]);
        }

        $gen        = v_generate_code();
        $expiresAt  = date('Y-m-d H:i:s', strtotime('+30 days'));

        $pdo->beginTransaction();
        try {
            $ins = $pdo->prepare(
                'INSERT INTO verification_tokens
                   (user_id, code_nonce, code_hmac, username_at_issue, expires_at)
                 VALUES (?, ?, ?, ?, ?)'
            );
            $ins->execute([(int)$user['id'], $gen['nonce'], $gen['hmac'], $user['username'], $expiresAt]);
            $tokenId = (int)$pdo->lastInsertId();

            $pdo->prepare(
                'INSERT INTO bot_orders (user_id, token_id, order_type, status)
                 VALUES (?, ?, "verification", "pending")'
            )->execute([(int)$user['id'], $tokenId]);
            $pdo->commit();
        } catch (Throwable $e) {
            $pdo->rollBack();
            error_log('[gorilla/verify] request failed: ' . $e->getMessage());
            vRespond(false, ['error' => 'Could not generate code. Please retry.'], 500);
        }

        vRespond(true, [
            'token_id'   => $tokenId,
            'expires_at' => $expiresAt,
            'message'    => 'Verification code generated — your Telegram bot will deliver it after payment.',
        ]);
    }

    case 'redeem': {
        $tok  = $input['token'] ?? '';
        $code = strtoupper(trim($input['code'] ?? ''));
        $user = v_user_from_token($pdo, $tok);

        if (!$user) vRespond(false, ['error' => 'Not authenticated.'], 401);
        if (!$code || strlen($code) !== 9 || !ctype_xdigit($code)) {
            vRespond(false, ['error' => 'Code must be 9 hex characters.'], 400);
        }
        if ((int)$user['verified'] === 1) vRespond(false, ['error' => 'Already verified.'], 400);

        $lockout = v_get_lockout($pdo, (int)$user['id']);
        if ($lockout) vRespond(false, ['error' => v_lockout_message($lockout)], 403);

        if (!rate_limit_check('verify_redeem_uid:' . (int)$user['id'], 30, 60)) {
            vRespond(false, ['error' => 'Too many attempts — slow down.'], 429);
        }

        $st = $pdo->prepare(
            'SELECT id, code_nonce, code_hmac, fail_count FROM verification_tokens
             WHERE user_id = ? AND is_used = 0 AND is_cancelled = 0
               AND expires_at > NOW() LIMIT 1'
        );
        $st->execute([(int)$user['id']]);
        $vt = $st->fetch(PDO::FETCH_ASSOC);
        if (!$vt) vRespond(false, ['error' => 'No active verification code. Request one first.'], 400);

        $expected = strtoupper(substr(hash_hmac('sha256', $vt['code_nonce'], VERIFY_BOT_SECRET), 0, 9));

        if (!hash_equals($expected, $code)) {
            $failCount = (int)$vt['fail_count'] + 1;
            $pdo->prepare(
                'UPDATE verification_tokens SET fail_count = ?, last_fail_at = NOW() WHERE id = ?'
            )->execute([$failCount, (int)$vt['id']]);

            if ($failCount >= 9) {
                $pdo->prepare(
                    'INSERT INTO verification_lockouts (user_id, is_permanent, reason, expires_at)
                     VALUES (?, 1, "9+ failed attempts", NULL)'
                )->execute([(int)$user['id']]);
                vRespond(false, ['error' => 'Account permanently locked. Contact support.'], 403);
            } elseif ($failCount >= 6) {
                $until = date('Y-m-d H:i:s', strtotime('+3 days'));
                $pdo->prepare(
                    'INSERT INTO verification_lockouts (user_id, is_permanent, reason, expires_at)
                     VALUES (?, 0, "6+ failed attempts", ?)'
                )->execute([(int)$user['id'], $until]);
                vRespond(false, ['error' => 'Too many wrong codes. Locked for 3 days.'], 403);
            } elseif ($failCount >= 3) {
                $until = date('Y-m-d H:i:s', strtotime('+2 days'));
                $pdo->prepare(
                    'INSERT INTO verification_lockouts (user_id, is_permanent, reason, expires_at)
                     VALUES (?, 0, "3+ failed attempts", ?)'
                )->execute([(int)$user['id'], $until]);
                vRespond(false, ['error' => 'Too many wrong codes. Locked for 2 days.'], 403);
            }

            $remaining = max(0, 3 - ($failCount % 3));
            vRespond(false, ['error' => "Invalid code. {$remaining} attempt(s) before lockout."], 401);
        }

        $pdo->beginTransaction();
        try {
            $pdo->prepare('UPDATE verification_tokens SET is_used = 1, used_at = NOW() WHERE id = ?')
                ->execute([(int)$vt['id']]);
            $pdo->prepare('UPDATE users SET verified = 1 WHERE id = ?')
                ->execute([(int)$user['id']]);
            $pdo->commit();
        } catch (Throwable $e) {
            $pdo->rollBack();
            error_log('[gorilla/verify] redeem commit failed: ' . $e->getMessage());
            vRespond(false, ['error' => 'Server error. Please retry.'], 500);
        }

        vRespond(true, ['verified' => true, 'message' => 'Account verified.']);
    }

    case 'deliver': {
        if (!v_verify_bot_signature($raw)) vRespond(false, ['error' => 'Unauthorized.'], 401);

        $tokenId  = (int)($input['token_id']         ?? 0);
        $tgUserId = (int)($input['telegram_user_id'] ?? 0);
        if (!$tokenId || !$tgUserId) {
            vRespond(false, ['error' => 'Missing token_id or telegram_user_id.'], 400);
        }

        $st = $pdo->prepare(
            'SELECT vt.id, vt.code_nonce, vt.username_at_issue, vt.expires_at,
                    bo.id AS order_id, bo.telegram_user_id AS bound_tg
             FROM verification_tokens vt
             JOIN bot_orders bo ON bo.token_id = vt.id
             WHERE vt.id = ?
               AND vt.is_used = 0 AND vt.is_cancelled = 0
               AND vt.expires_at > NOW()
               AND bo.status = "pending"
             LIMIT 1'
        );
        $st->execute([$tokenId]);
        $vt = $st->fetch(PDO::FETCH_ASSOC);
        if (!$vt) vRespond(false, ['error' => 'Token not found or already used.'], 404);

        if ($vt['bound_tg'] !== null && (int)$vt['bound_tg'] !== $tgUserId) {
            error_log("[gorilla/verify] deliver mismatch: token=$tokenId bound={$vt['bound_tg']} requested=$tgUserId");
            vRespond(false, ['error' => 'Order belongs to a different Telegram user.'], 403);
        }

        $code = strtoupper(substr(hash_hmac('sha256', $vt['code_nonce'], VERIFY_BOT_SECRET), 0, 9));

        $pdo->beginTransaction();
        try {
            $pdo->prepare(
                'UPDATE bot_orders
                    SET status = "delivered", delivered_at = NOW(), telegram_user_id = ?
                  WHERE id = ?'
            )->execute([$tgUserId, (int)$vt['order_id']]);

            $pdo->prepare(
                'UPDATE telegram_verifications
                    SET telegram_user_id = ?, sent_at = NOW()
                  WHERE verification_id = ?'
            )->execute([$tgUserId, $tokenId]);
            $pdo->commit();
        } catch (Throwable $e) {
            $pdo->rollBack();
            error_log('[gorilla/verify] deliver commit failed: ' . $e->getMessage());
            vRespond(false, ['error' => 'Server error. Please retry.'], 500);
        }

        vRespond(true, [
            'code'       => $code,
            'username'   => $vt['username_at_issue'],
            'expires_at' => $vt['expires_at'],
        ]);
    }

    default:
        vRespond(false, ['error' => 'Unknown action.'], 400);
}
