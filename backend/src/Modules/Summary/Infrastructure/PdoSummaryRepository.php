<?php
declare(strict_types=1);

namespace Finanzas\Modules\Summary\Infrastructure;

use Finanzas\Modules\Summary\Application\SummaryRepository;
use Finanzas\Shared\Domain\Money;
use Finanzas\Shared\Infrastructure\ConnectionFactory;

final readonly class PdoSummaryRepository implements SummaryRepository
{
    public function __construct(private ConnectionFactory $connections)
    {
    }

    public function calculate(string $userId, string $from, string $to, ?string $currency): array
    {
        $query = $this->connections->get()->prepare(file_get_contents(__DIR__ . '/summary.sql'));
        $query->execute(['user_id' => $userId, 'period_from' => $from, 'period_to' => $to, 'currency' => $currency]);
        $result = [];
        while ($row = $query->fetch()) {
            $code = $row['currency'];
            if (!isset($result[$code])) {
                $result[$code] = ['currency' => $code];
                foreach (['opening_balance', 'income', 'expense', 'net', 'closing_balance'] as $field) {
                    $result[$code][$field] = Money::formatDatabase($row[$field]);
                }
                $result[$code]['categories'] = [];
            }
            if ($row['category_id'] !== null) {
                $result[$code]['categories'][] = ['category_id' => (string) $row['category_id'],
                    'kind' => $row['category_kind'], 'total' => Money::formatDatabase($row['category_total'])];
            }
        }
        return array_values($result);
    }
}
