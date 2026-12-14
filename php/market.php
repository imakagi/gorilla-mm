<?php

require_once __DIR__ . '/helpers.php';
send_json_headers();

$pdo   = get_pdo();
$input = json_decode(file_get_contents('php://input'), true) ?? [];
$action = $input['action'] ?? $_GET['action'] ?? '';
$token  = $input['token']  ?? '';

function market_slug(): string {
    $c = 'abcdefghijkmnpqrstuvwxyz23456789';
    $s = 'mk';
    for ($i = 0; $i < 8; $i++) $s .= $c[random_int(0, strlen($c) - 1)];
    return $s;
}
function req_slug(): string {
    $c = 'abcdefghijkmnpqrstuvwxyz23456789';
    $s = 'rq';
    for ($i = 0; $i < 8; $i++) $s .= $c[random_int(0, strlen($c) - 1)];
    return $s;
}

function market_user_shape(PDO $pdo, int $uid): array {
    $s = $pdo->prepare('SELECT username, avatar, verified FROM users WHERE id = ?');
    $s->execute([$uid]);
    $r = $s->fetch();
    return $r ?: ['username' => null, 'avatar' => null, 'verified' => 0];
}

function listing_shape(PDO $pdo, array $row, ?int $viewerId = null): array {
    $images = [];
    if (!empty($row['images_json'])) {
        $decoded = json_decode($row['images_json'], true);
        if (is_array($decoded)) $images = $decoded;
    }

    $seller = market_user_shape($pdo, (int)$row['seller_id']);

    $rc = $pdo->prepare('SELECT COUNT(*) FROM market_requests WHERE listing_id = ? AND status = ?');
    $rc->execute([(int)$row['id'], 'pending']);
    $pendingCount = (int)$rc->fetchColumn();

    $shape = [
        'public_id'        => $row['public_id'],
        'seller'           => $seller,
        'chain'            => $row['chain'],
        'asset_symbol'     => $row['asset_symbol'],
        'amount'           => $row['amount'],
        'description'      => $row['description'],
        'title'            => $row['title'],
        'category'         => $row['category'],
        'condition'        => $row['condition_val'],
        'delivery_method'  => $row['delivery_method'],
        'delivery_eta'     => $row['delivery_eta'],
        'images'           => $images,
        'status'           => $row['status'],
        'auto_repost'      => (bool)$row['auto_repost'],
        'request_count'    => (int)$row['request_count'],
        'pending_requests' => $pendingCount,
        'created_at'       => $row['created_at'],
        'updated_at'       => $row['updated_at'],
        'my_request'       => null,
    ];

    if ($viewerId !== null) {
        $rq = $pdo->prepare(
            'SELECT public_id, status, deal_id
               FROM market_requests
              WHERE listing_id = ? AND buyer_id = ?
              ORDER BY id DESC LIMIT 1'
        );
        $rq->execute([(int)$row['id'], $viewerId]);
        $myReq = $rq->fetch();
        $shape['my_request'] = $myReq ?: null;
    }

    return $shape;
}

function optional_user(PDO $pdo, string $token): ?array {
    if (!$token || strlen($token) < 32) return null;
    try {
        $s = $pdo->prepare(
            'SELECT u.* FROM users u
               JOIN sessions s ON s.user_id = u.id
              WHERE s.id = ? AND s.expires_at > NOW()'
        );
        $s->execute([$token]);
        $u = $s->fetch();
        return $u ?: null;
    } catch (Throwable $e) {
        return null;
    }
}

