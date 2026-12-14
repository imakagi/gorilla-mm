<?php

require_once __DIR__ . '/helpers.php';
$pdo = get_pdo();
send_json_headers();

session_start();

$input  = json_decode(file_get_contents('php://input'), true) ?? [];
$action = $input['action'] ?? $_GET['action'] ?? '';

function validate_username(string $u): ?string {
    $u = trim($u);
    if (!preg_match('/^[A-Za-z0-9_]{3,24}$/', $u)) {
        return 'Username must be 3-24 chars (letters, digits, underscore).';
    }

    $reserved = ['admin','root','system','twee','gorilla','gorillamm','support','help','official'];
    if (in_array(strtolower($u), $reserved, true)) {
        return 'That username is reserved.';
    }
    return null;
}

function username_taken(PDO $pdo, string $u, ?int $excludeId = null): bool {
    if ($excludeId) {
        $stmt = $pdo->prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ?');
        $stmt->execute([$u, $excludeId]);
    } else {
        $stmt = $pdo->prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)');
        $stmt->execute([$u]);
    }
    return (bool)$stmt->fetch();
}

function createSession(PDO $pdo, int $userId): string {
    $token = bin2hex(random_bytes(64));
    $expires = date('Y-m-d H:i:s', strtotime('+30 days'));
    $stmt = $pdo->prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)');
    $stmt->execute([$token, $userId, $expires]);
    return $token;
}

function getUserFromToken(PDO $pdo, string $token): ?array {
    $stmt = $pdo->prepare(
        'SELECT u.* FROM users u
         JOIN sessions s ON s.user_id = u.id
         WHERE s.id = ? AND s.expires_at > NOW()'
    );
    $stmt->execute([$token]);
    return $stmt->fetch() ?: null;
}

function validate_avatar(string $dataUrl): ?string {

    if (!preg_match(
            '#^data:image/(jpe?g|png|webp|gif)(;[^;,]+)*;base64,([A-Za-z0-9+/=\s]+)$#i',
            $dataUrl, $m)) {
        return 'Avatar must be a JPEG, PNG, WebP or GIF image.';
    }
    $b64 = preg_replace('/\s+/', '', $m[3]);
    $bin = base64_decode($b64, true);
    if ($bin === false) return 'Avatar image could not be decoded.';

    if (strlen($bin) > 1572864) return 'Avatar too large. Please choose a smaller image.';
    return null;
}

function generateTotpSecret(): string {
    $chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    $secret = '';
    for ($i = 0; $i < 16; $i++) $secret .= $chars[random_int(0, 31)];
    return $secret;
}

function base32Decode(string $secret): string {
    $chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    $secret = strtoupper($secret);
    $buffer = 0; $bufferLength = 0; $output = '';
    foreach (str_split($secret) as $char) {
        $pos = strpos($chars, $char);
        if ($pos === false) continue;
        $buffer = ($buffer << 5) | $pos;
        $bufferLength += 5;
        if ($bufferLength >= 8) {
            $bufferLength -= 8;
            $output .= chr(($buffer >> $bufferLength) & 0xFF);
        }
    }
    return $output;
}

function verifyTotp(string $secret, string $code): bool {
    $key = base32Decode($secret);
    $time = floor(time() / 30);
    for ($i = -1; $i <= 1; $i++) {
        $t = $time + $i;
        $msg = pack('J', $t);
        $hash = hash_hmac('sha1', $msg, $key, true);
        $offset = ord($hash[19]) & 0x0F;
        $otp = ((ord($hash[$offset]) & 0x7F) << 24)
             | ((ord($hash[$offset+1]) & 0xFF) << 16)
             | ((ord($hash[$offset+2]) & 0xFF) << 8)
             | ((ord($hash[$offset+3]) & 0xFF));
        $otp %= 1000000;
        if (str_pad((string)$otp, 6, '0', STR_PAD_LEFT) === $code) return true;
    }
    return false;
}

