<?php
declare(strict_types=1);

namespace Finanzas\Shared\Http;

use Finanzas\Shared\Domain\Identifier;

final class Values
{
    public static function identifier(mixed $value, string $field = 'id'): string
    {
        if (!Identifier::valid($value)) {
            throw ApiException::validation([$field => ['Se requiere un entero positivo canónico en texto dentro de BIGINT.']]);
        }
        return $value;
    }

    public static function version(Request $request): string
    {
        if (!array_key_exists('x-expected-version', $request->headers)) {
            throw new ApiException(428, 'PRECONDITION_REQUIRED', 'Se requiere X-Expected-Version.');
        }
        return self::identifier($request->headers['x-expected-version'], 'X-Expected-Version');
    }

    public static function pagination(array $query): array
    {
        $result = ['page' => 1, 'per_page' => 20];
        foreach (['page' => 2147483647, 'per_page' => 100] as $field => $maximum) {
            if (isset($query[$field])) {
                if (!preg_match('/\A[1-9][0-9]{0,9}\z/', $query[$field]) || (int) $query[$field] > $maximum) {
                    throw ApiException::validation([$field => ['Entero positivo fuera de rango o formato inválido.']]);
                }
                $result[$field] = (int) $query[$field];
            }
        }
        return $result;
    }
}
