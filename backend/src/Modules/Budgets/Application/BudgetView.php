<?php
declare(strict_types=1);

namespace Finanzas\Modules\Budgets\Application;

use DateTimeImmutable;
use DateTimeZone;
use Finanzas\Shared\Domain\Money;

final class BudgetView
{
    public static function fromRow(array $row): array
    {
        $utc = new DateTimeZone('UTC');
        return ['id' => (string) $row['id'], 'category_id' => (string) $row['category_id'],
            'currency' => $row['currency'], 'month' => substr($row['month'], 0, 7),
            'amount' => Money::formatDatabase($row['amount']), 'spent' => Money::formatDatabase($row['spent']),
            'remaining' => Money::formatDatabase($row['remaining']), 'version' => (string) $row['version'],
            'created_at' => (new DateTimeImmutable($row['created_at']))->setTimezone($utc)->format('Y-m-d\TH:i:s.u\Z'),
            'updated_at' => (new DateTimeImmutable($row['updated_at']))->setTimezone($utc)->format('Y-m-d\TH:i:s.u\Z')];
    }
}
