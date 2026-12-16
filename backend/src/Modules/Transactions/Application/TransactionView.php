<?php
declare(strict_types=1);

namespace Finanzas\Modules\Transactions\Application;

use DateTimeImmutable;
use DateTimeZone;
use Finanzas\Shared\Domain\Money;

final class TransactionView
{
    public static function fromRow(array $row): array
    {
        $utc = new DateTimeZone('UTC');
        return ['id' => (string) $row['id'], 'kind' => $row['kind'], 'account_id' => (string) $row['account_id'],
            'destination_account_id' => $row['destination_account_id'] === null ? null : (string) $row['destination_account_id'],
            'category_id' => $row['category_id'] === null ? null : (string) $row['category_id'],
            'currency' => $row['currency'], 'amount' => Money::formatDatabase($row['amount']),
            'occurred_on' => $row['occurred_on'], 'description' => $row['description'], 'version' => (string) $row['version'],
            'created_at' => (new DateTimeImmutable($row['created_at']))->setTimezone($utc)->format('Y-m-d\TH:i:s.u\Z'),
            'updated_at' => (new DateTimeImmutable($row['updated_at']))->setTimezone($utc)->format('Y-m-d\TH:i:s.u\Z')];
    }
}