switch ($action) {

    case 'post': {
        $user = require_user($pdo, $token);
        if (empty($user['username']))
            respond(false, ['error' => 'Set a username on your profile first.'], 400);

        $chain   = trim($input['chain']        ?? '');
        $symbol  = strtoupper(trim($input['asset_symbol'] ?? 'GRAM'));
        $amount  = trim(str_replace([' ', ','], ['', '.'], $input['amount'] ?? ''));
        $desc    = mb_substr(trim($input['description']   ?? ''), 0, 400);
        $title   = mb_substr(trim($input['title']         ?? ''), 0, 120);
        $cat     = strtolower(trim($input['category']      ?? ''));
        $cond    = strtolower(trim($input['condition']     ?? ''));
        $deliv   = strtolower(trim($input['delivery_method'] ?? ''));
        $eta     = isset($input['delivery_eta_days']) && is_numeric($input['delivery_eta_days'])
                     ? (int)$input['delivery_eta_days'] : null;
        $autoR   = !empty($input['auto_repost']) ? 1 : 0;

        if (!$chain) respond(false, ['error' => 'Select a chain.'],                400);
        if (!$amount || !is_numeric($amount) || (float)$amount <= 0)
            respond(false, ['error' => 'Enter a valid amount.'], 400);
        if (!$desc)  respond(false, ['error' => 'Description is required.'],       400);

        $ALLOWED_MAGIC = [
            'ffd8ff'   => 'image/jpeg',
            '89504e47' => 'image/png',
            '52494646' => 'image/webp',
            '47494638' => 'image/gif',
        ];

        $images = [];
        if (!empty($input['images']) && is_array($input['images'])) {
            foreach (array_slice($input['images'], 0, 8) as $img) {
                $dataUrl = $img['data_url'] ?? '';
                if (!$dataUrl) continue;

                if (!preg_match('/^data:([a-zA-Z\/]+);base64,(.+)$/', $dataUrl, $m)) continue;
                $raw = base64_decode($m[2], true);
                if ($raw === false || strlen($raw) < 4) continue;

                $hex = bin2hex(substr($raw, 0, 4));
                $matched = false;
                foreach ($ALLOWED_MAGIC as $magic => $_mime) {
                    if (strncmp($hex, $magic, strlen($magic)) === 0) {
                        $matched = true;
                        break;
                    }
                }
                if (!$matched) continue;

                $images[] = [
                    'data_url' => $dataUrl,
                    'caption'  => mb_substr(trim($img['caption'] ?? ''), 0, 100),
                ];
            }
        }

        if (count($images) === 0)
            respond(false, ['error' => 'At least one photo is required. Please upload a real image (JPEG, PNG, WebP or GIF).'], 400);

        $publicId = market_slug();
        $pdo->prepare('
            INSERT INTO market_listings
                (public_id, seller_id, chain, asset_symbol, amount, description,
                 title, category, condition_val, delivery_method, delivery_eta,
                 images_json, auto_repost)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
        ')->execute([
            $publicId, (int)$user['id'], $chain, $symbol, $amount, $desc,
            $title ?: null, $cat ?: null, $cond ?: null, $deliv ?: null,
            $eta, count($images) ? json_encode($images) : null, $autoR,
        ]);

        $s = $pdo->prepare('SELECT * FROM market_listings WHERE public_id = ?');
        $s->execute([$publicId]);
        respond(true, ['listing' => listing_shape($pdo, $s->fetch(), (int)$user['id'])]);
        break;
    }

    case 'list': {
        $user     = optional_user($pdo, $token);
        $cat      = trim($input['category'] ?? $_GET['category'] ?? '');
        $chain    = trim($input['chain']    ?? $_GET['chain']    ?? '');
        $limit    = min((int)($input['limit']  ?? 40), 100);
        $offset   = (int)($input['offset'] ?? 0);

        $where  = ['l.status = ?'];
        $params = ['open'];
        if ($cat)   { $where[] = 'l.category = ?'; $params[] = $cat;   }
        if ($chain) { $where[] = 'l.chain = ?';    $params[] = $chain; }

        $sql = 'SELECT l.* FROM market_listings l
                WHERE ' . implode(' AND ', $where) . '
                ORDER BY l.created_at DESC
                LIMIT ? OFFSET ?';
        $params[] = $limit;
        $params[] = $offset;

        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        $rows = $stmt->fetchAll();

        $vid = $user ? (int)$user['id'] : null;
        respond(true, [
            'listings' => array_map(fn($r) => listing_shape($pdo, $r, $vid), $rows),
        ]);
        break;
    }

    case 'get': {
        $user     = optional_user($pdo, $token);
        $publicId = trim($input['public_id'] ?? $_GET['public_id'] ?? '');
        if (!$publicId) respond(false, ['error' => 'public_id required.'], 400);

        $s = $pdo->prepare('SELECT * FROM market_listings WHERE public_id = ?');
        $s->execute([$publicId]);
        $row = $s->fetch();
        if (!$row) respond(false, ['error' => 'Listing not found.'], 404);

        respond(true, ['listing' => listing_shape($pdo, $row, $user ? (int)$user['id'] : null)]);
        break;
    }

    case 'request': {
        $user     = require_user($pdo, $token);
        if (empty($user['username']))
            respond(false, ['error' => 'Set a username on your profile first.'], 400);

        $publicId = trim($input['public_id'] ?? '');
        $message  = mb_substr(trim($input['message'] ?? ''), 0, 300);
        if (!$publicId) respond(false, ['error' => 'public_id required.'], 400);

        $s = $pdo->prepare('SELECT * FROM market_listings WHERE public_id = ?');
        $s->execute([$publicId]);
        $listing = $s->fetch();
        if (!$listing)  respond(false, ['error' => 'Listing not found.'],             404);
        if ($listing['status'] !== 'open')
            respond(false, ['error' => 'This listing is no longer open.'],            409);
        if ((int)$listing['seller_id'] === (int)$user['id'])
            respond(false, ['error' => 'You cannot request your own listing.'],       400);

        $dup = $pdo->prepare(
            'SELECT id FROM market_requests WHERE listing_id = ? AND buyer_id = ? AND status = ?'
        );
        $dup->execute([(int)$listing['id'], (int)$user['id'], 'pending']);
        if ($dup->fetch())
            respond(false, ['error' => 'You already have a pending request on this listing.'], 409);

        $reqId = req_slug();
        $pdo->prepare(
            'INSERT INTO market_requests (public_id, listing_id, buyer_id, message) VALUES (?,?,?,?)'
        )->execute([$reqId, (int)$listing['id'], (int)$user['id'], $message ?: null]);

        $pdo->prepare(
            'UPDATE market_listings SET request_count = request_count + 1, updated_at = NOW() WHERE id = ?'
        )->execute([(int)$listing['id']]);

        $buyerName = $user['username'] ?? 'someone';
        $listingTitle = $listing['title'] ?: mb_substr($listing['description'], 0, 40) . '…';
        app_notify(
            $pdo,
            (int)$listing['seller_id'],
            'market_request',
            '@' . $buyerName . ' wants your listing',
            $listingTitle,
            'market.html'
        );

        respond(true, [
            'request_public_id' => $reqId,
            'message' => 'Request sent. The seller will be notified.',
        ]);
        break;
    }

    case 'cancel_request': {
        $user  = require_user($pdo, $token);
        $reqId = trim($input['request_public_id'] ?? '');
        if (!$reqId) respond(false, ['error' => 'request_public_id required.'], 400);

        $s = $pdo->prepare('SELECT * FROM market_requests WHERE public_id = ?');
        $s->execute([$reqId]);
        $req = $s->fetch();
        if (!$req) respond(false, ['error' => 'Request not found.'], 404);
        if ((int)$req['buyer_id'] !== (int)$user['id'])
            respond(false, ['error' => 'Not your request.'], 403);
        if ($req['status'] !== 'pending')
            respond(false, ['error' => 'Request is already ' . $req['status'] . '.'], 409);

        $pdo->prepare('UPDATE market_requests SET status = ? WHERE public_id = ?')
            ->execute(['cancelled', $reqId]);

        respond(true, ['message' => 'Request cancelled.']);
        break;
    }

    case 'accept_request': {
        $user  = require_user($pdo, $token);
        $reqId = trim($input['request_public_id'] ?? '');
        if (!$reqId) respond(false, ['error' => 'request_public_id required.'], 400);

        $s = $pdo->prepare('SELECT * FROM market_requests WHERE public_id = ?');
        $s->execute([$reqId]);
        $req = $s->fetch();
        if (!$req) respond(false, ['error' => 'Request not found.'], 404);
        if ($req['status'] !== 'pending')
            respond(false, ['error' => 'Request is already ' . $req['status'] . '.'], 409);

        $ls = $pdo->prepare('SELECT * FROM market_listings WHERE id = ?');
        $ls->execute([(int)$req['listing_id']]);
        $listing = $ls->fetch();
        if (!$listing) respond(false, ['error' => 'Listing not found.'], 404);
        if ((int)$listing['seller_id'] !== (int)$user['id'])
            respond(false, ['error' => 'Not your listing.'], 403);
        if ($listing['status'] !== 'open')
            respond(false, ['error' => 'Listing is already ' . $listing['status'] . '.'], 409);

        $buyerRow = $pdo->prepare('SELECT username FROM users WHERE id = ?');
        $buyerRow->execute([(int)$req['buyer_id']]);
        $buyer = $buyerRow->fetch();
        if (empty($buyer['username']))
            respond(false, ['error' => 'Buyer has no username set.'], 400);

        $dealPublicId = market_slug();

        $pdo->beginTransaction();
        try {
            $pdo->prepare('
                INSERT INTO deals
                    (public_id, initiator_id, counter_id, role_initiator,
                     chain, asset_symbol, amount, seller_address, description, status)
                VALUES (?,?,?,?,?,?,?,?,?,?)
            ')->execute([
                $dealPublicId,
                (int)$listing['seller_id'],
                (int)$req['buyer_id'],
                'seller',
                $listing['chain'],
                $listing['asset_symbol'],
                $listing['amount'],
                '',
                $listing['description'],
                'proposed',
            ]);
            $dealDbId = (int)$pdo->lastInsertId();

            if ($listing['title'] || $listing['category']) {
                $pdo->prepare('
                    INSERT IGNORE INTO deal_listing_meta
                        (deal_id, title, category, condition_text, delivery_method, delivery_eta_days)
                    VALUES (?,?,?,?,?,?)
                ')->execute([
                    $dealDbId,
                    $listing['title'],
                    $listing['category'],
                    $listing['condition_val'],
                    $listing['delivery_method'],
                    $listing['delivery_eta'],
                ]);
            }

            if (!empty($listing['images_json'])) {
                $imgs = json_decode($listing['images_json'], true) ?? [];
                $imgStmt = $pdo->prepare('
                    INSERT INTO deal_listing_images (deal_id, position, mime_type, image_data, caption)
                    VALUES (?,?,?,?,?)
                ');
                foreach ($imgs as $pos => $img) {
                    $dataUrl = $img['data_url'] ?? '';
                    if (!$dataUrl) continue;
                    $mime = 'image/jpeg';
                    $data = $dataUrl;
                    if (preg_match('/^data:([a-zA-Z\/]+);base64,(.+)$/', $dataUrl, $m)) {
                        $mime = $m[1]; $data = $m[2];
                    }
                    $imgStmt->execute([$dealDbId, (int)$pos, $mime, $data, $img['caption'] ?? null]);
                }
            }

            $pdo->prepare(
                'UPDATE market_requests SET status = ?, deal_id = ? WHERE public_id = ? AND status = ?'
            )->execute(['accepted', $dealPublicId, $reqId, 'pending']);

            $pdo->prepare(
                'UPDATE market_requests SET status = ?
                  WHERE listing_id = ? AND status = ? AND public_id != ?'
            )->execute(['declined', (int)$listing['id'], 'pending', $reqId]);

            $pdo->prepare(
                'UPDATE market_listings SET status = ?, updated_at = NOW() WHERE id = ? AND status = ?'
            )->execute(['closed', (int)$listing['id'], 'open']);

            $pdo->commit();
        } catch (Throwable $e) {
            $pdo->rollBack();
            error_log('[market] accept_request failed: ' . $e->getMessage());
            respond(false, ['error' => 'Could not create deal. Please try again.'], 500);
        }

        $sellerName   = $user['username'] ?? 'the seller';
        $listingTitle = $listing['title'] ?: mb_substr($listing['description'], 0, 40) . '…';
        app_notify(
            $pdo,
            (int)$req['buyer_id'],
            'market_accepted',
            '@' . $sellerName . ' accepted your request',
            'Your escrow deal is ready. ' . $listingTitle,
            'deal.html?id=' . $dealPublicId
        );

        $declined_stmt = $pdo->prepare(
            'SELECT buyer_id FROM market_requests
              WHERE listing_id = ? AND status = ? AND public_id != ?'
        );
        $declined_stmt->execute([(int)$listing['id'], 'declined', $reqId]);
        foreach ($declined_stmt->fetchAll() as $dr) {
            app_notify(
                $pdo,
                (int)$dr['buyer_id'],
                'market_declined',
                'Your request was not selected',
                $listingTitle . ' — the seller chose another buyer.',
                'market.html'
            );
        }

        respond(true, [
            'deal_public_id' => $dealPublicId,
            'message'        => 'Deal created. Both parties can now sign and proceed.',
        ]);
        break;
    }

    case 'cancel_post': {
        $user     = require_user($pdo, $token);
        $publicId = trim($input['public_id'] ?? '');
        $autoR    = !empty($input['auto_repost']);
        if (!$publicId) respond(false, ['error' => 'public_id required.'], 400);

        $s = $pdo->prepare('SELECT * FROM market_listings WHERE public_id = ?');
        $s->execute([$publicId]);
        $listing = $s->fetch();
        if (!$listing) respond(false, ['error' => 'Listing not found.'], 404);
        if ((int)$listing['seller_id'] !== (int)$user['id'])
            respond(false, ['error' => 'Not your listing.'], 403);
        if ($listing['status'] !== 'open')
            respond(false, ['error' => 'Listing is already ' . $listing['status'] . '.'], 409);

        $pdo->prepare(
            'UPDATE market_requests SET status = ? WHERE listing_id = ? AND status = ?'
        )->execute(['declined', (int)$listing['id'], 'pending']);

        $pdo->prepare('UPDATE market_listings SET status = ?, updated_at = NOW() WHERE id = ? AND status = ?')
            ->execute(['cancelled', (int)$listing['id'], 'open']);

        $newPublicId = null;
        if ($autoR) {
            $newPublicId = market_slug();
            $pdo->prepare('
                INSERT INTO market_listings
                    (public_id, seller_id, chain, asset_symbol, amount, description,
                     title, category, condition_val, delivery_method, delivery_eta,
                     images_json, auto_repost)
                SELECT ?, seller_id, chain, asset_symbol, amount, description,
                       title, category, condition_val, delivery_method, delivery_eta,
                       images_json, auto_repost
                  FROM market_listings WHERE id = ?
            ')->execute([$newPublicId, (int)$listing['id']]);
        }

        respond(true, [
            'message'        => $autoR ? 'Listing cancelled and re-posted to the market.' : 'Listing cancelled.',
            'new_public_id'  => $newPublicId,
        ]);
        break;
    }

    case 'my_posts': {
        $user = require_user($pdo, $token);
        $s    = $pdo->prepare(
            'SELECT * FROM market_listings WHERE seller_id = ? ORDER BY created_at DESC LIMIT 50'
        );
        $s->execute([(int)$user['id']]);
        $rows = $s->fetchAll();
        respond(true, ['listings' => array_map(fn($r) => listing_shape($pdo, $r, (int)$user['id']), $rows)]);
        break;
    }

    case 'my_requests': {
        $user = require_user($pdo, $token);
        $s    = $pdo->prepare('
            SELECT r.public_id, r.status, r.deal_id, r.created_at,
                   l.public_id  AS listing_public_id,
                   l.description AS listing_desc,
                   l.amount, l.asset_symbol, l.chain,
                   l.status     AS listing_status
              FROM market_requests r
              JOIN market_listings l ON l.id = r.listing_id
             WHERE r.buyer_id = ?
             ORDER BY r.created_at DESC
             LIMIT 50
        ');
        $s->execute([(int)$user['id']]);
        respond(true, ['requests' => $s->fetchAll()]);
        break;
    }

    case 'listing_requests': {
        $user     = require_user($pdo, $token);
        $publicId = trim($input['public_id'] ?? '');
        if (!$publicId) respond(false, ['error' => 'public_id required.'], 400);

        $ls = $pdo->prepare('SELECT * FROM market_listings WHERE public_id = ?');
        $ls->execute([$publicId]);
        $listing = $ls->fetch();
        if (!$listing) respond(false, ['error' => 'Listing not found.'], 404);
        if ((int)$listing['seller_id'] !== (int)$user['id'])
            respond(false, ['error' => 'Not your listing.'], 403);

        $rs = $pdo->prepare('
            SELECT r.public_id, r.status, r.deal_id, r.message, r.created_at,
                   u.username AS buyer_username,
                   u.avatar   AS buyer_avatar,
                   u.verified AS buyer_verified
              FROM market_requests r
              JOIN users u ON u.id = r.buyer_id
             WHERE r.listing_id = ?
             ORDER BY r.created_at ASC
        ');
        $rs->execute([(int)$listing['id']]);

        respond(true, [
            'listing'  => listing_shape($pdo, $listing, (int)$user['id']),
            'requests' => $rs->fetchAll(),
        ]);
        break;
    }

    default:
        respond(false, ['error' => 'Unknown action.'], 400);
}
