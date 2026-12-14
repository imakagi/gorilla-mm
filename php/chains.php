<?php

require_once __DIR__ . '/helpers.php';

const CHAINS = [
    'ton' => [
        'symbol'        => 'GRAM',
        'name'          => 'Gram (TON network)',

        'address_regex' => '/^(?:[EUk0]Q[A-Za-z0-9_-]{46}|-?\d+:[a-fA-F0-9]{64})$/',

        'tx_regex'      => '/^(?:[a-fA-F0-9]{64}|[A-Za-z0-9+\/=_-]{43,88})$/',
        'decimals'      => 9,
        'verifier'      => 'verify_ton',
        'min_confirms'  => 1,
        'explorer_tx'   => 'https://tonviewer.com/transaction/',
        'explorer_addr' => 'https://tonviewer.com/',
    ],
];

function chain_meta(string $chain): ?array {
    return CHAINS[$chain] ?? null;
}

function chain_validate_address(string $chain, string $addr): bool {
    $m = chain_meta($chain);
    if (!$m) return false;
    return (bool)preg_match($m['address_regex'], $addr);
}

function chain_validate_tx(string $chain, string $tx): bool {
    $m = chain_meta($chain);
    if (!$m) return false;
    return (bool)preg_match($m['tx_regex'], $tx);
}

function ton_escrow_address(): string {
    $a = getenv('GORILLA_TON_CONTRACT_ADDRESS') ?: '';
    if ($a === '' && is_local_dev()) {

        return 'EQDEV_no_contract_configured_set_GORILLA_TON_CONTRACT';
    }
    return $a;
}

function ton_deal_memo(string $publicId): string {
    return 'gm:' . $publicId;
}

function chain_verify_tx(string $chain, string $tx_hash, string $expected_to, string $expected_amount, ?string $expected_memo = null): array {
    $m = chain_meta($chain);
    if (!$m) return ['ok' => true, 'verified' => false, 'error' => 'unknown chain'];

    $verifier = $m['verifier'];
    if (!function_exists($verifier)) {
        return ['ok' => false, 'verified' => false, 'error' => 'verifier not implemented'];
    }
    try {
        return $verifier($m, $tx_hash, $expected_to, $expected_amount, $expected_memo);
    } catch (Throwable $e) {
        error_log('[gorilla/chains] verifier crashed: ' . $e->getMessage());
        return ['ok' => false, 'verified' => false, 'error' => 'verifier error'];
    }
}

function http_get_json(string $url, array $headers = [], int $timeout = 8): ?array {
    $ch = curl_init($url);
    $hdrs = array_merge(['Accept: application/json'], $headers);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT        => $timeout,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_HTTPHEADER     => $hdrs,
        CURLOPT_SSL_VERIFYPEER => true,
    ]);
    $resp = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($resp === false || $code < 200 || $code >= 300) return null;
    return json_decode($resp, true);
}

function amounts_match(string $expected, string $actual, int $decimals): bool {
    if (!function_exists('bcsub')) {

        $tol = max(1e-6, (float)$expected * 1e-4);
        return abs((float)$expected - (float)$actual) < $tol;
    }
    $scale = $decimals;
    $diff  = bcsub($expected, $actual, $scale);
    if ($diff !== '' && $diff[0] === '-') $diff = substr($diff, 1);
    $tol   = bcmul($expected, '0.0001', $scale);
    return bccomp($diff, $tol, $scale) <= 0;
}

function wei_to_token(string $wei, int $decimals): string {
    if ($decimals === 0) return $wei;
    $neg = false;
    if ($wei !== '' && $wei[0] === '-') { $neg = true; $wei = substr($wei, 1); }
    $wei = ltrim($wei, '0');
    if ($wei === '') $wei = '0';
    if (strlen($wei) <= $decimals) {
        $wei = str_repeat('0', $decimals - strlen($wei) + 1) . $wei;
    }
    $intp = substr($wei, 0, strlen($wei) - $decimals);
    $frac = rtrim(substr($wei, -$decimals), '0');
    $out  = $frac === '' ? $intp : $intp . '.' . $frac;
    return $neg ? '-' . $out : $out;
}

function ton_normalize_address(string $addr): string {
    $addr = trim($addr);
    if ($addr === '') return '';

    if (preg_match('/^(-?\d+):([a-fA-F0-9]{64})$/', $addr, $m)) {
        return $m[1] . ':' . strtolower($m[2]);
    }

    if (preg_match('/^[EUk0]Q[A-Za-z0-9_-]{46}$/', $addr)) {
        $b64 = strtr($addr, '-_', '+/');
        $pad = strlen($b64) % 4;
        if ($pad) $b64 .= str_repeat('=', 4 - $pad);
        $bin = base64_decode($b64, true);
        if ($bin === false || strlen($bin) !== 36) {
            return strtolower($addr);
        }

        $wc   = unpack('c', $bin[1])[1];
        $hash = bin2hex(substr($bin, 2, 32));
        return $wc . ':' . $hash;
    }

    return strtolower($addr);
}

function ton_addresses_equal(string $a, string $b): bool {
    $na = ton_normalize_address($a);
    $nb = ton_normalize_address($b);
    return $na !== '' && $na === $nb;
}

function ton_api_base(): string {
    $base = getenv('GORILLA_TON_ENDPOINT') ?: '';
    if ($base !== '') return rtrim($base, '/');
    $net = strtolower(getenv('GORILLA_TON_NETWORK') ?: 'mainnet');
    return $net === 'testnet'
        ? 'https://testnet.toncenter.com/api/v2'
        : 'https://toncenter.com/api/v2';
}

