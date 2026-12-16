<?php
declare(strict_types=1);

namespace Finanzas\Modules\Budgets\Application;

interface BudgetRepository
{
    public function list(string $userId, array $filters): array;
    public function find(string $userId, string $id): ?array;
    public function create(string $userId, array $input): array;
    public function update(string $userId, string $id, string $version, string $amount): array;
    public function delete(string $userId, string $id, string $version): void;
}
