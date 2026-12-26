<?php
/**
 * Wires the core together and answers one request.
 */
declare(strict_types=1);

require __DIR__ . '/core/Http.php';
require __DIR__ . '/core/Router.php';
require __DIR__ . '/core/Db.php';
require __DIR__ . '/core/Auth.php';

ini_set('display_errors', '0');
set_error_handler(static function (int $no, string $msg, string $file, int $line): bool {
    if (error_reporting() & $no) {
        throw new ErrorException($msg, 0, $no, $file, $line);
    }
    return false;
});

try {
    $request = Request::fromGlobals();
    $response = (new Router(__DIR__ . '/routes'))->dispatch($request);
} catch (HttpError $e) {
    $response = Response::problem($e->getCode(), $e->getMessage(), $e->headers);
} catch (Throwable $e) {
    error_log((string) $e);                       // details go to the log, never to the client
    $response = Response::problem(500, 'Something went wrong on the server.');
}
$response->send();
