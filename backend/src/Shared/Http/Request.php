<?php
declare(strict_types=1);

namespace Finanzas\Shared\Http;

use stdClass;

final readonly class Request
{
    public const MAX_BODY_BYTES = 65536;

    public function __construct(public string $method, public string $path, public array $headers = [], public string $body = '', public string $clientAddress = 'unknown', public string $queryString = '', public array $routeParameters = [])
    {
        if (strlen($body) > self::MAX_BODY_BYTES) {
            throw new ApiException(413, 'PAYLOAD_TOO_LARGE', 'El cuerpo supera el límite de 64 KiB.');
        }
    }

    public static function fromGlobals(): self
    {
        $headers = [];
        if (function_exists('getallheaders')) {
            foreach (getallheaders() as $name => $value) {
                $headers[strtolower($name)] = $value;
            }
        }
        foreach ($_SERVER as $name => $value) {
            if (str_starts_with($name, 'HTTP_')) {
                $headers[strtolower(str_replace('_', '-', substr($name, 5)))] = (string) $value;
            }
        }
        foreach (['CONTENT_TYPE', 'CONTENT_LENGTH'] as $key) {
            if (isset($_SERVER[$key])) {
                $headers[strtolower(str_replace('_', '-', $key))] = (string) $_SERVER[$key];
            }
        }
        $length = $headers['content-length'] ?? null;
        if ($length !== null && (!preg_match('/\A[0-9]+\z/', $length) || strlen(ltrim($length, '0')) > 5 || (int) $length > self::MAX_BODY_BYTES)) {
            throw new ApiException(413, 'PAYLOAD_TOO_LARGE', 'El cuerpo supera el límite de 64 KiB.');
        }
        $body = file_get_contents('php://input', false, null, 0, self::MAX_BODY_BYTES + 1);
        [$path, $queryString] = array_pad(explode('?', $_SERVER['REQUEST_URI'] ?? '/', 2), 2, '');
        if (!isset($headers['authorization']) && isset($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
            $headers['authorization'] = (string) $_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
        }
        return new self($_SERVER['REQUEST_METHOD'] ?? 'GET', $path, $headers, $body === false ? '' : $body,
            (string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown'), $queryString);
    }

    public function assertNoQuery(): void
    {
        if ($this->queryString !== '') {
            throw ApiException::validation(['query' => ['Este endpoint no admite parámetros de consulta.']]);
        }
    }

    public function withRouteParameters(array $parameters): self
    {
        return new self($this->method, $this->path, $this->headers, $this->body,
            $this->clientAddress, $this->queryString, $parameters);
    }

    public function queryParameters(array $allowed): array
    {
        if ($this->queryString === '') {
            return [];
        }
        $values = [];
        foreach (explode('&', $this->queryString) as $pair) {
            if ($pair === '' || preg_match('/%(?![A-Fa-f0-9]{2})/', $pair)) {
                throw ApiException::validation(['query' => ['Consulta malformada.']]);
            }
            [$key, $value] = array_pad(explode('=', $pair, 2), 2, '');
            $key = urldecode($key);
            $value = urldecode($value);
            if (!mb_check_encoding($key, 'UTF-8') || !mb_check_encoding($value, 'UTF-8')
                || preg_match('/[\x00-\x1F\x7F]/', $key . $value)) {
                throw ApiException::validation(['query' => ['Consulta malformada.']]);
            }
            if (!in_array($key, $allowed, true) || array_key_exists($key, $values)) {
                throw ApiException::validation(['query' => ['Parámetro desconocido o repetido.']]);
            }
            $values[$key] = $value;
        }
        return $values;
    }

    public function jsonObject(): stdClass
    {
        $type = strtolower(trim(explode(';', $this->headers['content-type'] ?? '', 2)[0]));
        if ($type !== 'application/json') {
            throw new ApiException(415, 'UNSUPPORTED_MEDIA_TYPE', 'Se requiere Content-Type application/json.');
        }
        return (new JsonObjectDecoder())->decode($this->body);
    }
}
