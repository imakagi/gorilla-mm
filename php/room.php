<?php

require_once __DIR__ . '/helpers.php';
send_json_headers();

$pdo = get_pdo();

$input = json_decode(file_get_contents('php://input'), true) ?? [];
$action = $input['action'] ?? $_GET['action'] ?? '';
$token = $input['token'] ?? '';

const CHAT_ELIGIBLE_STATUSES = ['accepted','funded','delivered','completed','disputed','resolved'];

function opportunistic_cleanup(PDO $pdo): void
{
    if (random_int(1, 20) !== 1) return;
    try {
        $pdo->exec("DELETE FROM chat_messages WHERE created_at < (NOW() - INTERVAL " . (int) LOG_RETENTION_HOURS . " HOUR)");
        $pdo->exec("DELETE FROM notification_log WHERE created_at < (NOW() - INTERVAL " . (int) LOG_RETENTION_HOURS . " HOUR)");
    } catch (Throwable $e) {  }
}

function require_chat_deal(PDO $pdo, array $user, string $publicId): array
{
    if ($publicId === '') respond(false, ['error' => 'No deal specified.'], 400);
    $stmt = $pdo->prepare('SELECT * FROM deals WHERE public_id = ?');
    $stmt->execute([$publicId]);
    $deal = $stmt->fetch();
    if (!$deal) respond(false, ['error' => 'Deal not found.'], 404);

    $uid = (int)$user['id'];
    if ($uid !== (int)$deal['initiator_id'] && $uid !== (int)$deal['counter_id']) {
        respond(false, ['error' => 'You are not a party to this deal.'], 403);
    }
    if (!in_array($deal['status'], CHAT_ELIGIBLE_STATUSES, true)) {
        respond(false, ['error' => 'Chat for this deal is not unlocked yet.', 'status' => $deal['status']], 409);
    }
    return $deal;
}

function deal_counterparty_id(array $deal, int $myId): int
{
    return $myId === (int)$deal['initiator_id'] ? (int)$deal['counter_id'] : (int)$deal['initiator_id'];
}

function get_or_create_deal_room(PDO $pdo, int $dealId): int
{
    $name = 'deal_' . $dealId;
    $stmt = $pdo->prepare('SELECT id FROM chat_rooms WHERE name = ?');
    $stmt->execute([$name]);
    $id = $stmt->fetchColumn();
    if ($id) return (int) $id;
    $pdo->prepare('INSERT INTO chat_rooms (name) VALUES (?)')->execute([$name]);
    return (int) $pdo->lastInsertId();
}

