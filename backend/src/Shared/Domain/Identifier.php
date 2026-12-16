<?php
declare(strict_types=1);

namespace Finanzas\Shared\Domain;

final class Identifier
{
    public static function valid(mixed $value): bool
    {
        return is_string($value) && preg_match('/\A[1-9][0-9]{0,18}\z/', $value)
            && (strlen($value) < 19 || strcmp($value, '9223372036854775807') <= 0);
    }
}
