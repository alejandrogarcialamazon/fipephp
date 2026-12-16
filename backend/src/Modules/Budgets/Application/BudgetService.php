<?php
declare(strict_types=1);

namespace Finanzas\Modules\Budgets\Application;

use Finanzas\Modules\Budgets\Domain\BudgetProblem;

final readonly class BudgetService
{
    public function __construct(private BudgetRepository $repository)
    {
    }

    public function list(string $userId, array $filters): array
    {
        return $this->repository->list($userId, $filters);
    }

    public function get(string $userId, string $id): array
    {
        return $this->repository->find($userId, $id) ?? throw new BudgetProblem('NOT_FOUND');
    }

    public function create(string $userId, array $input): array
    {
        return $this->repository->create($userId, $input);
    }

    public function update(string $userId, string $id, string $version, string $amount): array
    {
        return $this->repository->update($userId, $id, $version, $amount);
    }

    public function delete(string $userId, string $id, string $version): void
    {
        $this->repository->delete($userId, $id, $version);
    }
}
