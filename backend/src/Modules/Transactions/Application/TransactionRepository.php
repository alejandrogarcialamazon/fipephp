<?php
declare(strict_types=1);

namespace Finanzas\Modules\Transactions\Application;

interface TransactionRepository
{
    public function list(string $userId, array $filters): array;
    public function find(string $userId, string $id): ?array;
    /** Devuelve data pública y replayed; movimiento y recibo se confirman juntos. */
    public function create(string $userId, string $key, string $digest, array $data): array;
    public function update(string $userId, string $id, string $version, array $changes): array;
    public function delete(string $userId, string $id, string $version): void;
}
