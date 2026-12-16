<?php
declare(strict_types=1);

namespace Finanzas\Modules\Auth\Http;

use DateTimeImmutable;
use DateTimeZone;

final class UserPresenter
{
    public static function timestamp(string $value): string
    {
        return (new DateTimeImmutable($value))->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.u\Z');
    }

    public static function user(array $row): array
    {
        return ['id' => (string) $row['id'], 'name' => $row['name'], 'email' => $row['email'],
            'timezone' => $row['timezone'], 'created_at' => self::timestamp($row['created_at']),
            'updated_at' => self::timestamp($row['updated_at'])];
    }
}
