<?php
declare(strict_types=1);

namespace Finanzas\Shared\Http;

use Closure;
use LogicException;

final class Router
{
    private array $routes = [];
    private array $patterns = [];

    public function add(string $method, string $path, Closure $handler): void
    {
        if (isset($this->routes[$path][$method])) {
            throw new LogicException('Ruta duplicada.');
        }
        $this->routes[$path][$method] = $handler;
        if (str_contains($path, '{id}')) {
            $this->patterns[$path] = '~\A' . str_replace('\\{id\\}', '(?<id>[^/]+)', preg_quote($path, '~')) . '\z~';
        }
    }

    public function dispatch(Request $request, string $requestId): JsonResponse
    {
        $routes = isset($this->patterns[$request->path]) ? null : ($this->routes[$request->path] ?? null);
        if ($routes === null) {
            foreach ($this->patterns as $template => $pattern) {
                if (preg_match($pattern, $request->path, $match)) {
                    $routes = $this->routes[$template];
                    $request = $request->withRouteParameters(['id' => $match['id']]);
                    break;
                }
            }
        }
        if ($routes === null) {
            throw new ApiException(404, 'NOT_FOUND', 'Recurso no encontrado.');
        }
        $method = $request->method === 'HEAD' ? 'GET' : $request->method;
        if (!isset($routes[$method])) {
            $allowed = array_keys($routes);
            if (isset($routes['GET'])) {
                $allowed[] = 'HEAD';
            }
            throw new ApiException(405, 'METHOD_NOT_ALLOWED', 'Método no permitido.', headers: ['Allow' => implode(', ', $allowed)]);
        }
        return $routes[$method]($request, $requestId);
    }
}
