<?php
declare(strict_types=1);

namespace Finanzas\Modules\Transactions\Domain;

use Finanzas\Shared\Domain\BusinessDate;
use Finanzas\Shared\Domain\Identifier;
use Finanzas\Shared\Domain\Money;
use InvalidArgumentException;

final class MovementRules
{
    public const FIELDS = ['kind', 'account_id', 'destination_account_id', 'category_id', 'currency', 'amount', 'occurred_on', 'description'];

    public static function normalize(array $input, bool $patch = false): array
    {
        $allowed = $patch ? array_values(array_diff(self::FIELDS, ['kind', 'currency'])) : self::FIELDS;
        $errors = [];
        foreach (array_diff(array_keys($input), $allowed) as $field) {
            $errors[$field][] = 'Campo no permitido.';
        }
        if ($input === []) {
            $errors['body'][] = 'Se requiere al menos un campo.';
        }
        if (!$patch) {
            foreach (['kind', 'account_id', 'currency', 'amount', 'occurred_on'] as $field) {
                if (!array_key_exists($field, $input)) {
                    $errors[$field][] = 'Campo requerido.';
                }
            }
            $input += ['destination_account_id' => null, 'category_id' => null, 'description' => ''];
        }
        foreach ($input as $field => $value) {
            if (in_array($field, ['account_id', 'destination_account_id', 'category_id'], true)) {
                if (!(($field !== 'account_id' && $value === null) || Identifier::valid($value))) {
                    $errors[$field][] = 'Se requiere un ID en texto dentro de BIGINT.';
                }
            } elseif ($field === 'amount') {
                try {
                    Money::positiveInput($value);
                } catch (InvalidArgumentException) {
                    $errors[$field][] = 'Importe positivo en texto con exactamente dos decimales y hasta 17 enteros.';
                }
            } elseif ($field === 'occurred_on' && !BusinessDate::valid($value)) {
                $errors[$field][] = 'Fecha contable inválida: usar YYYY-MM-DD entre 1900 y 9999.';
            } elseif ($field === 'description' && (!is_string($value) || mb_strlen($value, 'UTF-8') > 500 || str_contains($value, "\0"))) {
                $errors[$field][] = 'Texto de hasta 500 caracteres, sin NUL.';
            } elseif ($field === 'kind' && !in_array($value, ['income', 'expense', 'transfer'], true)) {
                $errors[$field][] = 'Tipo de movimiento inválido.';
            } elseif ($field === 'currency' && !in_array($value, ['ARS', 'USD'], true)) {
                $errors[$field][] = 'Moneda no permitida.';
            }
        }
        if ($errors !== []) {
            throw new MovementProblem('VALIDATION', $errors);
        }
        if ($patch) {
            return $input;
        }
        // Orden fijo; defaults y null explícito producen el mismo hash canónico.
        $result = [];
        foreach (self::FIELDS as $field) {
            $result[$field] = $input[$field];
        }
        return $result;
    }

    public static function complete(array $input): array
    {
        $data = self::normalize($input);
        if ($data['kind'] === 'transfer') {
            if ($data['destination_account_id'] === null || $data['category_id'] !== null
                || $data['account_id'] === $data['destination_account_id']) {
                throw new MovementProblem('VALIDATION', ['destination_account_id' => ['La transferencia requiere cuentas distintas, destino y categoría null.']]);
            }
        } elseif ($data['category_id'] === null || $data['destination_account_id'] !== null) {
            throw new MovementProblem('VALIDATION', ['category_id' => ['Ingreso/gasto requiere categoría y destino null.']]);
        }
        return $data;
    }
}
