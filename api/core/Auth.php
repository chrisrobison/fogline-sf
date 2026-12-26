<?php
/**
 * Players are anonymous: the server hands out one random token and stores only its hash.
 */
declare(strict_types=1);

final class Auth
{
    public static function player(Request $req): array
    {
        $token = $req->bearer();
        $row = $token === null ? false
            : Db::run('SELECT id, name, created_at FROM players WHERE token_hash = ?', [hash('sha256', $token)])->fetch();
        if (!$row) {
            throw new HttpError(401, 'A valid player token is needed.', ['WWW-Authenticate' => 'Bearer']);
        }
        return $row;
    }

    /** Tidy a display name, or refuse it. */
    public static function name(mixed $raw): string
    {
        $name = is_string($raw) ? preg_replace('/\s+/u', ' ', preg_replace('/[\p{C}<>]/u', '', $raw) ?? '') : '';
        $name = trim(mb_substr((string) $name, 0, 20));
        if ($name === '') {
            throw new HttpError(422, 'Pick a name of 1 to 20 characters.');
        }
        return $name;
    }
}