function sync_chat_nickname(PDO $pdo, int $userId, string $username): void {
    try {
        $pdo->prepare('UPDATE user_keys SET nickname = ? WHERE user_id = ?')
            ->execute([$username, $userId]);
    } catch (Throwable $e) {  }
}

switch ($action) {

    case 'register': {
        $email    = trim($input['email'] ?? '');
        $username = trim($input['username'] ?? '');
        $password = $input['password'] ?? '';

        if (!rate_limit_check('register_ip:' . client_ip(), 5, 3600))
            respond(false, ['error' => 'Too many sign-ups from your network. Please try again later.'], 429);

        if (!filter_var($email, FILTER_VALIDATE_EMAIL))
            respond(false, ['error' => 'Please enter a valid email address.'], 400);
        if (strlen($email) > 190)
            respond(false, ['error' => 'Email is too long.'], 400);
        if ($err = validate_username($username))
            respond(false, ['error' => $err], 400);
        if (strlen($password) < 8)
            respond(false, ['error' => 'Password must be at least 8 characters.'], 400);
        if (strlen($password) > 200)
            respond(false, ['error' => 'Password is too long.'], 400);

        try {
            $stmt = $pdo->prepare('SELECT id FROM users WHERE email = ?');
            $stmt->execute([$email]);
            if ($stmt->fetch())
                respond(false, ['error' => 'Email already registered. Try signing in instead.'], 409);

            if (username_taken($pdo, $username))
                respond(false, ['error' => 'That username is taken. Please pick another.'], 409);

            $hash = password_hash($password, PASSWORD_ARGON2ID);
            $stmt = $pdo->prepare('INSERT INTO users (email, username, password_hash) VALUES (?, ?, ?)');
            $stmt->execute([$email, $username, $hash]);
            $userId = (int)$pdo->lastInsertId();

            $pdo->prepare('UPDATE users SET last_login = NOW() WHERE id = ?')->execute([$userId]);
            $token = createSession($pdo, $userId);
        } catch (Throwable $e) {
            respond_error('Could not create your account. Please try again.', 'register: ' . $e->getMessage(), 503);
        }

        telegram_notify($pdo, $userId, 'login',
            "🆕 <b>New Gorilla MM account</b>\n" .
            "User: " . tg_escape($username) . "\n" .
            "Email: " . tg_escape(mask_email($email)) . "\n" .
            "When: " . date('Y-m-d H:i:s T')
        );

        respond(true, [
            'token'    => $token,
            'email'    => $email,
            'username' => $username,
            'avatar'   => null,
            'verified' => false,
        ]);
    }

    case 'login': {
        $identifier = trim($input['identifier'] ?? $input['email'] ?? '');
        $password   = $input['password'] ?? '';
        $totpCode   = $input['totp_code'] ?? $input['twofa_code'] ?? null;

        if ($identifier === '' || $password === '')
            respond(false, ['error' => 'Enter your username or email and password.'], 400);

        $ip = client_ip();
        if (!rate_limit_check('login_id:' . strtolower($identifier), 8, 600))
            respond(false, ['error' => 'Too many attempts. Please wait a few minutes and try again.'], 429);
        if (!rate_limit_check('login_ip:' . $ip, 20, 600))
            respond(false, ['error' => 'Too many attempts from your network. Please wait a few minutes.'], 429);

        try {
            if (filter_var($identifier, FILTER_VALIDATE_EMAIL)) {
                $stmt = $pdo->prepare('SELECT * FROM users WHERE email = ?');
            } else {
                $stmt = $pdo->prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?)');
            }
            $stmt->execute([$identifier]);
            $user = $stmt->fetch();
        } catch (Throwable $e) {
            respond_error('Service unavailable. Please try again.', 'login query: ' . $e->getMessage(), 503);
        }

        if (!$user || !password_verify($password, $user['password_hash']))
            respond(false, ['error' => 'Invalid username or password.'], 401);

        if ($user['two_fa_enabled']) {
            if (!$totpCode)
                respond(false, ['error' => 'Enter your 6-digit code.', 'need_2fa' => true, 'requires_2fa' => true], 401);
            if (!verifyTotp($user['two_fa_secret'], $totpCode))
                respond(false, ['error' => 'Invalid 2FA code.', 'need_2fa' => true, 'requires_2fa' => true], 401);
        }

        try {
            $pdo->prepare('UPDATE users SET last_login = NOW() WHERE id = ?')->execute([$user['id']]);
            $token = createSession($pdo, (int)$user['id']);
        } catch (Throwable $e) {
            respond_error('Could not start your session. Please try again.', 'session create: ' . $e->getMessage(), 503);
        }

        $ua = substr($_SERVER['HTTP_USER_AGENT'] ?? 'unknown', 0, 80);
        telegram_notify($pdo, (int)$user['id'], 'login',
            "🔐 <b>Sign-in</b>\n" .
            "User: " . tg_escape($user['username'] ?? mask_email($user['email'])) . "\n" .
            "IP: <code>" . tg_escape($ip) . "</code>\n" .
            "UA: " . tg_escape($ua) . "\n" .
            "When: " . date('Y-m-d H:i:s T')
        );

        respond(true, [
            'token'          => $token,
            'email'          => $user['email'],
            'username'       => $user['username'],
            'avatar'         => $user['avatar'],
            'verified'       => (bool)$user['verified'],
            'two_fa_enabled' => (bool)$user['two_fa_enabled'],
        ]);
    }

    case 'logout': {
        $token = $input['token'] ?? '';
        if ($token) $pdo->prepare('DELETE FROM sessions WHERE id = ?')->execute([$token]);
        respond(true, ['message' => 'Logged out.']);
    }

    case 'check': {
        $token = $input['token'] ?? '';
        $user  = $token ? getUserFromToken($pdo, $token) : null;
        if (!$user) respond(false, ['error' => 'Invalid or expired session.'], 401);
        respond(true, [
            'email'          => $user['email'],
            'username'       => $user['username'],
            'avatar'         => $user['avatar'],
            'verified'       => (bool)$user['verified'],
            'two_fa_enabled' => (bool)$user['two_fa_enabled'],
            'created_at'     => $user['created_at'],
            'last_login'     => $user['last_login'],

            'emergency_telegram' => $user['emergency_telegram'] ?? null,
        ]);
    }

    case 'update_profile': {
        $token = $input['token'] ?? '';
        $user  = $token ? getUserFromToken($pdo, $token) : null;
        if (!$user) respond(false, ['error' => 'Not authenticated.'], 401);

        $newUsername = isset($input['username']) ? trim($input['username']) : null;
        $newAvatar   = $input['avatar'] ?? null;

        $newEmergency = array_key_exists('emergency_telegram', $input)
            ? (string)$input['emergency_telegram']
            : null;

        $sets = [];
        $vals = [];

        try {
            if ($newUsername !== null && $newUsername !== $user['username']) {
                if ($err = validate_username($newUsername))
                    respond(false, ['error' => $err], 400);
                if (username_taken($pdo, $newUsername, (int)$user['id']))
                    respond(false, ['error' => 'That username is taken.'], 409);
                $sets[] = 'username = ?'; $vals[] = $newUsername;
            }

            if ($newAvatar !== null) {
                if ($newAvatar === '' || $newAvatar === false) {
                    $sets[] = 'avatar = NULL';
                } else {
                    if ($err = validate_avatar($newAvatar))
                        respond(false, ['error' => $err], 400);
                    $sets[] = 'avatar = ?'; $vals[] = $newAvatar;
                }
            }

            if ($newEmergency !== null) {
                $cleaned = trim($newEmergency);
                if ($cleaned === '') {

                    $sets[] = 'emergency_telegram = NULL';
                } else {

                    $cleaned = preg_replace('#^(https?://)?(t\.me/|telegram\.me/)#i', '', $cleaned);
                    // Strip leading @ then re-add it (canonical form)
                    $cleaned = ltrim($cleaned, '@');
                    if (!preg_match('/^[A-Za-z0-9_]{4,32}$/', $cleaned)) {
                        respond(false, [
                            'error' => 'Emergency Telegram handle must be 4-32 chars (letters, digits, underscores). Examples: @yourname, t.me/yourname.',
                        ], 400);
                    }
                    $sets[] = 'emergency_telegram = ?';
                    $vals[] = '@' . $cleaned;
                }
            }

            if (!$sets) respond(true, ['message' => 'Nothing to update.']);

            $vals[] = $user['id'];
            $pdo->prepare('UPDATE users SET ' . implode(', ', $sets) . ' WHERE id = ?')->execute($vals);

            if ($newUsername !== null && $newUsername !== $user['username']) {
                sync_chat_nickname($pdo, (int)$user['id'], $newUsername);
            }

            $stmt = $pdo->prepare('SELECT * FROM users WHERE id = ?');
            $stmt->execute([$user['id']]);
            $u = $stmt->fetch();
        } catch (Throwable $e) {
            respond_error('Could not update your profile. Please try again.', 'update_profile: ' . $e->getMessage(), 503);
        }

        respond(true, [
            'username' => $u['username'],
            'avatar'   => $u['avatar'],
            'verified' => (bool)$u['verified'],
            'emergency_telegram' => $u['emergency_telegram'] ?? null,
        ]);
    }

    case 'verify': {
        respond(false, [
            'error'    => 'This endpoint is disabled. Use the verification flow in /php/verify.php.',
            'redirect' => 'verify.php',
        ], 410);
    }

    case 'setup_2fa': {
        $token = $input['token'] ?? '';
        $user  = $token ? getUserFromToken($pdo, $token) : null;
        if (!$user) respond(false, ['error' => 'Not authenticated.'], 401);

        $secret = generateTotpSecret();
        $pdo->prepare('UPDATE users SET two_fa_secret = ? WHERE id = ?')->execute([$secret, $user['id']]);
        $label  = urlencode('GorillaMM:' . ($user['username'] ?: $user['email']));
        $issuer = urlencode('Gorilla MM');
        $otpUri = "otpauth://totp/{$label}?secret={$secret}&issuer={$issuer}&algorithm=SHA1&digits=6&period=30";
        respond(true, ['secret' => $secret, 'otp_uri' => $otpUri]);
    }

    case 'enable_2fa': {
        $token    = $input['token'] ?? '';
        $totpCode = $input['totp_code'] ?? '';
        $user     = $token ? getUserFromToken($pdo, $token) : null;
        if (!$user) respond(false, ['error' => 'Not authenticated.'], 401);
        if (!$user['two_fa_secret']) respond(false, ['error' => 'Run setup_2fa first.'], 400);
        if (!verifyTotp($user['two_fa_secret'], $totpCode))
            respond(false, ['error' => 'Invalid code — please try again.'], 401);

        $pdo->prepare('UPDATE users SET two_fa_enabled = 1 WHERE id = ?')->execute([$user['id']]);
        respond(true, ['message' => '2FA enabled.']);
    }

    case 'disable_2fa': {
        $token    = $input['token'] ?? '';
        $totpCode = $input['totp_code'] ?? '';
        $user     = $token ? getUserFromToken($pdo, $token) : null;
        if (!$user) respond(false, ['error' => 'Not authenticated.'], 401);
        if ($user['two_fa_enabled'] && !verifyTotp($user['two_fa_secret'], $totpCode))
            respond(false, ['error' => 'Invalid 2FA code.'], 401);

        $pdo->prepare('UPDATE users SET two_fa_enabled = 0, two_fa_secret = NULL WHERE id = ?')
            ->execute([$user['id']]);
        respond(true, ['message' => '2FA disabled.']);
    }

    case 'request_verification':
    case 'verify_code':
    case 'verification_status':
        respond(false, [
            'error'    => 'This endpoint moved to php/verify.php in v6.6.',
            'redirect' => 'verify.php',
        ], 410);

    case 'tg_status': {

        $token = getenv('GORILLA_TELEGRAM_BOT_TOKEN') ?: '';
        if ($token === '') {
            respond(true, ['configured' => false, 'bot_id' => null]);
        }

        $colon = strpos($token, ':');
        if ($colon === false || $colon === 0) {
            respond(true, ['configured' => false, 'bot_id' => null]);
        }
        $botId = (int)substr($token, 0, $colon);
        if ($botId <= 0) {
            respond(true, ['configured' => false, 'bot_id' => null]);
        }
        respond(true, ['configured' => true, 'bot_id' => $botId]);
    }

    case 'telegram_login': {

        $payload = $input['payload'] ?? null;
        if (!is_array($payload))
            respond(false, ['error' => 'Missing Telegram payload.'], 400);

        if (!rate_limit_check('tg_login_ip:' . client_ip(), 20, 600))
            respond(false, ['error' => 'Too many attempts from your network. Please wait a few minutes.'], 429);

        $botToken = getenv('GORILLA_TELEGRAM_BOT_TOKEN') ?: '';
        if ($botToken === '')
            respond(false, ['error' => 'Telegram sign-in is not configured.'], 503);

        if (!_gm_verify_tg_login_widget($payload, $botToken))
            respond(false, ['error' => 'Telegram signature check failed.'], 401);

        $authDate = (int)($payload['auth_date'] ?? 0);
        if ($authDate <= 0 || (time() - $authDate) > 86400)
            respond(false, ['error' => 'Telegram session expired. Please try again.'], 401);

        respond(true, _gm_telegram_authenticate($pdo, $payload));
    }

    case 'telegram_initdata': {

        $initData = (string)($input['init_data'] ?? '');
        if ($initData === '')
            respond(false, ['error' => 'Missing init_data.'], 400);

        if (!rate_limit_check('tg_init_ip:' . client_ip(), 30, 600))
            respond(false, ['error' => 'Too many attempts. Please wait a few minutes.'], 429);

        $botToken = getenv('GORILLA_TELEGRAM_BOT_TOKEN') ?: '';
        if ($botToken === '')
            respond(false, ['error' => 'Telegram sign-in is not configured.'], 503);

        $parsed = _gm_parse_and_verify_tg_initdata($initData, $botToken);
        if ($parsed === null)
            respond(false, ['error' => 'Telegram signature check failed.'], 401);

        $authDate = (int)($parsed['auth_date'] ?? 0);
        if ($authDate <= 0 || (time() - $authDate) > 86400)
            respond(false, ['error' => 'Telegram session expired. Please reopen the app.'], 401);

        // canonical fields out so _gm_telegram_authenticate sees the

        $userRaw = $parsed['user'] ?? '';
        $user    = is_string($userRaw) ? json_decode($userRaw, true) : null;
        if (!is_array($user) || empty($user['id']))
            respond(false, ['error' => 'Telegram user payload malformed.'], 400);

        $unified = [
            'id'         => (int)$user['id'],
            'username'   => isset($user['username'])   ? (string)$user['username']   : '',
            'first_name' => isset($user['first_name']) ? (string)$user['first_name'] : '',
            'last_name'  => isset($user['last_name'])  ? (string)$user['last_name']  : '',
            'photo_url'  => isset($user['photo_url'])  ? (string)$user['photo_url']  : '',
            'auth_date'  => $authDate,
        ];
        respond(true, _gm_telegram_authenticate($pdo, $unified));
    }

    case 'telegram_link': {

        $token   = $input['token']   ?? '';
        $payload = $input['payload'] ?? null;
        $user    = $token ? getUserFromToken($pdo, $token) : null;
        if (!$user) respond(false, ['error' => 'Not authenticated.'], 401);
        if (!is_array($payload)) respond(false, ['error' => 'Missing Telegram payload.'], 400);

        $botToken = getenv('GORILLA_TELEGRAM_BOT_TOKEN') ?: '';
        if ($botToken === '')
            respond(false, ['error' => 'Telegram linking is not configured.'], 503);
        if (!_gm_verify_tg_login_widget($payload, $botToken))
            respond(false, ['error' => 'Telegram signature check failed.'], 401);

        $tgId       = (int)($payload['id'] ?? 0);
        $tgUsername = trim((string)($payload['username'] ?? ''));
        if ($tgId <= 0)
            respond(false, ['error' => 'Telegram payload missing id.'], 400);

        $chk = $pdo->prepare('SELECT id FROM users WHERE telegram_id = ? AND id != ?');
        $chk->execute([$tgId, (int)$user['id']]);
        if ($chk->fetch())
            respond(false, ['error' => 'That Telegram account is already linked to a different user.'], 409);

        try {
            $pdo->prepare('UPDATE users SET telegram_id = ?, telegram_username = ? WHERE id = ?')
                ->execute([$tgId, $tgUsername !== '' ? $tgUsername : null, (int)$user['id']]);
        } catch (Throwable $e) {
            respond_error('Could not link Telegram. Please try again.', 'tg link: ' . $e->getMessage(), 503);
        }

        respond(true, [
            'message'           => 'Telegram linked.',
            'telegram_id'       => $tgId,
            'telegram_username' => $tgUsername,
        ]);
    }

    case 'telegram_unlink': {
        $token = $input['token'] ?? '';
        $user  = $token ? getUserFromToken($pdo, $token) : null;
        if (!$user) respond(false, ['error' => 'Not authenticated.'], 401);
        $pdo->prepare('UPDATE users SET telegram_id = NULL, telegram_username = NULL WHERE id = ?')
            ->execute([(int)$user['id']]);
        respond(true, ['message' => 'Telegram unlinked.']);
    }

    default:
        respond(false, ['error' => 'Unknown action.'], 400);
}

