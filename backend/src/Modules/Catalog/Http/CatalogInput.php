<?php
declare(strict_types=1);

namespace Finanzas\Modules\Catalog\Http;

use Finanzas\Modules\Catalog\Domain\CatalogResource;
use Finanzas\Shared\Domain\Identifier;
use Finanzas\Shared\Http\ApiException;
use Finanzas\Shared\Http\Request;
use stdClass;

final class CatalogInput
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

    public static function body(stdClass $body, CatalogResource $resource, bool $patch): array
    {
        $input = get_object_vars($body);
        $allowed = $patch ? ['name', 'archived'] : ($resource === CatalogResource::Accounts ? ['name', 'type', 'currency'] : ['name', 'kind']);
        $errors = [];
        foreach (array_diff(array_keys($input), $allowed) as $field) {
            $errors[$field][] = 'Campo no permitido.';
        }
        if (!$patch || array_key_exists('name', $input)) {
            if (!isset($input['name']) || !is_string($input['name'])) {
                $errors['name'][] = 'Se requiere un nombre de texto.';
            } else {
                $input['name'] = preg_replace('/\A[\p{Z}\s]+|[\p{Z}\s]+\z/u', '', $input['name']);
                if (mb_strlen($input['name'], 'UTF-8') < 1 || mb_strlen($input['name'], 'UTF-8') > 100
                    || preg_match('/[\x00-\x1F\x7F]/', $input['name'])) {
                    $errors['name'][] = 'El nombre debe tener entre 1 y 100 caracteres, sin controles ASCII.';
                }
            }
        }
        if ($patch) {
            if (array_key_exists('archived', $input) && !is_bool($input['archived'])) {
                $errors['archived'][] = 'Se requiere un booleano JSON.';
            }
        } else {
            $enums = $resource === CatalogResource::Accounts
                ? ['type' => ['cash', 'bank', 'wallet'], 'currency' => ['ARS', 'USD']]
                : ['kind' => ['income', 'expense']];
            foreach ($enums as $field => $values) {
                if (!isset($input[$field]) || !in_array($input[$field], $values, true)) {
                    $errors[$field][] = 'Valor no permitido.';
                }
            }
        }
        if ($input === []) {
            $errors['body'][] = 'Se requiere al menos un campo.';
        }
        if ($errors !== []) {
            throw ApiException::validation($errors);
        }
        return $input;
    }

    public static function filters(Request $request, CatalogResource $resource): array
    {
        $allowed = ['page', 'per_page', 'archived'];
        if ($resource === CatalogResource::Categories) {
            $allowed[] = 'kind';
        }
        $query = $request->queryParameters($allowed);
        $filters = ['page' => 1, 'per_page' => 20, 'archived' => 'false'];
        foreach (['page' => 2147483647, 'per_page' => 100] as $field => $maximum) {
            if (isset($query[$field])) {
                if (!preg_match('/\A[1-9][0-9]{0,9}\z/', $query[$field]) || (int) $query[$field] > $maximum) {
                    throw ApiException::validation([$field => ['Entero positivo fuera de rango o formato inválido.']]);
                }
                $filters[$field] = (int) $query[$field];
            }
        }
        if (isset($query['archived'])) {
            if (!in_array($query['archived'], ['false', 'true', 'all'], true)) {
                throw ApiException::validation(['archived' => ['Valor no permitido.']]);
            }
            $filters['archived'] = $query['archived'];
        }
        if (isset($query['kind'])) {
            if (!in_array($query['kind'], ['income', 'expense'], true)) {
                throw ApiException::validation(['kind' => ['Valor no permitido.']]);
            }
            $filters['kind'] = $query['kind'];
        }
        return $filters;
    }
}