function ton_api_headers(): array {
    $key = getenv('GORILLA_TON_API_KEY') ?: '';
    return $key !== '' ? ['X-API-Key: ' . $key] : [];
}

function ton_fetch_address_txs(string $address, int $limit = 25): ?array {
    $url = ton_api_base() . '/getTransactions?address=' . urlencode($address) . '&limit=' . $limit;
    $resp = http_get_json($url, ton_api_headers());
    if (!$resp || empty($resp['ok'])) return null;
    return $resp['result'] ?? [];
}

function ton_find_tx_by_hash(string $address, string $hashOrBoc): ?array {
    $needle = strtolower(trim($hashOrBoc));
    $needleStd = rtrim(strtolower(strtr($needle, '_-', '/+')), '=');

    $txs = ton_fetch_address_txs($address, 50);
    if (!is_array($txs)) return null;
    foreach ($txs as $tx) {
        $h = strtolower($tx['transaction_id']['hash'] ?? '');
        $hStd = rtrim(strtolower(strtr($h, '_-', '/+')), '=');
        if ($h === $needle || $hStd === $needleStd) return $tx;

        if (ctype_xdigit($needle) && strlen($needle) === 64) {
            $bin = hex2bin($needle);
            if ($bin !== false) {
                $b64 = base64_encode($bin);
                $b64Std = rtrim(strtolower(strtr($b64, '_-', '/+')), '=');
                if (strtolower($b64) === $h || $b64Std === $hStd) return $tx;
            }
        }
    }
    return null;
}

function ton_in_msg_comment(array $tx): string {
    $in = $tx['in_msg'] ?? [];
    $msg = $in['message'] ?? '';
    if (is_string($msg) && $msg !== '') return trim($msg);
    $md = $in['msg_data'] ?? null;
    if (is_array($md) && ($md['@type'] ?? '') === 'msg.dataText' && !empty($md['text'])) {
        $decoded = base64_decode($md['text'], true);
        if ($decoded !== false) return trim($decoded);
    }
    return '';
}

function verify_ton(array $m, string $tx, string $to, string $amount, ?string $expectedMemo = null): array {
    if ($to === '') return ['ok' => true, 'verified' => false, 'error' => 'no escrow address configured'];
    if ($tx !== '' && !preg_match($m['tx_regex'], $tx)) {
        return ['ok' => true, 'verified' => false, 'error' => 'bad hash'];
    }

    $found = null;
    if ($tx !== '') {
        $found = ton_find_tx_by_hash($to, $tx);
        if ($found === null) {

            $probe = ton_fetch_address_txs($to, 1);
            if ($probe === null) return ['ok' => false, 'verified' => false, 'error' => 'toncenter unreachable'];
            return ['ok' => true, 'verified' => false, 'error' => 'tx not found on escrow address yet'];
        }
    } else if ($expectedMemo !== null) {
        $txs = ton_fetch_address_txs($to, 50);
        if ($txs === null) return ['ok' => false, 'verified' => false, 'error' => 'toncenter unreachable'];
        foreach ($txs as $cand) {
            if (ton_in_msg_comment($cand) !== $expectedMemo) continue;
            $val = $cand['in_msg']['value'] ?? '0';
            $actualAmount = wei_to_token((string)$val, $m['decimals']);
            if (amounts_match($amount, $actualAmount, $m['decimals'])) {
                $found = $cand;
                break;
            }
        }
        if (!$found) return ['ok' => true, 'verified' => false, 'error' => 'no matching memo/amount yet'];
    } else {
        return ['ok' => true, 'verified' => false, 'error' => 'need hash or memo'];
    }

    $in = $found['in_msg'] ?? [];
    $destination = $in['destination'] ?? '';
    if (!ton_addresses_equal($destination, $to)) {
        return ['ok' => true, 'verified' => false, 'error' => 'recipient mismatch'];
    }

    $valNano = (string)($in['value'] ?? '0');
    $actualAmount = wei_to_token($valNano, $m['decimals']);
    if (!amounts_match($amount, $actualAmount, $m['decimals'])) {
        return [
            'ok' => true, 'verified' => false,
            'error' => 'amount mismatch',
            'amount_token' => $actualAmount,
        ];
    }

    if ($expectedMemo !== null) {
        $comment = ton_in_msg_comment($found);
        if ($comment !== $expectedMemo) {
            return [
                'ok' => true, 'verified' => false,
                'error' => 'memo mismatch — buyer must include "' . $expectedMemo . '" in the transfer comment',
                'amount_token' => $actualAmount,
            ];
        }
    }

    // 3 — soft finality check. TON masterchain blocks every ~5s.
    $utime = (int)($found['utime'] ?? 0);
    $age   = time() - $utime;
    $needed = max(0, (int)($m['min_confirms'] ?? 0));
    if ($needed > 0 && $age < 5) {
        return [
            'ok' => true, 'verified' => false,
            'error' => 'awaiting masterchain finality (~5s)',
            'amount_token' => $actualAmount,
        ];
    }

    return [
        'ok'           => true,
        'verified'     => true,
        'block'        => (int)($found['transaction_id']['lt'] ?? 0),
        'amount_token' => $actualAmount,
        'recipient'    => $destination,
        'sender'       => $in['source'] ?? null,
    ];
}
