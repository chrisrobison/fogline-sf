<?php
/**
 * The core router.
 *
 *   /api/scores/bridge  ->  include routes/scores.php  ->  match "GET /{board}"
 *
 * The first path segment picks a file in routes/. That file returns an array of
 * 'METHOD /pattern' => handler, relative to its own resource. Pattern parts such as {board}
 * are passed to the handler after the request, in order. Adding an endpoint means
 * adding a file: nothing here needs to change, and only the file in use is loaded.
 */
declare(strict_types=1);

final class Router
{
    public function __construct(private string $dir)
    {
    }

    public function dispatch(Request $req): Response
    {
        [$resource, $rest] = array_pad(explode('/', $req->path, 2), 2, '');

        // The name becomes a file name, so it is held to a strict alphabet: no dots, no slashes.
        $file = "$this->dir/$resource.php";
        if (!preg_match('/^[a-z][a-z0-9-]*$/D', $resource) || !is_file($file)) {
            throw new HttpError(404, 'No such resource.');
        }

        $allowed = [];
        foreach ($this->load($file) as $route => $handler) {
            [$method, $pattern] = explode(' ', $route, 2);
            $params = $this->match($pattern, "/$rest");
            if ($params === null) {
                continue;
            }
            if ($method === $req->method || ($method === 'GET' && $req->method === 'HEAD')) {
                $result = $handler($req, ...array_values($params));
                return $result instanceof Response ? $result : new Response($result);
            }
            $allowed[] = $method;
        }

        if (!$allowed) {
            throw new HttpError(404, 'No such resource.');
        }
        $allow = ['Allow' => implode(', ', [...array_unique($allowed), 'OPTIONS'])];
        if ($req->method === 'OPTIONS') {
            return new Response(null, 204, $allow);
        }
        throw new HttpError(405, 'That method is not supported here.', $allow);
    }

    /** Include in a method of its own so route files cannot see the router's local variables. */
    private function load(string $file): array
    {
        return require $file;
    }

    /** '/{id}' against '/42' -> ['id' => '42'], or null when it does not fit. */
    private function match(string $pattern, string $path): ?array
    {
        $regex = preg_replace('/\{(\w+)\}/', '(?<$1>[^/]+)', $pattern);
        if (!preg_match("#^$regex/?$#D", $path, $m)) {
            return null;
        }
        return array_map('rawurldecode', array_filter($m, 'is_string', ARRAY_FILTER_USE_KEY));
    }
}