function _gm_verify_tg_login_widget(array $payload, string $botToken): bool {
    $given = (string)($payload['hash'] ?? '');
    if ($given === '' || strlen($given) !== 64 || !ctype_xdigit($given)) return false;

    $fields = $payload;
    unset($fields['hash']);
    ksort($fields);

    $lines = [];
    foreach ($fields as $k => $v) {
        // Telegram canonicalisation: scalars only; nested structures
        // never appear in Login Widget payloads but if one slipped in

        if (is_array($v) || is_object($v)) return false;
        $lines[] = $k . '=' . $v;
    }
    $dataCheck = implode("\n", $lines);
    $secret    = hash('sha256', $botToken, true);
    $expected  = hash_hmac('sha256', $dataCheck, $secret);
    return hash_equals($expected, strtolower($given));
}

function _gm_parse_and_verify_tg_initdata(string $initData, string $botToken): ?array {
    $parsed = [];
    foreach (explode('&', $initData) as $pair) {
        if ($pair === '') continue;
        $eq = strpos($pair, '=');
        if ($eq === false) return null;
        $k = urldecode(substr($pair, 0, $eq));
        $v = urldecode(substr($pair, $eq + 1));
        $parsed[$k] = $v;
    }
    $given = $parsed['hash'] ?? '';
    if (!is_string($given) || $given === '' || strlen($given) !== 64 || !ctype_xdigit($given)) return null;

    $fields = $parsed;
    unset($fields['hash']);
    ksort($fields);
    $lines = [];
    foreach ($fields as $k => $v) $lines[] = $k . '=' . $v;
    $dataCheck = implode("\n", $lines);

    $secret   = hash_hmac('sha256', $botToken, 'WebAppData', true);
    $expected = hash_hmac('sha256', $dataCheck, $secret);
    if (!hash_equals($expected, strtolower($given))) return null;

    return $parsed;
}

