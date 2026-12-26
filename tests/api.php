<?php
/** End-to-end API checks. Run: php tests/api.php  (starts its own server and a throwaway database). */
declare(strict_types=1);

$db = tempnam(sys_get_temp_dir(), 'fog');
$port = 8300 + getmypid() % 500;
$root = dirname(__DIR__);
$srv = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", '-t', "$root/public", "$root/dev-router.php"], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, $root, ['FOGLINE_DB' => $db] + getenv());
register_shutdown_function(static function () use ($srv, $db): void { proc_terminate($srv); array_map('unlink', glob("$db*")); });
for ($i = 0; $i < 50 && !@fsockopen('127.0.0.1', $port); $i++) { usleep(50000); }

function call(string $method, string $path, mixed $body = null, ?string $token = null, string $type = 'application/json'): array
{
    global $port;
    $h = ["Content-Type: $type"];
    if ($token) { $h[] = "Authorization: Bearer $token"; }
    $res = file_get_contents("http://127.0.0.1:$port/api/$path", false, stream_context_create(['http' => ['method' => $method, 'header' => $h, 'content' => $body === null ? '' : (is_string($body) ? $body : json_encode($body)), 'ignore_errors' => true]]));
    preg_match('/\d{3}/', $http_response_header[0], $m);
    return [(int) $m[0], json_decode((string) $res, true), (string) $res, implode("\n", $http_response_header)];
}
$fails = 0; $n = 0;
function ok(string $what, bool $pass): void { global $fails, $n; $n++; if (!$pass) { $fails++; } echo $pass ? '  ok    ' : '  FAIL  ', $what, "\n"; }

ok('health', call('GET', 'health')[1]['ok'] === true);
[$s, $a] = call('POST', 'players', ['name' => '  Mags  <b> ']); ok('create player, name tidied', $s === 201 && $a['name'] === 'Mags b' && strlen($a['token']) === 64);
$b = call('POST', 'players', ['name' => 'Dez'])[1];
ok('blank name refused', call('POST', 'players', ['name' => '  '])[0] === 422);
ok('who am I', call('GET', 'players/me', null, $a['token'])[1]['name'] === 'Mags b');
ok('no token refused', call('GET', 'players/me')[0] === 401);
ok('bad token refused', call('GET', 'saves', null, 'nope')[0] === 401);
ok('rename', call('PATCH', 'players/me', ['name' => 'Mags'], $a['token'])[1]['name'] === 'Mags');
ok('empty slot is 404', call('GET', 'saves/main', null, $a['token'])[0] === 404);
ok('save', call('PUT', 'saves/main', ['data' => ['cash' => 12.0, 'guns' => ['fists' => 1], 'best' => new stdClass()]], $a['token'])[0] === 200);
$r = call('GET', 'saves/main', null, $a['token']); ok('load', $r[1]['data']['cash'] == 12);
ok('saves are private', call('GET', 'saves/main', null, $b['token'])[0] === 404);
ok('bad slot name refused', call('PUT', 'saves/UP.per', ['data' => []], $a['token'])[0] === 422);
ok('huge body refused', call('PUT', 'saves/main', ['data' => ['x' => str_repeat('a', 70000)]], $a['token'])[0] === 413);
ok('broken JSON refused', call('PUT', 'saves/main', '{"data":', $a['token'])[0] === 400);
ok('wrong content type refused', call('PUT', 'saves/main', '{}', $a['token'], 'text/plain')[0] === 415);
ok('score', call('POST', 'scores', ['board' => 'bridge', 'ms' => 90000], $a['token'])[1]['rank'] === 1);
ok('faster rival ranks first', call('POST', 'scores', ['board' => 'bridge', 'ms' => 80000], $b['token'])[1]['rank'] === 1);
ok('slower retry keeps the best', call('POST', 'scores', ['board' => 'bridge', 'ms' => 99000], $a['token'])[1] === ['board' => 'bridge', 'ms' => 90000, 'rank' => 2]);
ok('board is ordered', array_column(call('GET', 'scores/bridge')[1]['scores'], 'name') === ['Dez', 'Mags']);
ok('impossible time refused', call('POST', 'scores', ['board' => 'bridge', 'ms' => 5], $a['token'])[0] === 422);
ok('unknown board is 404', call('GET', 'scores/nope')[0] === 404);
foreach (['../core/Db', '..%2fcore%2fDb', 'Health', 'nope', '', 'health.php', 'saves/a/b/c'] as $p) { ok("no route: '$p'", call('GET', $p, null, $a['token'])[0] === 404); }
$r = call('DELETE', 'health'); ok('405 lists what is allowed', $r[0] === 405 && str_contains($r[3], 'Allow: GET'));
ok('errors are problem+json', str_contains($r[3], 'application/problem+json'));
ok('delete me', call('DELETE', 'players/me', null, $a['token'])[0] === 204 && call('GET', 'players/me', null, $a['token'])[0] === 401);
ok('scores went too', count(call('GET', 'scores/bridge')[1]['scores']) === 1);
echo $fails ? "\n$fails of $n failed\n" : "\nAll $n passed\n";
exit($fails ? 1 : 0);
