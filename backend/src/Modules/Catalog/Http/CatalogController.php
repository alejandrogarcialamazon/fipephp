<?php
declare(strict_types=1);

namespace Finanzas\Modules\Catalog\Http;

use Finanzas\Modules\Auth\Domain\AuthenticatedSession;
use Finanzas\Modules\Catalog\Application\CatalogService;
use Finanzas\Modules\Catalog\Domain\CatalogProblem;
use Finanzas\Modules\Catalog\Domain\CatalogResource;
use Finanzas\Shared\Http\ApiException;
use Finanzas\Shared\Http\JsonResponse;
use Finanzas\Shared\Http\Request;

final readonly class CatalogController
{
    public function __construct(private CatalogService $service, private CatalogResource $resource)
    {
    }

    private function domain(callable $operation): mixed
    {
        try {
            return $operation();
        } catch (CatalogProblem $error) {
            throw match ($error->reason) {
                'NOT_FOUND' => new ApiException(404, 'NOT_FOUND', 'Recurso no encontrado.'),
                'VERSION_CONFLICT' => new ApiException(409, 'VERSION_CONFLICT', 'El recurso cambió. Volvé a leerlo antes de modificarlo.'),
                'DUPLICATE_NAME' => new ApiException(409, 'CONFLICT', 'Ya existe una categoría activa con ese nombre y tipo.',
                    ['name' => ['Nombre de categoría duplicado para este tipo.']]),
                'UNKNOWN_CURRENCY' => ApiException::validation(['currency' => ['Moneda no disponible.']]),
                default => new ApiException(500, 'INTERNAL_ERROR', 'Ocurrió un error interno.'),
            };
        }
    }

    private function response(array $row, string $requestId, int $status = 200): JsonResponse
    {
        $data = CatalogPresenter::resource($row, $this->resource);
        $headers = ['X-Resource-Version' => $data['version']];
        if ($status === 201) {
            $headers['Location'] = '/api/v1/' . $this->resource->value . '/' . $data['id'];
        }
        return JsonResponse::success($data, $requestId, $status, $headers);
    }

    public function currencies(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $request->assertNoQuery();
        $items = array_map(static fn(array $row) => ['code' => $row['code'], 'minor_units' => (int) $row['minor_units']], $this->service->currencies());
        return JsonResponse::success($items, $requestId);
    }

    public function list(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $filters = CatalogInput::filters($request, $this->resource);
        $result = $this->domain(fn() => $this->service->list($session->userId, $filters));
        $items = array_map(fn(array $row) => CatalogPresenter::resource($row, $this->resource), $result['items']);
        return JsonResponse::success($items, $requestId, meta: ['page' => $filters['page'],
            'per_page' => $filters['per_page'], 'total' => $result['total']]);
    }

    public function get(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $request->assertNoQuery();
        $id = CatalogInput::identifier($request->routeParameters['id']);
        return $this->response($this->domain(fn() => $this->service->get($session->userId, $id)), $requestId);
    }

    public function create(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $request->assertNoQuery();
        $input = CatalogInput::body($request->jsonObject(), $this->resource, false);
        return $this->response($this->domain(fn() => $this->service->create($session->userId, $input)), $requestId, 201);
    }

    public function update(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $request->assertNoQuery();
        $id = CatalogInput::identifier($request->routeParameters['id']);
        $version = CatalogInput::version($request);
        $changes = CatalogInput::body($request->jsonObject(), $this->resource, true);
        return $this->response($this->domain(fn() => $this->service->update($session->userId, $id, $version, $changes)), $requestId);
    }

    public function delete(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $request->assertNoQuery();
        $id = CatalogInput::identifier($request->routeParameters['id']);
        $version = CatalogInput::version($request);
        if ($request->body !== '') {
            throw ApiException::validation(['body' => ['DELETE no admite cuerpo.']]);
        }
        $this->domain(fn() => $this->service->update($session->userId, $id, $version, ['archived' => true]));
        return JsonResponse::success(['id' => $id], $requestId);
    }
}
