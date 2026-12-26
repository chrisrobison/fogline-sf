<?php
/** /saves: one JSON document per slot, private to its player. */
declare(strict_types=1);

$slot = static function (string $s): string {
    if (!preg_match('/^[a-z0-9-]{1,16}$/D', $s)) {
        throw new HttpError(422, 'Slot names use a-z, 0-9 and dashes, up to 16 characters.');
    }
    return $s;
};

return [
    'GET /' => static fn (Request $req): array => [
        'saves' => Db::run('SELECT slot, updated_at FROM saves WHERE player_id = ? ORDER BY updated_at DESC', [Auth::player($req)['id']])->fetchAll(),
    ],

    'GET /{slot}' => static function (Request $req, string $slot): array {
        $row = Db::run('SELECT slot, data, updated_at FROM saves WHERE player_id = ? AND slot = ?', [Auth::player($req)['id'], $slot])->fetch();
        if (!$row) {
            throw new HttpError(404, 'Nothing saved in that slot.');
        }
        $row['data'] = json_decode($row['data'], false, 32, JSON_THROW_ON_ERROR);   // objects stay objects, even empty ones
        return $row;
    },

    'PUT /{slot}' => static function (Request $req, string $name) use ($slot): array {
        $me = Auth::player($req);
        $data = $req->json()['data'] ?? null;
        if (!is_array($data)) {
            throw new HttpError(422, 'Send {"data": {...}}.');
        }
        $name = $slot($name);
        $count = (int) Db::run('SELECT COUNT(*) FROM saves WHERE player_id = ? AND slot <> ?', [$me['id'], $name])->fetchColumn();
        if ($count >= 8) {
            throw new HttpError(409, 'All save slots are in use.');
        }
        $now = time();
        Db::run(
            'INSERT INTO saves (player_id, slot, data, updated_at) VALUES (?, ?, ?, ?)
             ON CONFLICT (player_id, slot) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at',
            [$me['id'], $name, json_encode($data, JSON_THROW_ON_ERROR), $now],
        );
        return ['slot' => $name, 'updated_at' => $now];
    },

    'DELETE /{slot}' => static function (Request $req, string $slot): Response {
        Db::run('DELETE FROM saves WHERE player_id = ? AND slot = ?', [Auth::player($req)['id'], $slot]);
        return new Response(null, 204);
    },
];
