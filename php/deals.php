<?php

require_once __DIR__ . '/helpers.php';
require_once __DIR__ . '/chains.php';
send_json_headers();

$pdo    = get_pdo();
$input  = json_decode(file_get_contents('php://input'), true) ?? [];
$action = $input['action'] ?? $_GET['action'] ?? '';
$token  = $input['token']  ?? '';


// Atomic transition: the status guard lives in the UPDATE itself, so two
// concurrent requests cannot both move the same deal.
function transition(PDO $pdo, int $dealId, string $to, array $from): void {
    $in = implode(',', array_fill(0, count($from), '?'));
    $stmt = $pdo->prepare("UPDATE deals SET status = ? WHERE id = ? AND status IN ($in)");
    $stmt->execute(array_merge([$to, $dealId], $from));
    if ($stmt->rowCount() === 0)
        respond(false, ['error' => 'Deal state changed. Reload and try again.'], 409);
}

function deal_slug(): string {
    return 'd_' . bin2hex(random_bytes(6));
}

/* Build canonical (deterministic) string of deal terms — this is what
   each party signs. Order matters; do not reorder fields. */
function canonical_terms(array $d): string {
    return json_encode([
        'v'             => 1,
        'public_id'     => $d['public_id'],
        'initiator_id'  => (int)$d['initiator_id'],
        'counter_id'    => (int)$d['counter_id'],
        'role_initiator'=> $d['role_initiator'],
        'chain'         => $d['chain'],
        'asset_symbol'  => $d['asset_symbol'],
        'amount'        => (string)$d['amount'],
        'seller_address'=> $d['seller_address'],
        'description'   => $d['description'],
        'deadline_at'   => $d['deadline_at'] ?? null,
        'created_at'    => $d['created_at'],
    ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
}

function deal_buyer_id(array $deal): int {
    return $deal['role_initiator'] === 'buyer'
        ? (int)$deal['initiator_id']
        : (int)$deal['counter_id'];
}
function deal_seller_id(array $deal): int {
    return $deal['role_initiator'] === 'seller'
        ? (int)$deal['initiator_id']
        : (int)$deal['counter_id'];
}

function load_deal_by_public(PDO $pdo, string $publicId): ?array {
    $stmt = $pdo->prepare('SELECT * FROM deals WHERE public_id = ?');
    $stmt->execute([$publicId]);
    return $stmt->fetch() ?: null;
}

function user_can_view_deal(array $user, array $deal): bool {
    return (int)$user['id'] === (int)$deal['initiator_id']
        || (int)$user['id'] === (int)$deal['counter_id'];
}

function deal_event(PDO $pdo, int $dealId, ?int $actorId, string $kind, ?array $payload = null): void {
    try {
        $stmt = $pdo->prepare(
            'INSERT INTO deal_events (deal_id, actor_id, event_kind, payload) VALUES (?,?,?,?)'
        );
        $stmt->execute([$dealId, $actorId, $kind, $payload ? json_encode($payload) : null]);
    } catch (Throwable $e) {  }
}

function seeds_init(PDO $pdo, int $dealId, string $termsHash): array {

    $serverSeed = bin2hex(random_bytes(32));
    $serverHash = hash('sha256', $serverSeed);
    try {
        $pdo->prepare(
            'INSERT INTO deal_seeds (deal_id, server_seed, server_seed_hash, terms_hash)
             VALUES (?, ?, ?, ?)'
        )->execute([$dealId, $serverSeed, $serverHash, $termsHash]);
    } catch (Throwable $e) {
        // Idempotent: if a row already exists (e.g. retry after a partial
        // write) we just leave the existing one alone — never overwrite a

        error_log('[gorilla/seeds] init skipped: ' . $e->getMessage());
    }
    return ['server_seed_hash' => $serverHash];
}

function seeds_set_client_seed(PDO $pdo, int $dealId, int $userId, int $initiatorId, string $clientSeed): void {
    if (!preg_match('/^[0-9a-f]{32,128}$/i', $clientSeed)) return;
    $col = ($userId === $initiatorId) ? 'client_seed_initiator' : 'client_seed_counter';

    $pdo->prepare("UPDATE deal_seeds SET $col = ? WHERE deal_id = ? AND ($col IS NULL OR $col = '')")
        ->execute([strtolower($clientSeed), $dealId]);
}

function seeds_reveal(PDO $pdo, int $dealId): void {

    $row = $pdo->prepare('SELECT * FROM deal_seeds WHERE deal_id = ?');
    $row->execute([$dealId]);
    $s = $row->fetch();
    if (!$s) return;
    if ((int)$s['is_revealed'] === 1) return; // already revealed — never re-do
    $combined = null;
    if (!empty($s['server_seed']) && !empty($s['client_seed_initiator']) && !empty($s['client_seed_counter']) && !empty($s['terms_hash'])) {
        $combined = hash('sha256',
            $s['server_seed'] . '|' .
            $s['client_seed_initiator'] . '|' .
            $s['client_seed_counter'] . '|' .
            $s['terms_hash']
        );
    }
    $pdo->prepare(
        'UPDATE deal_seeds
         SET is_revealed = 1, revealed_at = NOW(), combined_fingerprint = ?
         WHERE deal_id = ?'
    )->execute([$combined, $dealId]);
}

/* Returns the public-shape seed proof for a deal. NEVER returns the raw
   server seed unless is_revealed = 1. */
function seeds_to_public(PDO $pdo, int $dealId): ?array {
    $row = $pdo->prepare('SELECT * FROM deal_seeds WHERE deal_id = ?');
    $row->execute([$dealId]);
    $s = $row->fetch();
    if (!$s) return null;
    $isRevealed = (int)$s['is_revealed'] === 1;
    return [
        'server_seed_hash'      => $s['server_seed_hash'],

        'server_seed'           => $isRevealed ? $s['server_seed'] : null,
        'client_seed_initiator' => $s['client_seed_initiator'],
        'client_seed_counter'   => $s['client_seed_counter'],
        'terms_hash'            => $s['terms_hash'],
        'combined_fingerprint'  => $s['combined_fingerprint'],
        'is_revealed'           => $isRevealed,
        'revealed_at'           => $s['revealed_at'],
        'created_at'            => $s['created_at'],
    ];
}

function save_listing_meta(PDO $pdo, int $dealId, array $listing): void {

    $cat = strtolower(trim((string)($listing['category'] ?? '')));
    $allowedCats = ['goods','services','digital','account','code','other'];
    if (!in_array($cat, $allowedCats, true)) $cat = null;

    $cond = strtolower(trim((string)($listing['condition'] ?? '')));
    $allowedCond = ['new','used-likenew','used-good','used-fair','n/a'];
    if (!in_array($cond, $allowedCond, true)) $cond = null;

    $del = strtolower(trim((string)($listing['delivery_method'] ?? '')));
    $allowedDel = ['digital','shipping','pickup','inperson','n/a'];
    if (!in_array($del, $allowedDel, true)) $del = null;

    $title = mb_substr(trim((string)($listing['title'] ?? '')), 0, 120);
    $title = $title === '' ? null : $title;

    $eta = $listing['delivery_eta_days'] ?? null;
    $eta = is_numeric($eta) ? max(0, min(365, (int)$eta)) : null;

    $extra = isset($listing['extra']) && is_array($listing['extra']) ? $listing['extra'] : null;
    $extraJson = $extra ? json_encode($extra, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) : null;
    if ($extraJson !== null && strlen($extraJson) > 8000) $extraJson = null;

    $pdo->prepare(
        'INSERT INTO deal_listing_meta
            (deal_id, title, category, condition_text, delivery_method, delivery_eta_days, extra_json)
         VALUES (?,?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE
            title             = VALUES(title),
            category          = VALUES(category),
            condition_text    = VALUES(condition_text),
            delivery_method   = VALUES(delivery_method),
            delivery_eta_days = VALUES(delivery_eta_days),
            extra_json        = VALUES(extra_json)'
    )->execute([$dealId, $title, $cat, $cond, $del, $eta, $extraJson]);

    if (isset($listing['images']) && is_array($listing['images'])) {
        $pdo->prepare('DELETE FROM deal_listing_images WHERE deal_id = ?')->execute([$dealId]);
        $pos = 0;
        foreach ($listing['images'] as $img) {
            if ($pos >= 8) break;
            $b64 = '';
            $mime = 'image/jpeg';
            if (isset($img['data_url']) && is_string($img['data_url'])) {

                if (preg_match('#^data:([^;]+);base64,(.+)$#s', $img['data_url'], $mm)) {
                    $mime = $mm[1];
                    $b64  = $mm[2];
                }
            } elseif (isset($img['b64']) && is_string($img['b64'])) {
                $b64 = $img['b64'];
                if (isset($img['mime_type']) && is_string($img['mime_type'])) {
                    $mime = $img['mime_type'];
                }
            }
            if ($b64 === '') continue;

            if (strpos($mime, 'image/') !== 0) continue;

            if (strlen($b64) > 1_500_000) continue;
            $caption = mb_substr(trim((string)($img['caption'] ?? '')), 0, 200);
            $caption = $caption === '' ? null : $caption;
            $pdo->prepare(
                'INSERT INTO deal_listing_images (deal_id, position, mime_type, image_data, caption)
                 VALUES (?,?,?,?,?)'
            )->execute([$dealId, $pos, $mime, $b64, $caption]);
            $pos++;
        }
    }
}

function listing_to_public(PDO $pdo, int $dealId): ?array {
    $row = $pdo->prepare('SELECT * FROM deal_listing_meta WHERE deal_id = ?');
    $row->execute([$dealId]);
    $m = $row->fetch();
    if (!$m) return null;
    $imgStmt = $pdo->prepare(
        'SELECT id, position, mime_type, image_data, caption, created_at
         FROM deal_listing_images WHERE deal_id = ? ORDER BY position ASC, id ASC'
    );
    $imgStmt->execute([$dealId]);
    $images = [];
    foreach ($imgStmt->fetchAll() as $img) {
        $images[] = [
            'id'         => (int)$img['id'],
            'position'   => (int)$img['position'],

            'data_url'   => 'data:' . $img['mime_type'] . ';base64,' . $img['image_data'],
            'caption'    => $img['caption'],
        ];
    }
    return [
        'title'             => $m['title'],
        'category'          => $m['category'],
        'condition'         => $m['condition_text'],
        'delivery_method'   => $m['delivery_method'],
        'delivery_eta_days' => $m['delivery_eta_days'] !== null ? (int)$m['delivery_eta_days'] : null,
        'extra'             => $m['extra_json'] ? json_decode($m['extra_json'], true) : null,
        'images'            => $images,
        'updated_at'        => $m['updated_at'],
    ];
}

function deal_to_public(PDO $pdo, array $d, int $viewerId): array {
    $other = $viewerId === (int)$d['initiator_id'] ? (int)$d['counter_id'] : (int)$d['initiator_id'];
    $stmt = $pdo->prepare('SELECT id, username, avatar, verified FROM users WHERE id IN (?, ?)');
    $stmt->execute([(int)$d['initiator_id'], (int)$d['counter_id']]);
    $users = [];
    foreach ($stmt->fetchAll() as $u) $users[(int)$u['id']] = $u;

    $sigStmt = $pdo->prepare('SELECT user_id, signed_at FROM deal_signatures WHERE deal_id = ?');
    $sigStmt->execute([(int)$d['id']]);
    $sigs = [];
    foreach ($sigStmt->fetchAll() as $s) $sigs[(int)$s['user_id']] = $s['signed_at'];

    $buyerId = deal_buyer_id($d);
    $sellerId = deal_seller_id($d);

    $disputeAvailableAt    = null;
    $disputeAvailableUntil = null;
    if ($d['status'] === 'completed') {
        $confirmStmt = $pdo->prepare(
            'SELECT created_at FROM deal_events
              WHERE deal_id = ? AND event_kind = "completed"
              ORDER BY id ASC LIMIT 1'
        );
        $confirmStmt->execute([(int)$d['id']]);
        $confirmedAt = $confirmStmt->fetchColumn();
        if (!$confirmedAt) $confirmedAt = $d['updated_at'] ?: $d['created_at'];
        $disputeAvailableUntil = date('Y-m-d H:i:s', strtotime($confirmedAt) + 5 * 3600);
    }

    return [
        'public_id'      => $d['public_id'],
        'status'         => $d['status'],
        'chain'          => $d['chain'],
        'asset_symbol'   => $d['asset_symbol'],
        'amount'         => $d['amount'],
        'seller_address' => $d['seller_address'],

        'memo'           => ton_deal_memo($d['public_id']),
        'description'    => $d['description'],
        'deadline_at'    => $d['deadline_at'],
        'created_at'     => $d['created_at'],
        'updated_at'     => $d['updated_at'],
        'tx_hash'        => $d['tx_hash'],
        'tx_verified'    => (bool)$d['tx_verified'],
        // Dispute timing (see comment above the assignment block):

        'dispute_available_at'    => $disputeAvailableAt,
        'dispute_available_until' => $disputeAvailableUntil,

        'cancel_available_at' => (function() use ($d) {
            if ($d['status'] !== 'accepted') return null;
            $ts = strtotime($d['created_at']) + 86400;
            return $ts > time() ? date('Y-m-d H:i:s', $ts) : null;
        })(),
        'role_initiator' => $d['role_initiator'],
        'i_am'           => $viewerId === (int)$d['initiator_id']
                                ? $d['role_initiator']
                                : ($d['role_initiator'] === 'buyer' ? 'seller' : 'buyer'),
        'buyer'          => user_card($users[$buyerId]  ?? null, isset($sigs[$buyerId])),
        'seller'         => user_card($users[$sellerId] ?? null, isset($sigs[$sellerId])),
        'arbiter_decision' => $d['arbiter_decision'],
        'arbiter_split_buyer_pct' => $d['arbiter_split_buyer_pct'],
        'arbiter_notes' => $d['arbiter_notes'],
        // Embed the listing metadata so the deal page never needs a second

        'listing'        => listing_to_public($pdo, (int)$d['id']),
    ];
}
function user_card(?array $u, bool $signed): array {
    if (!$u) return ['username' => null, 'avatar' => null, 'verified' => false, 'signed' => $signed];
    return [
        'username' => $u['username'],
        'avatar'   => $u['avatar'],
        'verified' => (bool)$u['verified'],
        'signed'   => $signed,
    ];
}

try {
    switch ($action) {

        case 'create': {
            $user = require_user($pdo, $token);
            $counterUsername = trim($input['counter_username'] ?? '');

            if ($counterUsername !== '' && $counterUsername[0] === '@') {
                $counterUsername = ltrim($counterUsername, '@');
            }
            $role            = $input['role'] ?? '';

            // contract — we never trust a client-supplied seller_address

            $chain           = 'ton';
            $amount          = trim((string)($input['amount'] ?? '0'));

            $amount          = str_replace([' ', ','], ['', '.'], $amount);

            if (substr_count($amount, '.') > 1) {
                $first = strpos($amount, '.');
                $amount = substr($amount, 0, $first + 1) . str_replace('.', '', substr($amount, $first + 1));
            }
            $description     = trim($input['description'] ?? '');
            $deadline        = $input['deadline_at'] ?? null;

            if (!in_array($role, ['buyer', 'seller'], true))
                respond(false, ['error' => 'Pick whether you are buyer or seller.'], 400);
            if ($counterUsername === '')
                respond(false, ['error' => 'Enter the other party\'s username.'], 400);
            if (strcasecmp($counterUsername, $user['username'] ?? '') === 0)
                respond(false, ['error' => 'You can\'t deal with yourself.'], 400);

            $meta = chain_meta($chain);
            if (!$meta)
                respond(false, ['error' => 'GRAM support is currently offline. Please try again shortly.'], 503);

            if (!preg_match('/^\d+(\.\d+)?$/', $amount) || (float)$amount <= 0)
                respond(false, ['error' => 'Enter a valid amount greater than zero.'], 400);

            $sellerAddress = ton_escrow_address();
            if ($sellerAddress === '')
                respond(false, ['error' => 'Escrow contract not configured. Contact support.'], 503);

            if ($description === '' || strlen($description) > 500)
                respond(false, ['error' => 'Describe what\'s being delivered (1-500 chars).'], 400);

            if ($deadline) {
                $ts = strtotime($deadline);
                if (!$ts || $ts < time()) respond(false, ['error' => 'Deadline must be in the future.'], 400);
                $deadline = date('Y-m-d H:i:s', $ts);
            } else {
                $deadline = null;
            }

            $stmt = $pdo->prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?)');
            $stmt->execute([$counterUsername]);
            $counter = $stmt->fetch();
            if (!$counter) respond(false, ['error' => 'No Gorilla MM user with that username.'], 404);

            if (empty($user['username']))
                respond(false, ['error' => 'Set a username on your profile first.'], 400);

            $publicId = deal_slug();
            $stmt = $pdo->prepare(
                'INSERT INTO deals
                 (public_id, initiator_id, counter_id, role_initiator,
                  chain, asset_symbol, amount, seller_address, description, deadline_at, status)
                 VALUES (?,?,?,?,?,?,?,?,?,?,"proposed")'
            );
            $stmt->execute([
                $publicId, (int)$user['id'], (int)$counter['id'], $role,
                $chain, $meta['symbol'], $amount, $sellerAddress, $description, $deadline,
            ]);
            $dealId = (int)$pdo->lastInsertId();
            deal_event($pdo, $dealId, (int)$user['id'], 'created');

            // Build canonical doc up front — the same string both parties

            $stmt = $pdo->prepare('SELECT * FROM deals WHERE id = ?');
            $stmt->execute([$dealId]);
            $deal = $stmt->fetch();
            $canonical = canonical_terms($deal);
            $termsHash = hash('sha256', $canonical);

            seeds_init($pdo, $dealId, $termsHash);

            $initiatorClientSeed = trim((string)($input['client_seed'] ?? ''));
            if ($initiatorClientSeed !== '' && preg_match('/^[0-9a-f]{32,128}$/i', $initiatorClientSeed)) {
                seeds_set_client_seed($pdo, $dealId, (int)$user['id'], (int)$user['id'], $initiatorClientSeed);
            }

            $listing = $input['listing'] ?? null;
            if ($role === 'seller' && is_array($listing)) {
                save_listing_meta($pdo, $dealId, $listing);
            }

            app_notify(
                $pdo, (int)$counter['id'], 'deal_proposed',
                'New deal proposal from @' . $user['username'],
                'Amount: ' . $amount . ' ' . $meta['symbol'] . ' · ' . mb_substr($description, 0, 120),
                'deal.html?id=' . $publicId
            );

            respond(true, [
                'public_id'      => $publicId,
                'canonical_doc'  => $canonical,
                'deal'           => deal_to_public($pdo, $deal, (int)$user['id']),
            ]);
        }

        case 'sign': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['public_id'] ?? '');
            $signedDoc = $input['signed_doc'] ?? '';
            $signature = $input['signature'] ?? '';
            $keyFpr    = $input['key_fpr']   ?? '';

            if ($publicId === '' || $signedDoc === '' || $signature === '' || $keyFpr === '')
                respond(false, ['error' => 'Missing signature fields.'], 400);

            $deal = load_deal_by_public($pdo, $publicId);
            if (!$deal || !user_can_view_deal($user, $deal))
                respond(false, ['error' => 'Deal not found.'], 404);

            $expected = canonical_terms($deal);
            if ($signedDoc !== $expected)
                respond(false, ['error' => 'The terms you signed don\'t match the current deal.'], 409);

            $stmt = $pdo->prepare(
                'INSERT INTO deal_signatures (deal_id, user_id, signed_doc, signature, key_fpr)
                 VALUES (?,?,?,?,?)
                 ON DUPLICATE KEY UPDATE signed_doc = VALUES(signed_doc),
                                         signature  = VALUES(signature),
                                         key_fpr    = VALUES(key_fpr),
                                         signed_at  = NOW()'
            );
            $stmt->execute([(int)$deal['id'], (int)$user['id'], $signedDoc, $signature, $keyFpr]);
            deal_event($pdo, (int)$deal['id'], (int)$user['id'], 'signed');

            respond(true, ['public_id' => $publicId]);
        }

        case 'accept': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['public_id'] ?? '');
            $deal = load_deal_by_public($pdo, $publicId);
            if (!$deal || !user_can_view_deal($user, $deal))
                respond(false, ['error' => 'Deal not found.'], 404);

            if ((int)$user['id'] !== (int)$deal['counter_id'])
                respond(false, ['error' => 'Only the counterparty can accept.'], 403);
            if ($deal['status'] !== 'proposed')
                respond(false, ['error' => 'Deal is not pending acceptance.'], 409);

            $stmt = $pdo->prepare('SELECT user_id FROM deal_signatures WHERE deal_id = ?');
            $stmt->execute([(int)$deal['id']]);
            $signers = array_map('intval', array_column($stmt->fetchAll(), 'user_id'));
            $needSign = !in_array((int)$user['id'], $signers, true);
            $needInitiator = !in_array((int)$deal['initiator_id'], $signers, true);
            if ($needSign || $needInitiator) {
                respond(false, [
                    'error'         => 'Both parties must sign the terms first.',
                    'canonical_doc' => canonical_terms($deal),
                    'need_sign'     => $needSign,
                ], 409);
            }

            transition($pdo, (int)$deal['id'], 'accepted', ['proposed']);
            deal_event($pdo, (int)$deal['id'], (int)$user['id'], 'accepted');

            deal_event($pdo, (int)$deal['id'], (int)$user['id'], 'chat_unlocked');

            $initStmt = $pdo->prepare('SELECT username FROM users WHERE id = ?');
            $initStmt->execute([(int)$deal['initiator_id']]);
            $initUser = $initStmt->fetch();
            app_notify(
                $pdo, (int)$deal['initiator_id'], 'deal_accepted',
                'Deal accepted by @' . $user['username'],
                'Chat is now unlocked. If you are the buyer, pay to lock the deal in.',
                'deal.html?id=' . $publicId
            );

            $deal = load_deal_by_public($pdo, $publicId);
            respond(true, ['deal' => deal_to_public($pdo, $deal, (int)$user['id'])]);
        }

        case 'cancel': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['public_id'] ?? '');
            $deal = load_deal_by_public($pdo, $publicId);
            if (!$deal || !user_can_view_deal($user, $deal))
                respond(false, ['error' => 'Deal not found.'], 404);
            if (!in_array($deal['status'], ['proposed', 'accepted'], true))
                respond(false, ['error' => 'You can only cancel before funding.'], 409);

            $isInitiator = ((int)$user['id'] === (int)$deal['initiator_id']);
            if ($deal['status'] === 'proposed') {
                if (!$isInitiator) {
                    respond(false, [
                        'error' => 'Only the proposer can cancel an un-accepted deal. If you don\'t want to proceed, simply don\'t accept.',
                    ], 403);
                }

            } else {

                $createdTs   = strtotime($deal['created_at']);
                $availableTs = $createdTs + 86400;
                if (time() < $availableTs) {
                    respond(false, [
                        'error'              => 'Cancel is locked for 24 hours after a deal is created. This protects both sides from impulsive cancellations once terms have been accepted.',
                        'code'               => 'cancel_cooloff',
                        'cancel_available_at'=> date('Y-m-d H:i:s', $availableTs),
                        'seconds_remaining'  => $availableTs - time(),
                    ], 423);
                }
            }

            transition($pdo, (int)$deal['id'], 'cancelled', ['proposed', 'accepted']);
            deal_event($pdo, (int)$deal['id'], (int)$user['id'], 'cancelled');

            // verify the commit chain. Idempotent inside seeds_reveal().
            seeds_reveal($pdo, (int)$deal['id']);
            $other = (int)$user['id'] === (int)$deal['initiator_id'] ? (int)$deal['counter_id'] : (int)$deal['initiator_id'];
            app_notify(
                $pdo, $other, 'deal_cancelled',
                'Deal cancelled by @' . $user['username'],
                null,
                'deal.html?id=' . $publicId
            );
            respond(true, ['public_id' => $publicId, 'status' => 'cancelled']);
        }

        case 'submit_tx': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['public_id'] ?? '');
            $txHash   = trim($input['tx_hash'] ?? '');

            $deal = load_deal_by_public($pdo, $publicId);
            if (!$deal || !user_can_view_deal($user, $deal))
                respond(false, ['error' => 'Deal not found.'], 404);
            if ((int)$user['id'] !== deal_buyer_id($deal))
                respond(false, ['error' => 'Only the buyer can submit the payment tx.'], 403);
            if ($deal['status'] !== 'accepted')
                respond(false, ['error' => 'Deal must be accepted before funding.'], 409);

            if (!chain_validate_tx($deal['chain'], $txHash))
                respond(false, ['error' => 'That doesn\'t look like a valid transaction hash for this chain.'], 400);

            $pdo->prepare('UPDATE deals SET tx_hash = ?, status = "funded" WHERE id = ?')
                ->execute([$txHash, (int)$deal['id']]);
            deal_event($pdo, (int)$deal['id'], (int)$user['id'], 'funded', ['tx_hash' => $txHash]);

            $memo = ton_deal_memo($deal['public_id']);
            $r = chain_verify_tx($deal['chain'], $txHash, $deal['seller_address'], (string)$deal['amount'], $memo);
            if (!empty($r['ok']) && !empty($r['verified'])) {
                $pdo->prepare('UPDATE deals SET tx_verified = 1, tx_verified_at = NOW(), tx_block = ? WHERE id = ?')
                    ->execute([$r['block'] ?? null, (int)$deal['id']]);
                deal_event($pdo, (int)$deal['id'], null, 'tx_verified', $r);
            } else {
                $pdo->prepare('UPDATE deals SET tx_check_count = tx_check_count + 1 WHERE id = ?')
                    ->execute([(int)$deal['id']]);
            }

            $sellerId = deal_seller_id($deal);
            $buyerId  = deal_buyer_id($deal);

            $partyStmt = $pdo->prepare(
                'SELECT id, username, emergency_telegram FROM users WHERE id IN (?, ?)'
            );
            $partyStmt->execute([$sellerId, $buyerId]);
            $byId = [];
            foreach ($partyStmt->fetchAll() as $row) $byId[(int)$row['id']] = $row;
            $sellerRow = $byId[$sellerId] ?? ['username' => '?', 'emergency_telegram' => null];
            $buyerRow  = $byId[$buyerId]  ?? ['username' => '?', 'emergency_telegram' => null];

            // other party hasn't set one — never show "Emergency: (none)"

            $sellerEmergency = trim((string)($sellerRow['emergency_telegram'] ?? ''));
            $buyerEmergency  = trim((string)($buyerRow['emergency_telegram'] ?? ''));
            $sellerEmergencyLine = $sellerEmergency !== ''
                ? "\nSeller emergency contact: " . tg_escape($sellerEmergency)
                : '';
            $buyerEmergencyLine  = $buyerEmergency !== ''
                ? "\nBuyer emergency contact: " . tg_escape($buyerEmergency)
                : '';

            telegram_notify($pdo, $sellerId, 'deal',
                "🟢 <b>Deal commenced</b>\n" .
                "Buyer @" . tg_escape($buyerRow['username']) . " has funded the deal.\n" .
                "Tx: <code>" . tg_escape(mb_substr($txHash, 0, 24)) . "…</code>\n" .
                "Amount: " . tg_escape((string)$deal['amount']) . " " . tg_escape($deal['asset_symbol']) .
                $buyerEmergencyLine . "\n" .
                "Verifying on-chain… You'll be cleared to deliver shortly."
            );

            telegram_notify($pdo, $buyerId, 'deal',
                "🟢 <b>Deal commenced</b>\n" .
                "You funded the deal with @" . tg_escape($sellerRow['username']) . ".\n" .
                "Tx: <code>" . tg_escape(mb_substr($txHash, 0, 24)) . "…</code>" .
                $sellerEmergencyLine
            );

            // canonical record.
            app_notify(
                $pdo, $sellerId, 'deal_commenced',
                'Deal commenced — @' . $buyerRow['username'] . ' funded',
                'Verify on-chain, then mark delivered.',
                'deal.html?id=' . $publicId
            );
            app_notify(
                $pdo, $buyerId, 'deal_commenced',
                'Payment submitted — verifying on-chain',
                null,
                'deal.html?id=' . $publicId
            );

            $deal = load_deal_by_public($pdo, $publicId);
            respond(true, ['deal' => deal_to_public($pdo, $deal, (int)$user['id'])]);
        }

        case 'recheck_tx': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['public_id'] ?? '');
            $deal = load_deal_by_public($pdo, $publicId);
            if (!$deal || !user_can_view_deal($user, $deal))
                respond(false, ['error' => 'Deal not found.'], 404);
            if (!$deal['tx_hash'])
                respond(false, ['error' => 'No tx submitted yet.'], 400);
            if ((int)$deal['tx_verified'] === 1)
                respond(true, ['deal' => deal_to_public($pdo, $deal, (int)$user['id']), 'verified' => true]);

            $memo = ton_deal_memo($deal['public_id']);
            $r = chain_verify_tx($deal['chain'], $deal['tx_hash'], $deal['seller_address'], (string)$deal['amount'], $memo);
            if (!empty($r['ok']) && !empty($r['verified'])) {
                $pdo->prepare('UPDATE deals SET tx_verified = 1, tx_verified_at = NOW(), tx_block = ? WHERE id = ?')
                    ->execute([$r['block'] ?? null, (int)$deal['id']]);
                deal_event($pdo, (int)$deal['id'], null, 'tx_verified', $r);
                telegram_notify($pdo, deal_seller_id($deal), 'deal',
                    "✅ <b>Payment confirmed on-chain</b>\nDeal " . tg_escape($publicId) . " is now funded. You may deliver."
                );
            } else {
                $pdo->prepare('UPDATE deals SET tx_check_count = tx_check_count + 1 WHERE id = ?')
                    ->execute([(int)$deal['id']]);
            }
            $deal = load_deal_by_public($pdo, $publicId);
            respond(true, ['deal' => deal_to_public($pdo, $deal, (int)$user['id']), 'check' => $r]);
        }

        case 'mark_delivered': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['public_id'] ?? '');
            $deal = load_deal_by_public($pdo, $publicId);
            if (!$deal || !user_can_view_deal($user, $deal))
                respond(false, ['error' => 'Deal not found.'], 404);
            if ((int)$user['id'] !== deal_seller_id($deal))
                respond(false, ['error' => 'Only the seller can mark delivery.'], 403);
            if ($deal['status'] !== 'funded')
                respond(false, ['error' => 'Deal must be funded first.'], 409);

            transition($pdo, (int)$deal['id'], 'delivered', ['funded']);
            deal_event($pdo, (int)$deal['id'], (int)$user['id'], 'delivered');
            app_notify(
                $pdo, deal_buyer_id($deal), 'deal_delivered',
                'Seller @' . $user['username'] . ' marked the deal delivered',
                'Confirm receipt to release funds.',
                'deal.html?id=' . $publicId
            );
            $deal = load_deal_by_public($pdo, $publicId);
            respond(true, ['deal' => deal_to_public($pdo, $deal, (int)$user['id'])]);
        }

        case 'confirm_received': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['public_id'] ?? '');
            $deal = load_deal_by_public($pdo, $publicId);
            if (!$deal || !user_can_view_deal($user, $deal))
                respond(false, ['error' => 'Deal not found.'], 404);
            if ((int)$user['id'] !== deal_buyer_id($deal))
                respond(false, ['error' => 'Only the buyer can confirm receipt.'], 403);
            if ($deal['status'] !== 'delivered')
                respond(false, ['error' => 'Deal must be delivered first.'], 409);

            transition($pdo, (int)$deal['id'], 'completed', ['delivered']);
            deal_event($pdo, (int)$deal['id'], (int)$user['id'], 'completed');

            seeds_reveal($pdo, (int)$deal['id']);
            app_notify(
                $pdo, deal_seller_id($deal), 'deal_completed',
                'Deal sealed by @' . $user['username'],
                'Buyer confirmed receipt.',
                'deal.html?id=' . $publicId
            );
            $deal = load_deal_by_public($pdo, $publicId);
            respond(true, ['deal' => deal_to_public($pdo, $deal, (int)$user['id'])]);
        }

        case 'open_dispute': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['public_id'] ?? '');
            $reason   = trim($input['reason'] ?? '');
            $deal = load_deal_by_public($pdo, $publicId);
            if (!$deal || !user_can_view_deal($user, $deal))
                respond(false, ['error' => 'Deal not found.'], 404);
            if (!in_array($deal['status'], ['funded', 'delivered', 'completed'], true))
                respond(false, ['error' => 'Disputes can only be opened on funded, delivered, or recently completed deals.'], 409);
            if ($reason === '' || strlen($reason) > 1000)
                respond(false, ['error' => 'Provide a reason (1-1000 chars) when opening a dispute.'], 400);

            //     grace period for "I confirmed in error" or "the

            if ($deal['status'] === 'completed') {
                $confirmStmt = $pdo->prepare(
                    'SELECT created_at FROM deal_events
                      WHERE deal_id = ? AND event_kind = "completed"
                      ORDER BY id ASC LIMIT 1'
                );
                $confirmStmt->execute([(int)$deal['id']]);
                $confirmedAt = $confirmStmt->fetchColumn();
                if (!$confirmedAt) $confirmedAt = $deal['updated_at'] ?: $deal['created_at'];

                $availableUntilTs = strtotime($confirmedAt) + 5 * 3600;
                if (time() > $availableUntilTs) {
                    respond(false, [
                        'error' => 'The 5-hour dispute window after release has closed. This deal is now sealed.',
                        'code'  => 'dispute_window_closed',
                    ], 410);
                }
            }

            transition($pdo, (int)$deal['id'], 'disputed', ['funded', 'delivered', 'completed']);
            deal_event($pdo, (int)$deal['id'], (int)$user['id'], 'disputed', ['reason' => mb_substr($reason, 0, 200)]);

            $pdo->prepare(
                'INSERT INTO deal_evidence (deal_id, submitter_id, kind, body) VALUES (?,?,?,?)'
            )->execute([(int)$deal['id'], (int)$user['id'], 'text', $reason]);

            $other = (int)$user['id'] === (int)$deal['initiator_id'] ? (int)$deal['counter_id'] : (int)$deal['initiator_id'];
            app_notify(
                $pdo, $other, 'deal_disputed',
                '@' . $user['username'] . ' opened a dispute',
                'Add your evidence in the deal page.',
                'deal.html?id=' . $publicId
            );
            $deal = load_deal_by_public($pdo, $publicId);
            respond(true, ['deal' => deal_to_public($pdo, $deal, (int)$user['id'])]);
        }

        case 'add_evidence': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['public_id'] ?? '');
            $body     = trim($input['body'] ?? '');
            $deal = load_deal_by_public($pdo, $publicId);
            if (!$deal || !user_can_view_deal($user, $deal))
                respond(false, ['error' => 'Deal not found.'], 404);
            if ($deal['status'] !== 'disputed')
                respond(false, ['error' => 'Evidence can only be added during a dispute.'], 409);
            if ($body === '' || strlen($body) > 4000)
                respond(false, ['error' => 'Evidence must be 1-4000 chars.'], 400);

            $pdo->prepare(
                'INSERT INTO deal_evidence (deal_id, submitter_id, kind, body) VALUES (?,?,?,?)'
            )->execute([(int)$deal['id'], (int)$user['id'], 'text', $body]);
            deal_event($pdo, (int)$deal['id'], (int)$user['id'], 'evidence_added');
            respond(true, ['public_id' => $publicId]);
        }

        case 'set_listing': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['public_id'] ?? '');
            $deal = load_deal_by_public($pdo, $publicId);
            if (!$deal || !user_can_view_deal($user, $deal))
                respond(false, ['error' => 'Deal not found.'], 404);

            if ((int)$user['id'] !== deal_seller_id($deal))
                respond(false, ['error' => 'Only the seller can edit the listing.'], 403);

            if (!in_array($deal['status'], ['proposed', 'accepted'], true))
                respond(false, ['error' => 'Listing is locked once the deal is funded.'], 409);
            $listing = $input['listing'] ?? null;
            if (!is_array($listing))
                respond(false, ['error' => 'Missing listing payload.'], 400);
            save_listing_meta($pdo, (int)$deal['id'], $listing);
            respond(true, ['listing' => listing_to_public($pdo, (int)$deal['id'])]);
        }

        case 'get_listing': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['public_id'] ?? '');
            $deal = load_deal_by_public($pdo, $publicId);
            if (!$deal || !user_can_view_deal($user, $deal))
                respond(false, ['error' => 'Deal not found.'], 404);
            respond(true, ['listing' => listing_to_public($pdo, (int)$deal['id'])]);
        }

        case 'set_client_seed': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['public_id'] ?? '');
            $deal = load_deal_by_public($pdo, $publicId);
            if (!$deal || !user_can_view_deal($user, $deal))
                respond(false, ['error' => 'Deal not found.'], 404);
            $clientSeed = trim((string)($input['client_seed'] ?? ''));
            if (!preg_match('/^[0-9a-f]{32,128}$/i', $clientSeed))
                respond(false, ['error' => 'Client seed must be 32-128 hex chars.'], 400);
            seeds_set_client_seed($pdo, (int)$deal['id'], (int)$user['id'], (int)$deal['initiator_id'], $clientSeed);
            respond(true, ['trust' => seeds_to_public($pdo, (int)$deal['id'])]);
        }

        case 'get_trust': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['public_id'] ?? '');
            $deal = load_deal_by_public($pdo, $publicId);
            if (!$deal || !user_can_view_deal($user, $deal))
                respond(false, ['error' => 'Deal not found.'], 404);
            // Pull a small cluster of crypto-proof fields. We never expose
            // private keys, signatures' raw bytes (those live in chat

            $trust = seeds_to_public($pdo, (int)$deal['id']);

            $fp = $pdo->prepare(
                'SELECT u.username AS username, k.fingerprint AS fingerprint, u.id AS uid
                 FROM users u
                 LEFT JOIN user_keys k ON k.user_id = u.id
                 WHERE u.id IN (?, ?)'
            );
            $fp->execute([(int)$deal['initiator_id'], (int)$deal['counter_id']]);
            $parties = [];
            foreach ($fp->fetchAll() as $r) {
                $parties[] = [
                    'role'        => ((int)$r['uid'] === deal_buyer_id($deal)) ? 'buyer' : 'seller',
                    'username'    => $r['username'],
                    'key_fingerprint' => $r['fingerprint'],
                ];
            }
            // Signature timestamps are also pure metadata — fine to expose.
            $sigs = $pdo->prepare(
                'SELECT user_id, signed_at FROM deal_signatures WHERE deal_id = ?'
            );
            $sigs->execute([(int)$deal['id']]);
            $sigMap = [];
            foreach ($sigs->fetchAll() as $s) $sigMap[(int)$s['user_id']] = $s['signed_at'];

            respond(true, [
                'public_id' => $deal['public_id'],
                'status'    => $deal['status'],
                'trust'     => $trust,
                'parties'   => $parties,
                'signatures' => $sigMap,
                // The canonical doc itself — useful for users who want to

                'canonical_doc' => canonical_terms($deal),

                'crypto' => [
                    'identity_signing'    => 'RSA-PSS-2048 + SHA-256',
                    'message_encryption'  => 'RSA-OAEP-2048 + AES-GCM-256',
                    'key_fingerprint_alg' => 'SHA-256(SPKI public key, base64)',
                    'seed_algorithm'      => 'SHA-256 commit/reveal',
                    'combined_fingerprint'=> 'SHA-256(server_seed | client_seed_initiator | client_seed_counter | terms_hash)',
                ],
            ]);
        }

        case 'list': {
            $user = require_user($pdo, $token);
            $stmt = $pdo->prepare(
                'SELECT * FROM deals WHERE initiator_id = ? OR counter_id = ?
                 ORDER BY updated_at DESC LIMIT 200'
            );
            $stmt->execute([(int)$user['id'], (int)$user['id']]);
            $rows = $stmt->fetchAll();
            $out = [];
            foreach ($rows as $d) $out[] = deal_to_public($pdo, $d, (int)$user['id']);
            respond(true, ['deals' => $out]);
        }

        case 'live_state': {
            $user = require_user($pdo, $token);
            $sinceEventId = max(0, (int)($input['since_event_id'] ?? 0));

            $stmt = $pdo->prepare(
                'SELECT id, public_id, status, updated_at, tx_verified
                 FROM deals
                 WHERE initiator_id = ? OR counter_id = ?
                 ORDER BY updated_at DESC
                 LIMIT 200'
            );
            $stmt->execute([(int)$user['id'], (int)$user['id']]);
            $rows = $stmt->fetchAll();

            $compact = [];
            $hashAccum = '';
            $dealIds = [];
            foreach ($rows as $r) {
                $dealIds[] = (int)$r['id'];
                $compact[] = [
                    'public_id'   => $r['public_id'],
                    'status'      => $r['status'],
                    'updated_at'  => $r['updated_at'],
                    'tx_verified' => (bool)$r['tx_verified'],
                ];
                $hashAccum .= $r['id'] . ':' . $r['status'] . ':' . $r['updated_at'] . ':' . (int)$r['tx_verified'] . '|';
            }
            $stateHash = substr(hash('sha256', $hashAccum), 0, 16);

            $newEvents = [];
            $maxEventId = $sinceEventId;
            if (!empty($dealIds)) {
                $placeholders = implode(',', array_fill(0, count($dealIds), '?'));
                $args = $dealIds;
                $args[] = $sinceEventId;
                $eStmt = $pdo->prepare(
                    'SELECT e.id, e.deal_id, e.actor_id, e.event_kind, e.payload, e.created_at,
                            d.public_id
                     FROM deal_events e
                     JOIN deals d ON d.id = e.deal_id
                     WHERE e.deal_id IN (' . $placeholders . ')
                       AND e.id > ?
                     ORDER BY e.id ASC
                     LIMIT 100'
                );
                $eStmt->execute($args);
                foreach ($eStmt->fetchAll() as $e) {
                    $maxEventId = max($maxEventId, (int)$e['id']);
                    $newEvents[] = [
                        'id'         => (int)$e['id'],
                        'deal_public'=> $e['public_id'],
                        'actor_id'   => $e['actor_id'] !== null ? (int)$e['actor_id'] : null,
                        'event_kind' => $e['event_kind'],
                        'created_at' => $e['created_at'],
                    ];
                }
            }

            respond(true, [
                'state_hash'    => $stateHash,
                'deals'         => $compact,
                'new_events'    => $newEvents,
                'max_event_id'  => $maxEventId,
                'self_id'       => (int)$user['id'],
                'server_time'   => date('Y-m-d H:i:s'),
            ]);
        }

        case 'get': {
            $user = require_user($pdo, $token);
            $publicId = trim($input['public_id'] ?? $_GET['public_id'] ?? '');
            $deal = load_deal_by_public($pdo, $publicId);
            if (!$deal || !user_can_view_deal($user, $deal))
                respond(false, ['error' => 'Deal not found.'], 404);

            $eStmt = $pdo->prepare('SELECT actor_id, event_kind, payload, created_at FROM deal_events WHERE deal_id = ? ORDER BY id ASC');
            $eStmt->execute([(int)$deal['id']]);
            $events = $eStmt->fetchAll();

            $evidence = [];
            if (in_array($deal['status'], ['disputed', 'resolved'], true)) {
                $vStmt = $pdo->prepare(
                    'SELECT e.id, e.kind, e.body, e.created_at, u.username
                     FROM deal_evidence e JOIN users u ON u.id = e.submitter_id
                     WHERE e.deal_id = ? ORDER BY e.id ASC'
                );
                $vStmt->execute([(int)$deal['id']]);
                $evidence = $vStmt->fetchAll();
            }

            // Signatures
            $sStmt = $pdo->prepare(
                'SELECT s.signed_doc, s.signature, s.key_fpr, s.signed_at, u.username
                 FROM deal_signatures s JOIN users u ON u.id = s.user_id
                 WHERE s.deal_id = ?'
            );
            $sStmt->execute([(int)$deal['id']]);
            $signatures = $sStmt->fetchAll();

            respond(true, [
                'deal'           => deal_to_public($pdo, $deal, (int)$user['id']),
                'canonical_doc'  => canonical_terms($deal),
                'events'         => $events,
                'evidence'       => $evidence,
                'signatures'     => $signatures,
            ]);
        }

        default:
            respond(false, ['error' => 'Unknown action.'], 400);
    }
} catch (PDOException $e) {
    error_log('[gorilla/deals] PDO: ' . $e->getMessage());

    if (strpos($e->getMessage(), 'deals') !== false &&
        (strpos($e->getMessage(), "doesn't exist") !== false ||
         strpos($e->getMessage(), 'Base table') !== false ||
         strpos($e->getMessage(), '1146') !== false)) {
        respond(false, [
            'error'   => 'Deal tables missing. The v6 database migration has not been applied.',
            'hint'    => 'Run schema.sql in phpMyAdmin to create the deals tables.',
        ], 500);
    }
    $body = ['error' => 'Service unavailable. Please try again in a moment.'];
    if (is_local_dev()) {
        $body['error'] = 'DB error: ' . $e->getMessage();
        $body['_debug'] = 'localhost';
    }
    respond(false, $body, 503);
} catch (Throwable $e) {
    error_log('[gorilla/deals] ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    $body = ['error' => 'Something went wrong. Please try again.'];
    if (is_local_dev()) {
        $body['error'] = $e->getMessage();
        $body['where'] = basename($e->getFile()) . ':' . $e->getLine();
        $body['_debug'] = 'localhost';
    }
    respond(false, $body, 500);
}
