<?php
declare(strict_types=1);

namespace Finanzas\Modules\Summary\Http;

use Finanzas\Shared\Domain\BusinessDate;
use Finanzas\Shared\Http\ApiException;
use Finanzas\Shared\Http\Request;

final class SummaryInput
{
    public static function filters(Request $request): array
    {
        $query = $request->queryParameters(['from', 'to', 'currency']);
        $errors = [];
        foreach (['from', 'to'] as $field) {
            if (!BusinessDate::valid($query[$field] ?? null)) {
                $errors[$field][] = 'Se requiere una fecha YYYY-MM-DD válida entre 1900 y 9999.';
            }
        }
        if ($errors === [] && strcmp($query['from'], $query['to']) > 0) {
            $errors['from'][] = 'from debe ser menor o igual a to.';
        }
        if (isset($query['currency']) && !in_array($query['currency'], ['ARS', 'USD'], true)) {
            $errors['currency'][] = 'Moneda no permitida.';
        }
        if ($errors !== []) {
            throw ApiException::validation($errors);
        }
        return $query;
    }
}
