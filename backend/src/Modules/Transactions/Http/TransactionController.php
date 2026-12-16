<?php
declare(strict_types=1);

namespace Finanzas\Modules\Transactions\Http;

use Finanzas\Modules\Auth\Domain\AuthenticatedSession;
use Finanzas\Modules\Transactions\Application\TransactionService;
use Finanzas\Modules\Transactions\Domain\MovementProblem;
use Finanzas\Shared\Http\ApiException;
use Finanzas\Shared\Http\JsonResponse;
use Finanzas\Shared\Http\Request;
use Finanzas\Shared\Http\Values;

final readonly class TransactionController
{
    public function __construct(private TransactionService $service)
    {
    }

    private function domain(callable $operation): mixed
    {
        try {
            return $operation();
        } catch (MovementProblem $problem) {
            throw match ($problem->reason) {
                'VALIDATION' => ApiException::validation($problem->fields),
                'NOT_FOUND' => new ApiException(404, 'NOT_FOUND', 'Recurso no encontrado.'),
                'VERSION_CONFLICT' => new ApiException(409, 'VERSION_CONFLICT', 'El movimiento cambió. Volvé a leerlo antes de modificarlo.'),
                'IDEMPOTENCY_CONFLICT' => new ApiException(409, 'CONFLICT', 'La clave de idempotencia ya se usó con otro cuerpo.'),
                'ARCHIVED' => new ApiException(409, 'CONFLICT', 'Una referencia está archivada. Desarchivala antes de editar o crear.'),
                default => new ApiException(500, 'INTERNAL_ERROR', 'Ocurrió un error interno.'),
            };
        }
    }

    private function response(array $data, string $requestId, int $status = 200, bool $replayed = false): JsonResponse
    {
        $headers = ['X-Resource-Version' => $data['version']];
        if ($status === 201) {
            $headers['Location'] = '/api/v1/transactions/' . $data['id'];
        }
        if ($replayed) {
            $headers['Idempotency-Replayed'] = 'true';
        }
        return JsonResponse::success($data, $requestId, $status, $headers);
    }

    public function create(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $request->assertNoQuery();
        $key = TransactionInput::key($request);
        $input = get_object_vars($request->jsonObject());
        $result = $this->domain(fn() => $this->service->create($session->userId, $key, $input));
        return $this->response($result['data'], $requestId, 201, $result['replayed']);
    }

    public function list(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $filters = TransactionInput::filters($request);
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

    public function update(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $request->assertNoQuery();
        $id = Values::identifier($request->routeParameters['id']);
        $version = Values::version($request);
        $input = get_object_vars($request->jsonObject());
        return $this->response($this->domain(fn() => $this->service->update($session->userId, $id, $version, $input)), $requestId);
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
