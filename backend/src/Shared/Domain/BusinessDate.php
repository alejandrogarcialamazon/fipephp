<?php
declare(strict_types=1);

namespace Finanzas\Shared\Domain;

use DateTimeImmutable;
use DateTimeZone;

final class BusinessDate
{
    public static function valid(mixed $value): bool
    {
        return is_string($value) && preg_match('/\A(?:19[0-9]{2}|[2-9][0-9]{3})-[0-9]{2}-[0-9]{2}\z/', $value)
            && checkdate((int) substr($value, 5, 2), (int) substr($value, 8, 2), (int) substr($value, 0, 4));
    }

    public static function notFuture(string $date, string $timezone, ?DateTimeImmutable $now = null): bool
    {
        $today = ($now ?? new DateTimeImmutable('now'))->setTimezone(new DateTimeZone($timezone))->format('Y-m-d');
        return strcmp($date, $today) <= 0;
    }
}
