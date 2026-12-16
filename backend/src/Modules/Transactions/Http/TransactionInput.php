<?php
declare(strict_types=1);

namespace Finanzas\Modules\Transactions\Http;

use Finanzas\Shared\Domain\BusinessDate;
use Finanzas\Shared\Http\ApiException;
use Finanzas\Shared\Http\Request;
use Finanzas\Shared\Http\Values;

final class TransactionInput
{
    public static function key(Request $request): string
    {
        $key = $request->headers['idempotency-key'] ?? '';
        if (!preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/i', $key)) {
            throw ApiException::validation(['Idempotency-Key' => ['Se requiere una clave UUID v4.']]);
        }
        return strtolower($key);
    }

    public static function filters(Request $request): array
    {
        $query = $request->queryParameters(['page', 'per_page', 'from', 'to', 'kind', 'account_id', 'category_id', 'currency']);
        $filters = Values::pagination($query);
        foreach (['from', 'to'] as $field) {
            if (isset($query[$field])) {
                if (!BusinessDate::valid($query[$field])) {
                    throw ApiException::validation([$field => ['Fecha de filtro inválida.']]);
                }
                $filters[$field] = $query[$field];
            }
        }
        if (isset($filters['from'], $filters['to']) && strcmp($filters['from'], $filters['to']) > 0) {
            throw ApiException::validation(['from' => ['from debe ser menor o igual a to.']]);
        }
        foreach (['kind' => ['income', 'expense', 'transfer'], 'currency' => ['ARS', 'USD']] as $field => $values) {
            if (isset($query[$field])) {
                if (!in_array($query[$field], $values, true)) {
                    throw ApiException::validation([$field => ['Valor no permitido.']]);
                }
                $filters[$field] = $query[$field];
            }
        }
        foreach (['account_id', 'category_id'] as $field) {
            if (isset($query[$field])) {
                $filters[$field] = Values::identifier($query[$field], $field);
            }
        }
        return $filters;
    }
}
