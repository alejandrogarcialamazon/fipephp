<?php
declare(strict_types=1);

namespace Finanzas\Modules\Transactions\Infrastructure;

use Finanzas\Modules\Transactions\Application\TransactionRepository;
use Finanzas\Modules\Transactions\Application\TransactionView;
use Finanzas\Modules\Transactions\Domain\MovementProblem;
use Finanzas\Modules\Transactions\Domain\MovementRules;
use Finanzas\Shared\Domain\BusinessDate;
use Finanzas\Shared\Infrastructure\ConnectionFactory;
use PDO;
use Throwable;

final readonly class PdoTransactionRepository implements TransactionRepository
{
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
        $query = $this->connections->get()->prepare('SELECT * FROM transactions
            WHERE user_id=:user_id AND id=:id AND deleted_at IS NULL' . ($lock ? ' FOR UPDATE' : ''));
        $query->execute(['user_id' => $userId, 'id' => $id]);
        return $query->fetch() ?: null;
    }

    public function find(string $userId, string $id): ?array
    {
        $row = $this->row($userId, $id);
        return $row ? TransactionView::fromRow($row) : null;
    }

    /** Bloquea cuentas por ID ascendente y luego categorías por ID ascendente. */
    private function references(string $userId, array $data, ?array $old = null): array
    {
        $accounts = [$data['account_id'], $data['destination_account_id']];
        $categories = [$data['category_id']];
        if ($old !== null) {
            array_push($accounts, $old['account_id'], $old['destination_account_id']);
            $categories[] = $old['category_id'];
        }
        $found = [];
        foreach (['accounts' => $accounts, 'categories' => $categories] as $table => $ids) {
            $ids = array_values(array_unique(array_filter($ids, static fn($id) => $id !== null)));
            usort($ids, static fn(string $a, string $b) => (strlen($a) <=> strlen($b)) ?: strcmp($a, $b));
            $query = $this->connections->get()->prepare('SELECT * FROM ' . $table . ' WHERE user_id=:user_id AND id=:id FOR UPDATE');
            $found[$table] = [];
            foreach ($ids as $id) {
                $query->execute(['user_id' => $userId, 'id' => $id]);
                $row = $query->fetch();
                if (!$row) {
                    throw new MovementProblem('NOT_FOUND');
                }
                $found[$table][$id] = $row;
            }
        }
        return $found;
    }

    private function validateState(string $userId, array $data, array $references): void
    {
        foreach (array_filter([$data['account_id'], $data['destination_account_id']], static fn($id) => $id !== null) as $id) {
            $account = $references['accounts'][$id];
            if ($account['currency'] !== $data['currency']) {
                throw new MovementProblem('VALIDATION', ['currency' => ['Las cuentas deben tener la moneda del movimiento.']]);
            }
            if ($account['archived_at'] !== null) {
                throw new MovementProblem('ARCHIVED');
            }
        }
        if ($data['category_id'] !== null) {
            $category = $references['categories'][$data['category_id']];
            if ($category['kind'] !== $data['kind']) {
                throw new MovementProblem('VALIDATION', ['category_id' => ['La categoría debe ser del mismo tipo que el movimiento.']]);
            }
            if ($category['archived_at'] !== null) {
                throw new MovementProblem('ARCHIVED');
            }
        }
        $user = $this->connections->get()->prepare('SELECT timezone FROM users WHERE id=:user_id');
        $user->execute(['user_id' => $userId]);
        $zone = $user->fetchColumn();
        if ($zone === false) {
            throw new MovementProblem('NOT_FOUND');
        }
        if (!BusinessDate::notFuture($data['occurred_on'], $zone)) {
            throw new MovementProblem('VALIDATION', ['occurred_on' => ['No se permiten movimientos futuros según la zona del usuario.']]);
        }
    }

    public function create(string $userId, string $key, string $digest, array $data): array
    {
        return $this->transaction(function (PDO $pdo) use ($userId, $key, $digest, $data): array {
            // Un choque del hash solo serializa claves adicionales. La identidad
            // real del recibo siempre es su PK (user_id, request_key).
            $lockHex = substr(hash('sha256', 'finanzas:transactions:create:' . $userId . ':' . $key), 0, 16);
            $lock = $pdo->prepare("SELECT pg_advisory_xact_lock(('x' || :lock_hex)::bit(64)::bigint)");
            $lock->execute(['lock_hex' => $lockHex]);
            $receipt = $pdo->prepare("SELECT encode(request_hash, 'hex') AS digest, response_body::text AS response_body
                FROM transaction_requests WHERE user_id=:user_id AND request_key=CAST(:key AS UUID)");
            $receipt->execute(['user_id' => $userId, 'key' => $key]);
            if ($stored = $receipt->fetch()) {
                if (!hash_equals($stored['digest'], $digest)) {
                    throw new MovementProblem('IDEMPOTENCY_CONFLICT');
                }
                return ['data' => json_decode($stored['response_body'], true, flags: JSON_THROW_ON_ERROR), 'replayed' => true];
            }
            $references = $this->references($userId, $data);
            $this->validateState($userId, $data, $references);
            $insert = $pdo->prepare('INSERT INTO transactions(user_id, kind, account_id, destination_account_id, category_id,
                currency, amount, occurred_on, description) VALUES (:user_id, :kind, :account_id, :destination_account_id,
                :category_id, :currency, :amount, :occurred_on, :description) RETURNING *');
            $insert->execute([...$data, 'user_id' => $userId]);
            $view = TransactionView::fromRow($insert->fetch());
            $save = $pdo->prepare("INSERT INTO transaction_requests(user_id, request_key, request_hash, response_body)
                VALUES (:user_id, CAST(:key AS UUID), decode(:digest, 'hex'), CAST(:body AS JSONB))");
            $save->execute(['user_id' => $userId, 'key' => $key, 'digest' => $digest,
                'body' => json_encode($view, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)]);
            return ['data' => $view, 'replayed' => false];
        });
    }

    public function update(string $userId, string $id, string $version, array $changes): array
    {
        return $this->transaction(function (PDO $pdo) use ($userId, $id, $version, $changes): array {
            $old = $this->row($userId, $id, true) ?? throw new MovementProblem('NOT_FOUND');
            if ($old['version'] !== $version) {
                throw new MovementProblem('VERSION_CONFLICT');
            }
            $data = MovementRules::complete(array_replace(array_intersect_key($old, array_flip(MovementRules::FIELDS)), $changes));
            $references = $this->references($userId, $data, $old);
            $this->validateState($userId, $data, $references);
            $query = $pdo->prepare('UPDATE transactions SET account_id=:account_id, destination_account_id=:destination_account_id,
                category_id=:category_id, amount=:amount, occurred_on=:occurred_on, description=:description
                WHERE user_id=:user_id AND id=:id AND version=:version AND deleted_at IS NULL RETURNING *');
            $parameters = array_diff_key($data, ['kind' => true, 'currency' => true]);
            $query->execute([...$parameters, 'user_id' => $userId, 'id' => $id, 'version' => $version]);
            return TransactionView::fromRow($query->fetch());
        });
    }

    public function delete(string $userId, string $id, string $version): void
    {
        $this->transaction(function (PDO $pdo) use ($userId, $id, $version): void {
            $old = $this->row($userId, $id, true) ?? throw new MovementProblem('NOT_FOUND');
            if ($old['version'] !== $version) {
                throw new MovementProblem('VERSION_CONFLICT');
            }
            $this->references($userId, $old); // También si las referencias están archivadas.
            $query = $pdo->prepare('UPDATE transactions SET deleted_at=clock_timestamp()
                WHERE user_id=:user_id AND id=:id AND version=:version AND deleted_at IS NULL');
            $query->execute(['user_id' => $userId, 'id' => $id, 'version' => $version]);
        });
    }

    public function list(string $userId, array $filters): array
    {
        return $this->transaction(function (PDO $pdo) use ($userId, $filters): array {
            foreach (['account_id' => 'accounts', 'category_id' => 'categories'] as $field => $table) {
                if (isset($filters[$field])) {
                    $reference = $pdo->prepare('SELECT id FROM ' . $table . ' WHERE user_id=:user_id AND id=:id');
                    $reference->execute(['user_id' => $userId, 'id' => $filters[$field]]);
                    if (!$reference->fetch()) {
                        throw new MovementProblem('NOT_FOUND');
                    }
                }
            }
            $conditions = ['user_id=:user_id', 'deleted_at IS NULL'];
            $parameters = ['user_id' => $userId];
            foreach (['kind', 'currency', 'category_id'] as $field) {
                if (isset($filters[$field])) {
                    $conditions[] = $field . '=:' . $field;
                    $parameters[$field] = $filters[$field];
                }
            }
            if (isset($filters['account_id'])) {
                $conditions[] = '(account_id=:origin OR destination_account_id=:destination)';
                $parameters['origin'] = $parameters['destination'] = $filters['account_id'];
            }
            foreach (['from' => '>=', 'to' => '<='] as $field => $operator) {
                if (isset($filters[$field])) {
                    $conditions[] = 'occurred_on ' . $operator . ' :' . $field;
                    $parameters[$field] = $filters[$field];
                }
            }
            $where = ' WHERE ' . implode(' AND ', $conditions);
            $count = $pdo->prepare('SELECT count(*) FROM transactions' . $where);
            $count->execute($parameters);
            $total = (int) $count->fetchColumn();
            $query = $pdo->prepare('SELECT * FROM transactions' . $where . ' ORDER BY occurred_on DESC, id DESC LIMIT :limit OFFSET :offset');
            foreach ($parameters as $key => $value) {
                $query->bindValue($key, $value, PDO::PARAM_STR);
            }
            $query->bindValue('limit', $filters['per_page'], PDO::PARAM_INT);
            $query->bindValue('offset', ($filters['page'] - 1) * $filters['per_page'], PDO::PARAM_INT);
            $query->execute();
            return ['items' => array_map(TransactionView::fromRow(...), $query->fetchAll()), 'total' => $total];
        }, true);
    }
}
