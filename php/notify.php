<?php

require_once __DIR__ . '/helpers.php';
send_json_headers();

$input = json_decode(file_get_contents('php://input'), true) ?? [];
$action = $input['action'] ?? $_GET['action'] ?? '';
$token = $input['token'] ?? '';

switch ($action) {

    case 'get': {
        $user = require_user($pdo, $token);
$pdo = get_pdo();
        $stmt = $pdo->prepare('SELECT bot_token, chat_id, enabled, notify_login, notify_handle, notify_chat FROM telegram_settings WHERE user_id = ?');
        $stmt->execute([$user['id']]);
        $cfg = $stmt->fetch();

        if (!$cfg) {
            $cfg = [
                'bot_token' => '',
                'chat_id' => '',
                'enabled' => 0,
                'notify_login' => 1,
                'notify_handle' => 1,
                'notify_chat' => 0,
            ];
        }

        // The frontend never needs the full token; if user wants to update,
        // they re-paste it. This protects against accidental exposure via XSS.
        $token = $cfg['bot_token'] ?? '';
        $masked = $token ? str_repeat('•', max(0, strlen($token) - 6)) . substr($token, -6) : '';

        respond(true, [
            'configured' => (bool) $token,
            'bot_token_hint' => $masked,
            'chat_id' => $cfg['chat_id'] ?? '',
            'enabled' => (bool) $cfg['enabled'],
            'notify_login' => (bool) $cfg['notify_login'],
            'notify_handle' => (bool) $cfg['notify_handle'],
            'notify_chat' => (bool) $cfg['notify_chat'],
        ]);
    }

    case 'save': {
        $user = require_user($pdo, $token);

        $botToken = trim($input['bot_token'] ?? '');
        $chatId = trim($input['chat_id'] ?? '');
        $enabled = !empty($input['enabled']) ? 1 : 0;
        $notifyLogin = !empty($input['notify_login']) ? 1 : 0;
        $notifyHandle = !empty($input['notify_handle']) ? 1 : 0;
        $notifyChat = !empty($input['notify_chat']) ? 1 : 0;

        if ($botToken !== '' && !preg_match('/^\d{6,12}:[A-Za-z0-9_\-]{30,}$/', $botToken)) {
            respond(false, ['error' => 'Bot token format looks invalid.'], 400);
        }

        if ($chatId !== '' && !preg_match('/^(@[A-Za-z0-9_]{4,32}|-?\d{4,20})$/', $chatId)) {
            respond(false, ['error' => 'Chat ID format looks invalid.'], 400);
        }

        $existing = $pdo->prepare('SELECT bot_token FROM telegram_settings WHERE user_id = ?');
        $existing->execute([$user['id']]);
        $existingRow = $existing->fetch();

        $finalToken = $botToken !== '' ? $botToken : ($existingRow['bot_token'] ?? '');

        if ($enabled && (!$finalToken || !$chatId)) {
            respond(false, ['error' => 'Bot token and chat ID required to enable notifications.'], 400);
        }

        $stmt = $pdo->prepare(
            'INSERT INTO telegram_settings
             (user_id, bot_token, chat_id, enabled, notify_login, notify_handle, notify_chat)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
             bot_token=VALUES(bot_token),
             chat_id=VALUES(chat_id),
             enabled=VALUES(enabled),
             notify_login=VALUES(notify_login),
             notify_handle=VALUES(notify_handle),
             notify_chat=VALUES(notify_chat)'
        );
        $stmt->execute([
            $user['id'],
            $finalToken,
            $chatId,
            $enabled,
            $notifyLogin,
            $notifyHandle,
            $notifyChat,
        ]);

        respond(true, ['message' => 'Settings saved.']);
    }

    case 'test': {
        $user = require_user($pdo, $token);
        $stmt = $pdo->prepare('SELECT bot_token, chat_id FROM telegram_settings WHERE user_id = ?');
        $stmt->execute([$user['id']]);
        $cfg = $stmt->fetch();

        if (!$cfg || !$cfg['bot_token'] || !$cfg['chat_id']) {
            respond(false, ['error' => 'Save your bot token and chat ID first.'], 400);
        }

        $ok = telegram_send_raw(
            $pdo,
            (int) $user['id'],
            'test',
            $cfg['bot_token'],
            $cfg['chat_id'],
            "✅ <b>Gorilla MM test ping</b>\nIf you can read this, your bot is wired up correctly.\n" .
            "Time: " . date('Y-m-d H:i:s T')
        );

        if (!$ok) {
            respond(false, ['error' => 'Telegram rejected the test message. Double-check your token, chat ID, and that you started a chat with the bot.'], 502);
        }
        respond(true, ['message' => 'Test message sent.']);
    }

    case 'clear': {
        $user = require_user($pdo, $token);
        $pdo->prepare('DELETE FROM telegram_settings WHERE user_id = ?')->execute([$user['id']]);
        respond(true, ['message' => 'Settings cleared.']);
    }

    default:
        respond(false, ['error' => 'Unknown action.'], 400);
}
