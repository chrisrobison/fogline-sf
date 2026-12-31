<?php
/**
 * Answers mp.json: starts the shared city (server/server.mjs) if it is not running.
 *
 * Settings come from the environment, all optional:
 *   FOGLINE_PORT  port on 127.0.0.1 (8090). public/.htaccess must proxy to the same one.
 *   FOGLINE_NODE  path to Node 22 or newer
 */
declare(strict_types=1);

const START_SECONDS = 15;

/** What the running server says about itself, or null. */
function fogline_status(int $port): ?array
{
    $body = @file_get_contents("http://127.0.0.1:$port/mp.json", false, stream_context_create(['http' => ['timeout' => 2]]));
    $status = $body === false ? null : json_decode($body, true);
    return isset($status['ws'], $status['players'], $status['max']) ? $status : null;
}

function fogline_node(): ?string
{
    $nvm = glob('/home/*/.nvm/versions/node/v{2[2-9],[3-9][0-9]}.*/bin/node', GLOB_BRACE) ?: [];
    natsort($nvm);
    foreach ([getenv('FOGLINE_NODE'), ...array_reverse($nvm), '/usr/local/bin/node', '/usr/bin/node'] as $node) {
        if ($node && is_executable($node)) {
            return $node;
        }
    }
    return null;
}

/** Start the server once, however many requests arrive together, and wait for it to answer. */
function fogline_start(int $port): ?array
{
    $root = dirname(__DIR__);
    $lock = @fopen("$root/storage/node.lock", 'c');
    $node = fogline_node();
    if (!$lock || !$node || !flock($lock, LOCK_EX)) {
        error_log('Fogline: cannot start the server: ' . ($node ? 'storage/ is not writable' : 'no Node found'));
        return null;
    }
    if ($status = fogline_status($port)) {
        return $status;                           // someone else started it while we waited
    }
    // The server outlives this request, so it must not keep PHP's sockets or the lock open.
    $script = 'for f in /proc/$$/fd/*; do n=${f##*/}; [ "$n" -gt 2 ] && eval "exec $n>&-"; done 2>/dev/null; '
        . 'cd ' . escapeshellarg($root) . ' || exit; HOST=127.0.0.1 PORT=' . $port
        . ' setsid nohup ' . escapeshellarg($node) . ' server/server.mjs </dev/null >>storage/node.log 2>&1 &';
    exec('bash -c ' . escapeshellarg($script) . ' >/dev/null 2>&1');   // or exec() waits for the server to end

    for ($end = microtime(true) + START_SECONDS; microtime(true) < $end;) {
        usleep(250_000);
        if ($status = fogline_status($port)) {
            return $status;
        }
    }
    error_log('Fogline: the server did not come up; see storage/node.log');
    return null;
}

$port = (int) (getenv('FOGLINE_PORT') ?: 8090);
$status = fogline_status($port) ?? fogline_start($port);

header('Content-Type: application/json');
header('Cache-Control: no-store');
if (!$status) {
    http_response_code(503);                      // the page then offers single player only
    echo '{}';
    return;
}
// Relative, so it works whatever folder the game is installed in.
echo json_encode(['ws' => 'ws', 'players' => $status['players'], 'max' => $status['max']]);
