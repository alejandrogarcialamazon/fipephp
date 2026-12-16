<?php
declare(strict_types=1);

namespace Finanzas\Shared\Http;

final readonly class JsonResponse
{
    private function __construct(public int $status, public array $payload, public array $headers)
    {
    }

    public static function success(mixed $data, string $requestId, int $status = 200, array $headers = [], array $meta = []): self
    {
        return new self($status, [
            'data' => $data,
            'error' => null,
            'meta' => [...$meta, 'request_id' => $requestId],
        ], self::headers($requestId, $headers));
    }

    public static function error(ApiException $error, string $requestId): self
    {
        return new self($error->status, [
            'data' => null,
            'error' => ['code' => $error->errorCode, 'message' => $error->getMessage(), 'fields' => (object) $error->fields],
            'meta' => ['request_id' => $requestId],
        ], self::headers($requestId, $error->headers));
    }

    private static function headers(string $requestId, array $extra): array
    {
        return [...$extra, 'Content-Type' => 'application/json; charset=utf-8',
            'Cache-Control' => 'no-store', 'X-Request-Id' => $requestId, 'X-Content-Type-Options' => 'nosniff'];
    }

    public function json(): string
    {
        // Nunca JSON_NUMERIC_CHECK: los importes y los IDs deben seguir siendo texto.
        return json_encode($this->payload, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    public function emit(bool $head = false): void
    {
        $json = $this->json(); // Serializar antes de enviar status/cabeceras.
        http_response_code($this->status);
        foreach ($this->headers as $name => $value) {
            header($name . ': ' . $value);
        }
        if (!$head) {
            echo $json;
        }
    }
}
