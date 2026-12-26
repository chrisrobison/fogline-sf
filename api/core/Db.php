<?php
/**
 * One SQLite file, opened on first use. Schema changes are appended to MIGRATIONS and never edited:
 * SQLite's own user_version remembers how many have run.
 */
declare(strict_types=1);

final class Db
{
    private const MIGRATIONS = [
        'CREATE TABLE players (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            token_hash TEXT NOT NULL UNIQUE,
            created_at INTEGER NOT NULL
        );
        CREATE TABLE saves (
            player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
            slot TEXT NOT NULL,
            data TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (player_id, slot)
        ) WITHOUT ROWID;
        CREATE TABLE scores (
            board TEXT NOT NULL,
            player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
            ms INTEGER NOT NULL,
            set_at INTEGER NOT NULL,
            PRIMARY KEY (board, player_id)
        ) WITHOUT ROWID;
        CREATE INDEX scores_rank ON scores (board, ms);',
        'CREATE TABLE signups (ip_hash TEXT NOT NULL, at INTEGER NOT NULL);
        CREATE INDEX signups_ip ON signups (ip_hash, at);',
    ];

    private static ?PDO $pdo = null;

    public static function pdo(): PDO
    {
        return self::$pdo ??= self::open();
    }

    /** Run a statement with bound values. */
    public static function run(string $sql, array $args = []): PDOStatement
    {
        $st = self::pdo()->prepare($sql);
        $st->execute($args);
        return $st;
    }

    private static function open(): PDO
    {
        $file = getenv('FOGLINE_DB') ?: dirname(__DIR__, 2) . '/storage/fogline.sqlite';
        $pdo = new PDO("sqlite:$file", options: [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
        $pdo->exec('PRAGMA busy_timeout = 4000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON');
        self::migrate($pdo);
        return $pdo;
    }

    private static function migrate(PDO $pdo): void
    {
        $version = static fn (): int => (int) $pdo->query('PRAGMA user_version')->fetchColumn();
        if ($version() >= count(self::MIGRATIONS)) {
            return;
        }
        $pdo->exec('BEGIN IMMEDIATE');            // two first requests at once: the second waits, then finds nothing to do
        try {
            for ($v = $version(); $v < count(self::MIGRATIONS); $v++) {
                $pdo->exec(self::MIGRATIONS[$v]);
                $pdo->exec('PRAGMA user_version = ' . ($v + 1));
            }
            $pdo->exec('COMMIT');
        } catch (Throwable $e) {
            $pdo->exec('ROLLBACK');
            throw $e;
        }
    }
}
