<?php
declare(strict_types=1);

namespace Finanzas\Shared\Domain;

use InvalidArgumentException;

final class Money
{
    // Dominio sin dependencia HTTP. El controlador mapeará la excepción a 422.
    public static function positiveInput(mixed $value): string
    {
        if (!is_string($value) || !preg_match('/\A(?:0|[1-9][0-9]{0,16})\.[0-9]{2}\z/', $value) || $value === '0.00') {
            throw new InvalidArgumentException('Se requiere un importe positivo en texto con dos decimales.');
        }
        return $value;
    }

    public static function formatDatabase(string $value): string
    {
        // No truncar ni redondear si una consulta devuelve una escala inesperada.
        if (!preg_match('/\A-?(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?\z/', $value)) {
            throw new InvalidArgumentException('Decimal de base inválido.');
        }
        return bcadd($value, '0', 2);
    }
}
