<?php
declare(strict_types=1);

namespace Finanzas\Modules\Health\Http;

use Finanzas\Modules\Health\Application\CheckReadiness;
use Finanzas\Shared\Http\ApiException;
use Finanzas\Shared\Http\JsonResponse;
use Finanzas\Shared\Http\Request;
use PDOException;

final readonly class HealthController
{
    public function __construct(private CheckReadiness $readiness)
    {
    }

    public function live(Request $request, string $requestId): JsonResponse
    {
        return JsonResponse::success(['status' => 'ok'], $requestId);
    }

    public function ready(Request $request, string $requestId): JsonResponse
    {
        try {
            $ready = $this->readiness->check();
        } catch (PDOException $error) {
            throw new ApiException(503, 'UNAVAILABLE', 'El servicio no está listo.',
                headers: ['Retry-After' => '5'], previous: $error);
        }
        if (!$ready) {
            throw new ApiException(503, 'UNAVAILABLE', 'El servicio no está listo.', headers: ['Retry-After' => '5']);
        }
        return JsonResponse::success(['status' => 'ready'], $requestId);
    }
}
