<?php
declare(strict_types=1);

namespace Finanzas\Modules\Summary\Http;

use Finanzas\Modules\Auth\Domain\AuthenticatedSession;
use Finanzas\Modules\Summary\Application\SummaryService;
use Finanzas\Shared\Http\JsonResponse;
use Finanzas\Shared\Http\Request;

final readonly class SummaryController
{
    public function __construct(private SummaryService $service)
    {
    }

    public function get(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $filters = SummaryInput::filters($request);
        return JsonResponse::success($this->service->get($session->userId, $filters), $requestId);
    }
}
