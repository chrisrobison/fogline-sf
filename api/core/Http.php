<?php
/**
 * Request in, JSON out. Errors use application/problem+json (RFC 9457).
 */
declare(strict_types=1);

final class HttpError extends RuntimeException
{
    public function __construct(int $status, string $detail, public readonly array $headers = [])
    {
        parent::__construct($detail, $status);
    }
}

final class Request
{
    private const MAX_BODY = 65536;

    public function __construct(
        public readonly string $method,
        public readonly string $path,
        public readonly array $query,
        public readonly array $headers,
        private string $raw,
    ) {
    }

    public static function fromGlobals(): self
    {
        $path = (string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
        // Whatever folder the game is installed in, the API path is what follows the last "/api/" folder.
        $base = rtrim(dirname($_SERVER['SCRIPT_NAME'] ?? ''), '/');
        if ($base !== '' && str_starts_with($path, $base)) {
            $path = substr($path, strlen($base));
        }
        $path = preg_replace('#^/(index\.php/?)?#', '', $path);

        $headers = [];
        foreach ($_SERVER as $k => $v) {
            if (str_starts_with($k, 'HTTP_')) {
                $headers[strtolower(strtr(substr($k, 5), '_', '-'))] = (string) $v;
            }
        }
        $headers['content-type'] = (string) ($_SERVER['CONTENT_TYPE'] ?? '');
        $raw = (string) file_get_contents('php://input', false, null, 0, self::MAX_BODY + 1);

        return new self($_SERVER['REQUEST_METHOD'] ?? 'GET', trim($path, '/'), $_GET, $headers, $raw);
    }

    /** The JSON body as an array. */
    public function json(): array
    {
        if (strlen($this->raw) > self::MAX_BODY) {
            throw new HttpError(413, 'That body is too large.');
        }
        if (!str_starts_with(strtolower($this->headers['content-type'] ?? ''), 'application/json')) {
            throw new HttpError(415, 'Send application/json.');
        }
        $data = json_decode($this->raw, true, 32);
        if (!is_array($data)) {
            throw new HttpError(400, 'The body is not a JSON object.');
        }
        return $data;
    }

    public function bearer(): ?string
    {
        return preg_match('/^Bearer\s+(\S+)$/i', $this->headers['authorization'] ?? '', $m) ? $m[1] : null;
    }
}

final class Response
{
    public function __construct(private mixed $data, private int $status = 200, private array $headers = [])
    {
    }

    public static function problem(int $status, string $detail, array $headers = []): self
    {
        return new self(['status' => $status, 'detail' => $detail], $status, $headers + ['Content-Type' => 'application/problem+json']);
    }

    public function send(): void
    {
        http_response_code($this->status);
        $headers = $this->headers + [
            'Content-Type' => 'application/json; charset=utf-8',
            'Cache-Control' => 'no-store',
            'X-Content-Type-Options' => 'nosniff',
        ];
        foreach ($headers as $k => $v) {
            header("$k: $v");
        }
        if ($this->status !== 204 && ($_SERVER['REQUEST_METHOD'] ?? '') !== 'HEAD') {
            echo json_encode($this->data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR | JSON_PRESERVE_ZERO_FRACTION);
        }
    }
}
