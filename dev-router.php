<?php
/** Local server:  php -S localhost:8000 -t public dev-router.php  (production uses Apache or nginx rules instead). */
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if (preg_match('#^/api(/|$)#', $path)) {
    $_SERVER['SCRIPT_NAME'] = '/api/index.php';
    require __DIR__ . '/public/api/index.php';
    return true;
}
return false;
