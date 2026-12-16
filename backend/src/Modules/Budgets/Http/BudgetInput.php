<?php
declare(strict_types=1);

namespace Finanzas\Modules\Budgets\Http;

use Finanzas\Shared\Domain\Money;
use Finanzas\Shared\Http\ApiException;
use Finanzas\Shared\Http\Request;
use Finanzas\Shared\Http\Values;
use InvalidArgumentException;
use stdClass;

final class BudgetInput
{
    public static function month(mixed $value): string
    {
        if (!is_string($value) || !preg_match('/\A(?:19[0-9]{2}|[2-9][0-9]{3})-(?:0[1-9]|1[0-2])\z/', $value)) {
            throw ApiException::validation(['month' => ['Se requiere YYYY-MM, entre 1900-01 y 9999-12.']]);
        }
        return $value;
    }

    public static function body(stdClass $body, bool $patch): array
    {
        $input = get_object_vars($body);
        $allowed = $patch ? ['amount'] : ['category_id', 'currency', 'month', 'amount'];
        $errors = [];
        foreach (array_diff(array_keys($input), $allowed) as $field) {
            $errors[$field][] = 'Campo no permitido.';
        }
        foreach ($allowed as $field) {
            if (!array_key_exists($field, $input)) {
                $errors[$field][] = 'Campo requerido.';
            }
        }
        if ($errors !== []) {
            throw ApiException::validation($errors);
        }
        try {
            Money::positiveInput($input['amount']);
        } catch (InvalidArgumentException) {
            throw ApiException::validation(['amount' => ['Importe positivo en texto con dos decimales y hasta 17 enteros.']]);
        }
        if (!$patch) {
            Values::identifier($input['category_id'], 'category_id');
            self::month($input['month']);
            if (!in_array($input['currency'], ['ARS', 'USD'], true)) {
                throw ApiException::validation(['currency' => ['Moneda no permitida.']]);
            }
        }
        return $input;
    }

    public static function filters(Request $request): array
    {
        $query = $request->queryParameters(['page', 'per_page', 'month', 'category_id', 'currency']);
        $filters = Values::pagination($query);
        if (isset($query['month'])) {
            $filters['month'] = self::month($query['month']);
        }
        if (isset($query['category_id'])) {
            $filters['category_id'] = Values::identifier($query['category_id'], 'category_id');
        }
        if (isset($query['currency'])) {
            if (!in_array($query['currency'], ['ARS', 'USD'], true)) {
                throw ApiException::validation(['currency' => ['Moneda no permitida.']]);
            }
            $filters['currency'] = $query['currency'];
        }
        return $filters;
    }
}
