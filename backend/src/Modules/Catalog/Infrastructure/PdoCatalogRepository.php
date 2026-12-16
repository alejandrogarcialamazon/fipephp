<?php
declare(strict_types=1);

namespace Finanzas\Modules\Catalog\Infrastructure;

use Finanzas\Modules\Catalog\Application\CatalogRepository;
use Finanzas\Modules\Catalog\Domain\CatalogProblem;
use Finanzas\Modules\Catalog\Domain\CatalogResource;
use Finanzas\Shared\Infrastructure\ConnectionFactory;
use PDO;
use PDOException;
use Throwable;

final readonly class PdoCatalogRepository implements CatalogRepository
{
    public function __construct(private ConnectionFactory $connections)
    {
    }

    // Los identificadores SQL provienen exclusivamente del enum del código.
    private function selection(CatalogResource $resource): string
    {
        if ($resource === CatalogResource::Accounts) {
            return 'SELECT r.*, COALESCE(b.balance, 0::numeric) AS balance FROM accounts r
                LEFT JOIN account_balances b ON b.user_id=r.user_id AND b.account_id=r.id AND b.currency=r.currency';
        }
        return 'SELECT r.* FROM categories r';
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

    public function currencies(): array
    {
        return $this->connections->get()->query('SELECT code, minor_units FROM currencies ORDER BY code')->fetchAll();
    }

    public function list(CatalogResource $resource, string $userId, array $filters): array
    {
        return $this->transaction(function (PDO $pdo) use ($resource, $userId, $filters): array {
            $conditions = ['r.user_id = :user_id'];
            $parameters = ['user_id' => $userId];
            if ($filters['archived'] !== 'all') {
                $conditions[] = $filters['archived'] === 'true' ? 'r.archived_at IS NOT NULL' : 'r.archived_at IS NULL';
            }
            if (isset($filters['kind'])) {
                $conditions[] = 'r.kind = :kind';
                $parameters['kind'] = $filters['kind'];
            }
            $where = ' WHERE ' . implode(' AND ', $conditions);
            $count = $pdo->prepare('SELECT count(*) FROM ' . $resource->value . ' r' . $where);
            $count->execute($parameters);
            $total = (int) $count->fetchColumn();
            $query = $pdo->prepare($this->selection($resource) . $where . ' ORDER BY r.id ASC LIMIT :limit OFFSET :offset');
            foreach ($parameters as $key => $value) {
                $query->bindValue($key, $value, PDO::PARAM_STR);
            }
            $query->bindValue('limit', $filters['per_page'], PDO::PARAM_INT);
            $query->bindValue('offset', ($filters['page'] - 1) * $filters['per_page'], PDO::PARAM_INT);
            $query->execute();
            return ['items' => $query->fetchAll(), 'total' => $total];
        }, true);
    }

    public function find(CatalogResource $resource, string $userId, string $id): ?array
    {
        $query = $this->connections->get()->prepare($this->selection($resource) . ' WHERE r.user_id=:user_id AND r.id=:id');
        $query->execute(['user_id' => $userId, 'id' => $id]);
        return $query->fetch() ?: null;
    }

    public function create(CatalogResource $resource, string $userId, array $input): array
    {
        return $this->transaction(function (PDO $pdo) use ($resource, $userId, $input): array {
            if ($resource === CatalogResource::Accounts) {
                $currency = $pdo->prepare('SELECT code FROM currencies WHERE code=:currency FOR KEY SHARE');
                $currency->execute(['currency' => $input['currency']]);
                if (!$currency->fetch()) {
                    throw new CatalogProblem('UNKNOWN_CURRENCY');
                }
                $query = $pdo->prepare('INSERT INTO accounts(user_id, name, type, currency)
                    VALUES (:user_id, :name, :type, :currency) RETURNING id');
            } else {
                $query = $pdo->prepare('INSERT INTO categories(user_id, name, kind) VALUES (:user_id, :name, :kind)
                    ON CONFLICT (user_id, kind, lower(btrim(name))) WHERE archived_at IS NULL DO NOTHING RETURNING id');
            }
            $parameters = ['name' => $input['name'], 'user_id' => $userId];
            if ($resource === CatalogResource::Accounts) {
                $parameters += ['type' => $input['type'], 'currency' => $input['currency']];
            } else {
                $parameters['kind'] = $input['kind'];
            }
            $query->execute($parameters);
            $id = $query->fetchColumn();
            if ($id === false) {
                throw new CatalogProblem('DUPLICATE_NAME');
            }
            return $this->find($resource, $userId, $id) ?? throw new CatalogProblem('NOT_FOUND');
        });
    }

    public function update(CatalogResource $resource, string $userId, string $id, string $version, array $changes): array
    {
        try {
            return $this->transaction(function (PDO $pdo) use ($resource, $userId, $id, $version, $changes): array {
                $row = $pdo->prepare('SELECT version FROM ' . $resource->value . ' WHERE user_id=:user_id AND id=:id FOR UPDATE');
                $row->execute(['user_id' => $userId, 'id' => $id]);
                $current = $row->fetch();
                if (!$current) {
                    throw new CatalogProblem('NOT_FOUND');
                }
                if ($current['version'] !== $version) {
                    throw new CatalogProblem('VERSION_CONFLICT');
                }
                $sets = [];
                $parameters = ['user_id' => $userId, 'id' => $id, 'version' => $version];
                if (array_key_exists('name', $changes)) {
                    $sets[] = 'name=:name';
                    $parameters['name'] = $changes['name'];
                }
                if (array_key_exists('archived', $changes)) {
                    $sets[] = 'archived_at = CASE WHEN CAST(:archived AS INTEGER)=1 THEN COALESCE(archived_at, CURRENT_TIMESTAMP) ELSE NULL END';
                    $parameters['archived'] = $changes['archived'] ? 1 : 0;
                }
                $query = $pdo->prepare('UPDATE ' . $resource->value . ' SET ' . implode(', ', $sets)
                    . ' WHERE user_id=:user_id AND id=:id AND version=:version');
                $query->execute($parameters);
                return $this->find($resource, $userId, $id) ?? throw new CatalogProblem('NOT_FOUND');
            });
        } catch (PDOException $error) {
            // En este UPDATE solo se modifican nombre/archivo: la única UNIQUE
            // que puede colisionar es categories_active_name_idx.
            if ($resource === CatalogResource::Categories && $error->getCode() === '23505') {
                throw new CatalogProblem('DUPLICATE_NAME');
            }
            throw $error;
        }
    }
}