function _gm_telegram_authenticate(PDO $pdo, array $tg): array {
    $tgId       = (int)($tg['id'] ?? 0);
    $tgUsername = trim((string)($tg['username'] ?? ''));
    $tgFirst    = trim((string)($tg['first_name'] ?? ''));
    $tgLast     = trim((string)($tg['last_name'] ?? ''));
    $tgPhoto    = trim((string)($tg['photo_url'] ?? ''));
    if ($tgId <= 0) {
        respond(false, ['error' => 'Telegram payload missing id.'], 400);
    }

    $stmt = $pdo->prepare('SELECT * FROM users WHERE telegram_id = ?');
    $stmt->execute([$tgId]);
    $user = $stmt->fetch();

    if (!$user && $tgUsername !== '') {
        $stmt = $pdo->prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?) AND telegram_id IS NULL');
        $stmt->execute([$tgUsername]);
        $candidate = $stmt->fetch();
        if ($candidate) {
            $pdo->prepare('UPDATE users SET telegram_id = ?, telegram_username = ? WHERE id = ?')
                ->execute([$tgId, $tgUsername, (int)$candidate['id']]);
            $stmt = $pdo->prepare('SELECT * FROM users WHERE id = ?');
            $stmt->execute([(int)$candidate['id']]);
            $user = $stmt->fetch();
        }
    }

    if (!$user) {

        $desired = $tgUsername !== '' ? $tgUsername : ('tg_' . $tgId);

        $desired = preg_replace('/[^A-Za-z0-9_]/', '_', $desired);
        $desired = substr($desired, 0, 24);
        if (strlen($desired) < 3) $desired = 'tg_' . $tgId;

        $finalUsername = $desired;
        $i = 2;
        while (username_taken($pdo, $finalUsername)) {
            $suffix = '_' . $i;
            $finalUsername = substr($desired, 0, 24 - strlen($suffix)) . $suffix;
            $i++;
            if ($i > 100) {
                $finalUsername = 'tg_' . $tgId . '_' . random_int(1000, 9999);
                break;
            }
        }

        $email = 'tg' . $tgId . '@telegram.invalid';

        // Random password hash they can never use (Telegram is their

        $hash = password_hash(bin2hex(random_bytes(32)), PASSWORD_ARGON2ID);

        try {
            $pdo->prepare(
                'INSERT INTO users (email, username, password_hash, telegram_id, telegram_username, avatar)
                 VALUES (?, ?, ?, ?, ?, ?)'
            )->execute([
                $email, $finalUsername, $hash, $tgId,
                $tgUsername !== '' ? $tgUsername : null,
                $tgPhoto !== '' ? $tgPhoto : null,
            ]);
        } catch (Throwable $e) {
            respond_error('Could not create your account.', 'tg insert: ' . $e->getMessage(), 503);
        }
        $userId = (int)$pdo->lastInsertId();

        telegram_notify($pdo, $userId, 'login',
            "🆕 <b>New Gorilla MM account (Telegram)</b>\n" .
            "User: " . tg_escape($finalUsername) . "\n" .
            "TG: " . tg_escape($tgUsername !== '' ? '@' . $tgUsername : '(no @)') . " · id <code>" . $tgId . "</code>\n" .
            "When: " . date('Y-m-d H:i:s T')
        );

        $stmt = $pdo->prepare('SELECT * FROM users WHERE id = ?');
        $stmt->execute([$userId]);
        $user = $stmt->fetch();
    } else {

        // tracks the user's current handle — but never overwrite the

        if ($tgUsername !== '' && $tgUsername !== ($user['telegram_username'] ?? '')) {
            $pdo->prepare('UPDATE users SET telegram_username = ? WHERE id = ?')
                ->execute([$tgUsername, (int)$user['id']]);
            $user['telegram_username'] = $tgUsername;
        }
    }

    try {
        $pdo->prepare('UPDATE users SET last_login = NOW() WHERE id = ?')->execute([(int)$user['id']]);
        $token = createSession($pdo, (int)$user['id']);
    } catch (Throwable $e) {
        respond_error('Could not start your session.', 'tg session: ' . $e->getMessage(), 503);
    }

    return [
        'token'          => $token,
        'email'          => $user['email'],
        'username'       => $user['username'],
        'avatar'         => $user['avatar'],
        'verified'       => (bool)$user['verified'],
        'two_fa_enabled' => (bool)$user['two_fa_enabled'],
        'via'            => 'telegram',
    ];
}
