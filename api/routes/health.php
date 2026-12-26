<?php
/** /health: is the API here, and can it reach its database? */
declare(strict_types=1);

return [
    'GET /' => static fn (): array => ['ok' => (bool) Db::run('SELECT 1')->fetchColumn(), 'time' => time()],
];
