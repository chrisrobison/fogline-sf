<?php
/**
 * /scores: best race time per player per board. Boards are the races in public/data/missions.json,
 * so adding a race there adds its leaderboard here.
 */
declare(strict_types=1);

$race = static function (mixed $board): array {
    $all = json_decode((string) file_get_contents(dirname(__DIR__, 2) . '/public/data/missions.json'), true, 32, JSON_THROW_ON_ERROR)['races'];
    foreach ($all as $r) {
        if ($r['id'] === $board) {
            return $r;
        }
    }
    throw new HttpError(404, 'No such race.');
};

return [
    'GET /{board}' => static function (Request $req, string $board) use ($race): array {
        $race($board);
        $limit = min(100, max(1, (int) (is_string($req->query['limit'] ?? null) ? $req->query['limit'] : 10)));
        return ['board' => $board, 'scores' => Db::run(
            'SELECT p.name, s.ms, s.set_at FROM scores s JOIN players p ON p.id = s.player_id WHERE s.board = ? ORDER BY s.ms, s.set_at LIMIT ?',
            [$board, $limit],
        )->fetchAll()];
    },

    'POST /' => static function (Request $req) use ($race): Response {
        $me = Auth::player($req);
        $in = $req->json();
        $race = $race($in['board'] ?? null);
        $ms = $in['ms'] ?? null;
        // The browser is trusted for the time itself; this only stops the plainly impossible.
        if (!is_int($ms) || $ms < $race['min'] * 1000 || $ms > 3600000) {
            throw new HttpError(422, 'That time is not possible on this race.');
        }
        Db::run(
            'INSERT INTO scores (board, player_id, ms, set_at) VALUES (?, ?, ?, ?)
             ON CONFLICT (board, player_id) DO UPDATE SET ms = excluded.ms, set_at = excluded.set_at WHERE excluded.ms < scores.ms',
            [$race['id'], $me['id'], $ms, time()],
        );
        $best = (int) Db::run('SELECT ms FROM scores WHERE board = ? AND player_id = ?', [$race['id'], $me['id']])->fetchColumn();
        $rank = 1 + (int) Db::run('SELECT COUNT(*) FROM scores WHERE board = ? AND ms < ?', [$race['id'], $best])->fetchColumn();
        return new Response(['board' => $race['id'], 'ms' => $best, 'rank' => $rank], 201);
    },
];
