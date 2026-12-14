<?php

require_once __DIR__ . '/helpers.php';
require_once __DIR__ . '/chains.php';
send_json_headers();

$pdo    = get_pdo();
$input  = json_decode(file_get_contents('php://input'), true) ?? [];
$action = $input['action'] ?? $_GET['action'] ?? '';
$token  = $input['token']  ?? '';

try {
    switch ($action) {
        case 'list': {
            $user = require_user($pdo, $token);
            $stmt = $pdo->prepare(
                'SELECT id, chain, address, label, is_default, created_at
                 FROM user_wallets WHERE user_id = ? ORDER BY chain, is_default DESC, id ASC'
            );
            $stmt->execute([(int)$user['id']]);
            $wallets = array_map(function ($w) {
                return [
                    'id'         => (int)$w['id'],
                    'chain'      => $w['chain'],
                    'address'    => $w['address'],
                    'label'      => $w['label'],
                    'is_default' => (bool)$w['is_default'],
                    'created_at' => $w['created_at'],
                ];
            }, $stmt->fetchAll());
            respond(true, ['wallets' => $wallets]);
        }

        case 'add': {
            $user    = require_user($pdo, $token);
            $chain   = trim($input['chain']   ?? '');

            $address = preg_replace('/\s+/', '', (string)($input['address'] ?? ''));
            $label   = trim($input['label']   ?? '');

            if (!chain_meta($chain))
                respond(false, ['error' => 'Pick a supported chain.'], 400);
            if (!chain_validate_address($chain, $address))
                respond(false, ['error' => 'That doesn\'t look like a valid ' . chain_meta($chain)['name'] . ' address.'], 400);
            if ($label !== '' && strlen($label) > 60)
                respond(false, ['error' => 'Label is too long.'], 400);

            $chk = $pdo->prepare('SELECT COUNT(*) AS n FROM user_wallets WHERE user_id = ? AND chain = ?');
            $chk->execute([(int)$user['id'], $chain]);
            $isFirst = ((int)$chk->fetch()['n']) === 0;

            try {
                $stmt = $pdo->prepare(
                    'INSERT INTO user_wallets (user_id, chain, address, label, is_default)
                     VALUES (?, ?, ?, ?, ?)'
                );
                $stmt->execute([(int)$user['id'], $chain, $address, $label ?: null, $isFirst ? 1 : 0]);
            } catch (PDOException $e) {
                if ((int)$e->getCode() === 23000) {
                    respond(false, ['error' => 'You\'ve already saved that address.'], 409);
                }
                throw $e;
            }
            respond(true, ['id' => (int)$pdo->lastInsertId()]);
        }

        case 'remove': {
            $user = require_user($pdo, $token);
            $id   = (int)($input['id'] ?? 0);
            if (!$id) respond(false, ['error' => 'Missing id.'], 400);
            $stmt = $pdo->prepare('DELETE FROM user_wallets WHERE id = ? AND user_id = ?');
            $stmt->execute([$id, (int)$user['id']]);
            respond(true, ['removed' => $stmt->rowCount() > 0]);
        }

        case 'set_default': {
            $user = require_user($pdo, $token);
            $id   = (int)($input['id'] ?? 0);
            if (!$id) respond(false, ['error' => 'Missing id.'], 400);

            $stmt = $pdo->prepare('SELECT chain FROM user_wallets WHERE id = ? AND user_id = ?');
            $stmt->execute([$id, (int)$user['id']]);
            $row = $stmt->fetch();
            if (!$row) respond(false, ['error' => 'Wallet not found.'], 404);

            $pdo->prepare('UPDATE user_wallets SET is_default = 0 WHERE user_id = ? AND chain = ?')
                ->execute([(int)$user['id'], $row['chain']]);
            $pdo->prepare('UPDATE user_wallets SET is_default = 1 WHERE id = ? AND user_id = ?')
                ->execute([$id, (int)$user['id']]);
            respond(true, ['id' => $id]);
        }

        default:
            respond(false, ['error' => 'Unknown action.'], 400);
    }
} catch (PDOException $e) {
    error_log('[gorilla/wallets] PDO: ' . $e->getMessage());
    respond(false, ['error' => 'Service unavailable. Please try again in a moment.'], 503);
} catch (Throwable $e) {
    error_log('[gorilla/wallets] ' . $e->getMessage());
    respond(false, ['error' => 'Something went wrong. Please try again.'], 500);
}
