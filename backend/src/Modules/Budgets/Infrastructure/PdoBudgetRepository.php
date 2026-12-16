<?php
declare(strict_types=1);

namespace Finanzas\Modules\Budgets\Infrastructure;

use Finanzas\Modules\Budgets\Application\BudgetRepository;
use Finanzas\Modules\Budgets\Application\BudgetView;
use Finanzas\Modules\Budgets\Domain\BudgetProblem;
use Finanzas\Shared\Infrastructure\ConnectionFactory;
use PDO;
use Throwable;

final readonly class PdoBudgetRepository implements BudgetRepository
{
    private const SELECTION = "SELECT b.*, s.spent, b.amount-s.spent AS remaining
        FROM budgets b CROSS JOIN LATERAL (
            SELECT COALESCE(SUM(t.amount), 0::NUMERIC) AS spent FROM transactions t
            WHERE t.user_id=b.user_id AND t.category_id=b.category_id AND t.currency=b.currency
                AND t.kind='expense' AND t.deleted_at IS NULL
                AND t.occurred_on >= b.month AND t.occurred_on < b.month + INTERVAL '1 month'
        ) s";

    public function __construct(private ConnectionFactory $connections)
    {
    }

    private function transaction(callable $operation, bool $readOnly = false): mixed
    {
        $pdo = $this->connections->get();
        $pdo->beginTransaction();
        try {
            if ($readOnly) {
                $pdo->exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
            }
            $result = $operation($pdo);
            $pdo->commit();
            return $result;
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }
    }

    private function row(string $userId, string $id, bool $lock = false): ?array
    {
        $query = $this->connections->get()->prepare('SELECT * FROM budgets WHERE user_id=:user_id AND id=:id' . ($lock ? ' FOR UPDATE' : ''));
        $query->execute(['user_id' => $userId, 'id' => $id]);
        return $query->fetch() ?: null;
    }

    private function category(string $userId, string $id, bool $lock): array
    {
        $query = $this->connections->get()->prepare('SELECT * FROM categories WHERE user_id=:user_id AND id=:id' . ($lock ? ' FOR UPDATE' : ''));
        $query->execute(['user_id' => $userId, 'id' => $id]);
        return $query->fetch() ?: throw new BudgetProblem('NOT_FOUND');
    }

    public function find(string $userId, string $id): ?array
    {
        $query = $this->connections->get()->prepare(self::SELECTION . ' WHERE b.user_id=:user_id AND b.id=:id');
        $query->execute(['user_id' => $userId, 'id' => $id]);
        $row = $query->fetch();
        return $row ? BudgetView::fromRow($row) : null;
    }

    public function list(string $userId, array $filters): array
    {
        return $this->transaction(function (PDO $pdo) use ($userId, $filters): array {
            if (isset($filters['category_id'])) {
                $this->category($userId, $filters['category_id'], false);
            }
            $conditions = ['b.user_id=:user_id'];
            $parameters = ['user_id' => $userId];
            foreach (['category_id', 'currency', 'month'] as $field) {
                if (isset($filters[$field])) {
                    $conditions[] = 'b.' . $field . '=:' . $field;
                    $parameters[$field] = $field === 'month' ? $filters[$field] . '-01' : $filters[$field];
                }
            }
            $where = ' WHERE ' . implode(' AND ', $conditions);
            $count = $pdo->prepare('SELECT count(*) FROM budgets b' . $where);
            $count->execute($parameters);
            $total = (int) $count->fetchColumn();
            $query = $pdo->prepare(self::SELECTION . $where . ' ORDER BY b.id ASC LIMIT :limit OFFSET :offset');
            foreach ($parameters as $key => $value) {
                $query->bindValue($key, $value, PDO::PARAM_STR);
            }
            $query->bindValue('limit', $filters['per_page'], PDO::PARAM_INT);
            $query->bindValue('offset', ($filters['page']-1)*$filters['per_page'], PDO::PARAM_INT);
            $query->execute();
            return ['items' => array_map(BudgetView::fromRow(...), $query->fetchAll()), 'total' => $total];
        }, true);
    }

    public function create(string $userId, array $input): array
    {
        return $this->transaction(function (PDO $pdo) use ($userId, $input): array {
            $category = $this->category($userId, $input['category_id'], true);
            if ($category['kind'] !== 'expense') {
                throw new BudgetProblem('CATEGORY_KIND');
            }
            if ($category['archived_at'] !== null) {
                throw new BudgetProblem('ARCHIVED');
            }
            $currency = $pdo->prepare('SELECT code FROM currencies WHERE code=:code FOR KEY SHARE');
            $currency->execute(['code' => $input['currency']]);
            if (!$currency->fetch()) {
                throw new BudgetProblem('CURRENCY');
            }
            $query = $pdo->prepare('INSERT INTO budgets(user_id, category_id, currency, month, amount)
                VALUES (:user_id, :category_id, :currency, :month, :amount)
                ON CONFLICT (user_id, category_id, currency, month) DO NOTHING RETURNING id');
            $query->execute(['user_id' => $userId, 'category_id' => $input['category_id'], 'currency' => $input['currency'],
                'month' => $input['month'].'-01', 'amount' => $input['amount']]);
            $id = $query->fetchColumn();
            if ($id === false) {
                throw new BudgetProblem('DUPLICATE');
            }
            return $this->find($userId, $id) ?? throw new BudgetProblem('NOT_FOUND');
        });
    }

    /** Categoría antes que presupuesto: compatible con creación y archivo. */
    private function lockExisting(string $userId, string $id, string $version): array
    {
        $seed = $this->row($userId, $id) ?? throw new BudgetProblem('NOT_FOUND');
        $category = $this->category($userId, $seed['category_id'], true);
        $current = $this->row($userId, $id, true) ?? throw new BudgetProblem('NOT_FOUND');
        if ($current['version'] !== $version) {
            throw new BudgetProblem('VERSION_CONFLICT');
        }
        return $category;
    }

    public function update(string $userId, string $id, string $version, string $amount): array
    {
        return $this->transaction(function (PDO $pdo) use ($userId, $id, $version, $amount): array {
            $category = $this->lockExisting($userId, $id, $version);
            if ($category['archived_at'] !== null) {
                throw new BudgetProblem('ARCHIVED');
            }
            $query = $pdo->prepare('UPDATE budgets SET amount=:amount WHERE user_id=:user_id AND id=:id AND version=:version');
            $query->execute(['amount' => $amount, 'user_id' => $userId, 'id' => $id, 'version' => $version]);
            return $this->find($userId, $id) ?? throw new BudgetProblem('NOT_FOUND');
        });
    }

    public function delete(string $userId, string $id, string $version): void
    {
        $this->transaction(function (PDO $pdo) use ($userId, $id, $version): void {
            $this->lockExisting($userId, $id, $version);
            $query = $pdo->prepare('DELETE FROM budgets WHERE user_id=:user_id AND id=:id AND version=:version');
            $query->execute(['user_id' => $userId, 'id' => $id, 'version' => $version]);
        });
    }
}
