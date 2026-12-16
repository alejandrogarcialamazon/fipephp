<?php
declare(strict_types=1);

namespace Finanzas\Shared\Http;

use Finanzas\Shared\Infrastructure\Logger;
use Finanzas\Shared\Infrastructure\DatabaseUnavailable;
use PDOException;
use Throwable;

final readonly class Kernel
{
    public function __construct(private Router $router, private Logger $logger)
    {
    }

    public function handle(Request $request, string $requestId): JsonResponse
    {
        try {
            $response = $this->router->dispatch($request, $requestId);
            $response->json(); // Capturar errores de serialización antes de emitir.
            return $response;
        } catch (Throwable $error) {
            return $this->failure($error, $requestId);
        }
    }

    private function failure(Throwable $error, string $requestId): JsonResponse
    {
        if (!$error instanceof ApiException || $error->status >= 500) {
            $this->logger->failure($requestId, $error);
        }
        $publicError = match (true) {
            $error instanceof ApiException => $error,
            $error instanceof DatabaseUnavailable,
            $error instanceof PDOException && (str_starts_with((string) $error->getCode(), '08')
                || in_array((string) $error->getCode(), ['40001', '40P01', '55P03', '57014'], true)) =>
                new ApiException(503, 'UNAVAILABLE', 'El servicio no está disponible.', headers: ['Retry-After' => '5']),
            default => new ApiException(500, 'INTERNAL_ERROR', 'Ocurrió un error interno.'),
        };
        return JsonResponse::error($publicError, $requestId);
    }

    public function run(): void
    {
        $requestId = bin2hex(random_bytes(16));
        try {
            $response = $this->handle(Request::fromGlobals(), $requestId);
        } catch (Throwable $error) {
            $response = $this->failure($error, $requestId);
        }
        $response->emit(($_SERVER['REQUEST_METHOD'] ?? '') === 'HEAD');
    }
}
