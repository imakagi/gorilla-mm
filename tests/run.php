<?php
// Pure-helper tests. No DB connection is opened.
putenv('GORILLA_DB_PASS=test');
putenv('BOT_SECRET=test-bot-secret');
putenv('VERIFY_BOT_SECRET=test-verify-secret');

require_once __DIR__ . '/../php/chains.php';

$fail = 0;
function check(string $name, bool $ok): void {
    global $fail;
    echo ($ok ? "ok   " : "FAIL ") . $name . "\n";
    if (!$ok) $fail++;
}

check('amounts_match exact', amounts_match('1.5', '1.5', 9));
check('amounts_match rejects short pay', !amounts_match('1.5', '1.4', 9));
check('wei_to_token', wei_to_token('1500000000', 9) === '1.5');
check('wei_to_token zero decimals', wei_to_token('42', 0) === '42');
check('ton address valid', chain_validate_address('ton', 'UQ' . str_repeat('A', 46)));
check('ton address invalid', !chain_validate_address('ton', 'not-an-address'));
check('unknown chain invalid', !chain_validate_address('nope', 'UQ' . str_repeat('A', 46)));
check('tg_escape', tg_escape('<b>&</b>') === '&lt;b&gt;&amp;&lt;/b&gt;');
check('mask_email hides user', mask_email('akito@example.com') !== 'akito@example.com'
    && str_ends_with(mask_email('akito@example.com'), '@example.com'));
check('cidr inside', _gm_ip_in_cidr('192.168.1.10', '192.168.1.0/24'));
check('cidr outside', !_gm_ip_in_cidr('192.168.2.10', '192.168.1.0/24'));
check('origin same host', _gm_origin_allowed('https://gorilla.example', 'gorilla.example'));
check('origin foreign host', !_gm_origin_allowed('https://evil.example', 'gorilla.example'));

exit($fail ? 1 : 0);