try {
    switch ($action) {

        case 'register_key': {
            $user = require_user($pdo, $token);

            $username = trim($user['username'] ?? '');
            if ($username === '')
                respond(false, ['error' => 'Set a username in your account first.'], 400);

            $publicKey   = trim($input['public_key']   ?? '');
            $signingKey  = trim($input['signing_key']  ?? '');
            $fingerprint = trim($input['fingerprint']  ?? '');

            if (strlen($publicKey)  < 200 || strlen($publicKey)  > 4096)
                respond(false, ['error' => 'Bad public key length.'], 400);
            if (strlen($signingKey) < 200 || strlen($signingKey) > 4096)
                respond(false, ['error' => 'Bad signing key length.'], 400);

            $expected = hash('sha256', $publicKey);
            if (!hash_equals($expected, strtolower($fingerprint)))
                respond(false, ['error' => 'Fingerprint mismatch — refusing to register.'], 400);

            $stmt = $pdo->prepare(
                'INSERT INTO user_keys (user_id, nickname, public_key, signing_key, fingerprint)
                 VALUES (?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                     nickname    = VALUES(nickname),
                     public_key  = VALUES(public_key),
                     signing_key = VALUES(signing_key),
                     fingerprint = VALUES(fingerprint)'
            );
            $stmt->execute([$user['id'], $username, $publicKey, $signingKey, $expected]);

            respond(true, ['fingerprint' => $expected, 'username' => $username]);
        }

        case 'chat_inbox': {
            $user = require_user($pdo, $token);
            opportunistic_cleanup($pdo);

            $placeholders = implode(',', array_fill(0, count(CHAT_ELIGIBLE_STATUSES), '?'));
            $args = array_merge(
                [(int)$user['id'], (int)$user['id']],
                CHAT_ELIGIBLE_STATUSES
            );
            $sql =
                'SELECT d.*,
                        ui.username AS i_username, ui.avatar AS i_avatar, ui.verified AS i_verified,
                        uc.username AS c_username, uc.avatar AS c_avatar, uc.verified AS c_verified
                 FROM deals d
                 JOIN users ui ON ui.id = d.initiator_id
                 JOIN users uc ON uc.id = d.counter_id
                 WHERE (d.initiator_id = ? OR d.counter_id = ?)
                   AND d.status IN (' . $placeholders . ')
                 ORDER BY d.updated_at DESC
                 LIMIT 200';
            $stmt = $pdo->prepare($sql);
            $stmt->execute($args);
            $rows = $stmt->fetchAll();

            $readMap = [];
            if ($rows) {
                $rs = $pdo->prepare('SELECT deal_id, last_seen_id FROM deal_chat_reads WHERE user_id = ?');
                $rs->execute([(int)$user['id']]);
                foreach ($rs->fetchAll() as $r) $readMap[(int)$r['deal_id']] = (int)$r['last_seen_id'];
            }

            $out = [];
            foreach ($rows as $d) {
                $iAmInitiator = ((int)$d['initiator_id'] === (int)$user['id']);
                $other = $iAmInitiator
                    ? ['username' => $d['c_username'], 'avatar' => $d['c_avatar'], 'verified' => (bool)$d['c_verified']]
                    : ['username' => $d['i_username'], 'avatar' => $d['i_avatar'], 'verified' => (bool)$d['i_verified']];

                $lastSeen = $readMap[(int)$d['id']] ?? 0;
                $u = $pdo->prepare(
                    'SELECT COUNT(*) FROM chat_messages
                      WHERE deal_id = ? AND recipient_id = ? AND id > ?
                        AND created_at > (NOW() - INTERVAL ' . (int) LOG_RETENTION_HOURS . ' HOUR)'
                );
                $u->execute([(int)$d['id'], (int)$user['id'], $lastSeen]);
                $unread = (int)$u->fetchColumn();

                $lm = $pdo->prepare(
                    'SELECT MAX(created_at) FROM chat_messages
                      WHERE deal_id = ?
                        AND created_at > (NOW() - INTERVAL ' . (int) LOG_RETENTION_HOURS . ' HOUR)'
                );
                $lm->execute([(int)$d['id']]);
                $lastMsgAt = $lm->fetchColumn();

                $out[] = [
                    'public_id'     => $d['public_id'],
                    'status'        => $d['status'],
                    'asset_symbol'  => $d['asset_symbol'],
                    'amount'        => $d['amount'],
                    'description'   => $d['description'],
                    'updated_at'    => $d['updated_at'],
                    'last_msg_at'   => $lastMsgAt ?: null,
                    'unread'        => $unread,
                    'other'         => $other,
                ];
            }

            respond(true, ['threads' => $out, 'self_id' => (int)$user['id']]);
        }

        case 'peers': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['deal'] ?? $input['room'] ?? '');

            if (strpos($publicId, 'deal_') === 0) {
                respond(false, ['error' => 'Pass the deal public_id, not the room name.'], 400);
            }
            $deal = require_chat_deal($pdo, $user, $publicId);
            opportunistic_cleanup($pdo);

            $otherId = deal_counterparty_id($deal, (int)$user['id']);

            $stmt = $pdo->prepare(
                'SELECT k.user_id, u.username AS username, k.public_key, k.signing_key, k.fingerprint,
                        u.avatar AS avatar, u.verified AS verified
                 FROM user_keys k
                 JOIN users u ON u.id = k.user_id
                 WHERE k.user_id IN (?, ?)
                 ORDER BY (k.user_id = ?) DESC'
            );
            $stmt->execute([$otherId, (int)$user['id'], $otherId]);

            $peers = [];
            foreach ($stmt->fetchAll() as $p) {
                $peers[] = [
                    'user_id'     => (int)$p['user_id'],
                    'nickname'    => $p['username'],
                    'username'    => $p['username'],
                    'avatar'      => $p['avatar'],
                    'verified'    => (bool)$p['verified'],
                    'public_key'  => $p['public_key'],
                    'signing_key' => $p['signing_key'],
                    'fingerprint' => $p['fingerprint'],
                ];
            }

            respond(true, [
                'peers'         => $peers,
                'self_id'       => (int)$user['id'],
                'deal_id'       => (int)$deal['id'],
                'deal_public'   => $deal['public_id'],
                'deal_status'   => $deal['status'],
            ]);
        }

        case 'send': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['deal'] ?? '');
            $deal = require_chat_deal($pdo, $user, $publicId);
            $roomId = get_or_create_deal_room($pdo, (int)$deal['id']);

            $kind = ($input['kind'] ?? 'text') === 'image' ? 'image' : 'text';
            $envelope = $input['envelope'] ?? null;
            $msgGroup = trim($input['msg_group'] ?? '');

            if (!is_array($envelope) || count($envelope) === 0)
                respond(false, ['error' => 'No recipients in envelope.'], 400);

            if (count($envelope) > 4)
                respond(false, ['error' => 'Too many recipients for a deal chat.'], 400);
            if (!preg_match('/^[A-Za-z0-9_\-]{8,64}$/', $msgGroup))
                respond(false, ['error' => 'Bad msg_group.'], 400);

            $username = trim($user['username'] ?? '');
            if ($username === '')
                respond(false, ['error' => 'Set a username first.'], 400);

            $sk = $pdo->prepare('SELECT fingerprint FROM user_keys WHERE user_id = ?');
            $sk->execute([$user['id']]);
            $row = $sk->fetch();
            if (!$row)
                respond(false, ['error' => 'Register your key first.'], 400);

            $allowedRecipients = [(int)$deal['initiator_id'], (int)$deal['counter_id']];

            $insert = $pdo->prepare(
                'INSERT INTO chat_messages
                 (room_id, deal_id, sender_id, sender_nickname, sender_fpr,
                  recipient_id, msg_group, kind, ciphertext, signature)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );

            $insertedIds = [];
            foreach ($envelope as $env) {
                $rid    = (int) ($env['recipient_id'] ?? 0);
                $cipher = (string) ($env['ciphertext']   ?? '');
                $sig    = (string) ($env['signature']    ?? '');

                if ($rid <= 0 || $cipher === '' || $sig === '') continue;
                if (!in_array($rid, $allowedRecipients, true)) continue;
                if (strlen($cipher) > CHAT_UPLOAD_MAX_BYTES) {
                    respond(false, ['error' => 'Encrypted payload too large.'], 413);
                }

                $insert->execute([
                    $roomId, (int)$deal['id'], $user['id'], $username, $row['fingerprint'],
                    $rid, $msgGroup, $kind, $cipher, $sig,
                ]);
                $insertedIds[] = (int) $pdo->lastInsertId();
            }

            $otherId = deal_counterparty_id($deal, (int)$user['id']);
            if (count($insertedIds) > 0) {
                app_notify(
                    $pdo, $otherId, 'chat_message',
                    'New message from @' . $username,
                    'Deal ' . $deal['public_id'],
                    'chat.html?d=' . $deal['public_id']
                );
            }

            respond(true, ['inserted' => count($insertedIds), 'ids' => $insertedIds]);
        }

        case 'poll': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['deal'] ?? '');
            $deal = require_chat_deal($pdo, $user, $publicId);
            $since = (int) ($input['since'] ?? 0);
            opportunistic_cleanup($pdo);

            $stmt = $pdo->prepare(
                'SELECT id, sender_id, sender_nickname, sender_fpr, msg_group,
                        kind, ciphertext, signature, created_at
                 FROM chat_messages
                 WHERE deal_id = ? AND recipient_id = ? AND id > ?
                   AND created_at > (NOW() - INTERVAL ' . (int) LOG_RETENTION_HOURS . ' HOUR)
                 ORDER BY id ASC
                 LIMIT 200'
            );
            $stmt->execute([(int)$deal['id'], (int)$user['id'], $since]);
            $messages = $stmt->fetchAll();

            respond(true, ['messages' => $messages, 'self_id' => (int) $user['id']]);
        }

        case 'history': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['deal'] ?? '');
            $deal = require_chat_deal($pdo, $user, $publicId);

            $stmt = $pdo->prepare(
                'SELECT id, sender_id, sender_nickname, sender_fpr, msg_group,
                        kind, ciphertext, signature, created_at
                 FROM chat_messages
                 WHERE deal_id = ? AND recipient_id = ?
                   AND created_at > (NOW() - INTERVAL ' . (int) LOG_RETENTION_HOURS . ' HOUR)
                 ORDER BY id ASC
                 LIMIT 500'
            );
            $stmt->execute([(int)$deal['id'], (int)$user['id']]);
            $messages = $stmt->fetchAll();

            respond(true, ['messages' => $messages, 'self_id' => (int) $user['id']]);
        }

        case 'mark_read': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['deal'] ?? '');
            $deal = require_chat_deal($pdo, $user, $publicId);
            $lastSeen = max(0, (int)($input['last_seen_id'] ?? 0));

            $pdo->prepare(
                'INSERT INTO deal_chat_reads (deal_id, user_id, last_seen_id)
                 VALUES (?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                    last_seen_id = GREATEST(last_seen_id, VALUES(last_seen_id))'
            )->execute([(int)$deal['id'], (int)$user['id'], $lastSeen]);

            respond(true, ['deal' => $deal['public_id'], 'last_seen_id' => $lastSeen]);
        }

        case 'reset_key': {
            $user = require_user($pdo, $token);
            $pdo->prepare('DELETE FROM user_keys     WHERE user_id = ?')->execute([$user['id']]);
            $pdo->prepare('DELETE FROM chat_messages WHERE sender_id = ? OR recipient_id = ?')
                ->execute([$user['id'], $user['id']]);
            respond(true, ['message' => 'Key reset.']);
        }

        default:
            respond(false, ['error' => 'Unknown action.'], 400);
    }
} catch (PDOException $e) {
    error_log('[gorilla/room] PDO: ' . $e->getMessage());
    respond(false, ['error' => 'Service unavailable. Please try again in a moment.'], 503);
} catch (Throwable $e) {
    error_log('[gorilla/room] ' . $e->getMessage());
    respond(false, ['error' => 'Something went wrong. Please try again.'], 500);
}
