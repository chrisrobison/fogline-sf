<?php
/** /players: anonymous identities. */
declare(strict_types=1);

return [
    // Create a player. The token is shown once and is the only key to it.
    'POST /' => static function (Request $req): Response {
        $name = Auth::name($req->json()['name'] ?? null);
        $ip = hash('sha256', 'fogline:' . ($_SERVER['REMOTE_ADDR'] ?? ''));
        Db::run('DELETE FROM signups WHERE at < ?', [time() - 3600]);
        if ((int) Db::run('SELECT COUNT(*) FROM signups WHERE ip_hash = ?', [$ip])->fetchColumn() >= 30) {
            throw new HttpError(429, 'Too many new players from here. Try again in an hour.', ['Retry-After' => '3600']);
        }
        Db::run('INSERT INTO signups VALUES (?, ?)', [$ip, time()]);
        $token = bin2hex(random_bytes(32));
        Db::run('INSERT INTO players (name, token_hash, created_at) VALUES (?, ?, ?)', [$name, hash('sha256', $token), time()]);
        return new Response(['id' => (int) Db::pdo()->lastInsertId(), 'name' => $name, 'token' => $token], 201);
    },

    'GET /me' => static fn (Request $req): array => Auth::player($req),

    'PATCH /me' => static function (Request $req): array {
        $me = Auth::player($req);
        $me['name'] = Auth::name($req->json()['name'] ?? null);
        Db::run('UPDATE players SET name = ? WHERE id = ?', [$me['name'], $me['id']]);
        return $me;
    },

    // Forget me: saves and scores go with the player.
    'DELETE /me' => static function (Request $req): Response {
        Db::run('DELETE FROM players WHERE id = ?', [Auth::player($req)['id']]);
        return new Response(null, 204);
    },
];
