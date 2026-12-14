<?php

require_once __DIR__ . '/helpers.php';
$pdo = get_pdo();
send_json_headers();

$input  = json_decode(file_get_contents('php://input'), true) ?? [];
$action = $input['action'] ?? $_GET['action'] ?? '';
$token  = $input['token']  ?? '';

const PLATFORMS = ['telegram','instagram','tiktok','snapchat','discord'];

const PLATFORM_TYPES = [
    'telegram'  => ['channel','group','bot','user'],
    'instagram' => ['profile'],
    'tiktok'    => ['profile'],
    'snapchat'  => ['profile'],
    'discord'   => ['server','user'],
];

function clean_username(string $raw, string $platform): string {
    $u = trim($raw);
    $u = ltrim($u, '@');

    $patterns = [
        'telegram'  => '#^(https?://)?(t\.me|telegram\.me)/#i',
        'instagram' => '#^(https?://)?(www\.)?instagram\.com/#i',
        'tiktok'    => '#^(https?://)?(www\.)?tiktok\.com/@?#i',
        'snapchat'  => '#^(https?://)?(www\.)?snapchat\.com/(add|p)/#i',
        'discord'   => '#^(https?://)?(www\.)?discord\.(gg|com/invite)/#i',
    ];
    if (isset($patterns[$platform])) {
        $u = preg_replace($patterns[$platform], '', $u);
    }
    return strtolower(trim($u));
}

function default_type(string $platform): string {
    $map = [
        'telegram'  => 'channel',
        'instagram' => 'profile',
        'tiktok'    => 'profile',
        'snapchat'  => 'profile',
        'discord'   => 'server',
    ];
    return isset($map[$platform]) ? $map[$platform] : 'profile';
}

switch ($action) {

    case 'list': {
        $user = require_user($pdo, $token);
        $stmt = $pdo->prepare(
            'SELECT id, platform, username, type, label, added_at, sort_order
             FROM handles WHERE user_id = ? ORDER BY sort_order ASC, added_at ASC'
        );
        $stmt->execute([$user['id']]);
        respond(true, ['handles' => $stmt->fetchAll()]);
    }

    case 'add': {
        $user     = require_user($pdo, $token);
        $platform = in_array($input['platform'] ?? '', PLATFORMS) ? $input['platform'] : 'telegram';
        $username = clean_username($input['username'] ?? '', $platform);
        $allowedTypes = PLATFORM_TYPES[$platform];
        $type     = in_array($input['type'] ?? '', $allowedTypes) ? $input['type'] : default_type($platform);
        $label    = trim($input['label'] ?? '') ?: null;

        if (!$username || !preg_match('/^[a-zA-Z0-9_.]{2,64}$/', $username))
            respond(false, ['error' => 'Invalid username format.'], 400);

        $dup = $pdo->prepare('SELECT id FROM handles WHERE user_id = ? AND platform = ? AND username = ?');
        $dup->execute([$user['id'], $platform, $username]);
        if ($dup->fetch()) respond(false, ['error' => 'Handle already added.'], 409);

        $maxOrder = $pdo->prepare('SELECT COALESCE(MAX(sort_order),0)+1 FROM handles WHERE user_id = ?');
        $maxOrder->execute([$user['id']]);
        $order = (int)$maxOrder->fetchColumn();

        $stmt = $pdo->prepare(
            'INSERT INTO handles (user_id, platform, username, type, label, sort_order)
             VALUES (?, ?, ?, ?, ?, ?)'
        );
        $stmt->execute([$user['id'], $platform, $username, $type, $label, $order]);
        $id = (int)$pdo->lastInsertId();

        respond(true, ['handle' => [
            'id'         => $id,
            'platform'   => $platform,
            'username'   => $username,
            'type'       => $type,
            'label'      => $label,
            'added_at'   => date('Y-m-d H:i:s'),
            'sort_order' => $order,
        ]]);
    }

    case 'remove': {
        $user = require_user($pdo, $token);
        $id   = (int)($input['id'] ?? 0);
        if (!$id) respond(false, ['error' => 'Missing id.'], 400);

        $sel = $pdo->prepare('SELECT username, type, platform FROM handles WHERE id = ? AND user_id = ?');
        $sel->execute([$id, $user['id']]);
        $row = $sel->fetch();
        if (!$row) respond(false, ['error' => 'Handle not found.'], 404);

        $stmt = $pdo->prepare('DELETE FROM handles WHERE id = ? AND user_id = ?');
        $stmt->execute([$id, $user['id']]);

        respond(true, ['message' => 'Removed.']);
    }

    case 'update_label': {
        $user  = require_user($pdo, $token);
        $id    = (int)($input['id'] ?? 0);
        $label = trim($input['label'] ?? '') ?: null;

        $stmt = $pdo->prepare('UPDATE handles SET label = ? WHERE id = ? AND user_id = ?');
        $stmt->execute([$label, $id, $user['id']]);
        respond(true, ['message' => 'Updated.']);
    }

    case 'reorder': {
        $user  = require_user($pdo, $token);
        $order = $input['order'] ?? [];
        $stmt  = $pdo->prepare('UPDATE handles SET sort_order = ? WHERE id = ? AND user_id = ?');
        foreach ($order as $i => $id) {
            $stmt->execute([$i, (int)$id, $user['id']]);
        }
        respond(true, ['message' => 'Reordered.']);
    }

    default:
        respond(false, ['error' => 'Unknown action.'], 400);
}
