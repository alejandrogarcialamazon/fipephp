<?php
declare(strict_types=1);

namespace Finanzas\Modules\Budgets\Http;

use Finanzas\Modules\Auth\Domain\AuthenticatedSession;
use Finanzas\Modules\Budgets\Application\BudgetService;
use Finanzas\Modules\Budgets\Domain\BudgetProblem;
use Finanzas\Shared\Http\ApiException;
use Finanzas\Shared\Http\JsonResponse;
use Finanzas\Shared\Http\Request;
use Finanzas\Shared\Http\Values;

final readonly class BudgetController
{
    public function __construct(private BudgetService $service)
    {
    }

    private function domain(callable $operation): mixed
    {
        try {
            return $operation();
        } catch (BudgetProblem $problem) {
            throw match ($problem->reason) {
                'NOT_FOUND' => new ApiException(404, 'NOT_FOUND', 'Recurso no encontrado.'),
                'VERSION_CONFLICT' => new ApiException(409, 'VERSION_CONFLICT', 'El presupuesto cambió. Volvé a leerlo antes de modificarlo.'),
                'DUPLICATE' => new ApiException(409, 'CONFLICT', 'Ya existe un presupuesto para esa categoría, moneda y mes.'),
                'ARCHIVED' => new ApiException(409, 'CONFLICT', 'La categoría está archivada. Restaurala antes de crear o editar.'),
                'CATEGORY_KIND' => ApiException::validation(['category_id' => ['Se requiere una categoría de gasto.']]),
                'CURRENCY' => ApiException::validation(['currency' => ['Moneda no disponible.']]),
                default => new ApiException(500, 'INTERNAL_ERROR', 'Ocurrió un error interno.'),
            };
        }
    }

    private function response(array $data, string $requestId, int $status = 200): JsonResponse
    {
        $headers = ['X-Resource-Version' => $data['version']];
        if ($status === 201) {
            $headers['Location'] = '/api/v1/budgets/'.$data['id'];
        }
        return JsonResponse::success($data, $requestId, $status, $headers);
    }

    public function list(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $filters = BudgetInput::filters($request);
        $result = $this->domain(fn() => $this->service->list($session->userId, $filters));
        return JsonResponse::success($result['items'], $requestId, meta: ['page' => $filters['page'],
            'per_page' => $filters['per_page'], 'total' => $result['total']]);
    }

    public function get(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $request->assertNoQuery();
        $id = Values::identifier($request->routeParameters['id']);
        return $this->response($this->domain(fn() => $this->service->get($session->userId, $id)), $requestId);
    }

    public function create(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $request->assertNoQuery();
        $input = BudgetInput::body($request->jsonObject(), false);
        return $this->response($this->domain(fn() => $this->service->create($session->userId, $input)), $requestId, 201);
    }

    public function update(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $request->assertNoQuery();
        $id = Values::identifier($request->routeParameters['id']);
        $version = Values::version($request);
        $input = BudgetInput::body($request->jsonObject(), true);
        return $this->response($this->domain(fn() => $this->service->update($session->userId, $id, $version, $input['amount'])), $requestId);
    }

    public function delete(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $request->assertNoQuery();
        $id = Values::identifier($request->routeParameters['id']);
        $version = Values::version($request);
        if ($request->body !== '') {
            throw ApiException::validation(['body' => ['DELETE no admite cuerpo.']]);
        }
        $this->domain(fn() => $this->service->delete($session->userId, $id, $version));
        return JsonResponse::success(['id' => $id], $requestId);
    }
}
