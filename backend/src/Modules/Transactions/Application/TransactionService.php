<?php
declare(strict_types=1);

namespace Finanzas\Modules\Transactions\Application;

use Finanzas\Modules\Transactions\Domain\MovementProblem;
use Finanzas\Modules\Transactions\Domain\MovementRules;

final readonly class TransactionService
{
    public function __construct(private TransactionRepository $repository)
    {
    }

    public function list(string $userId, array $filters): array
    {
        return $this->repository->list($userId, $filters);
    }

    public function get(string $userId, string $id): array
    {
        return $this->repository->find($userId, $id) ?? throw new MovementProblem('NOT_FOUND');
    }

    public function create(string $userId, string $key, array $input): array
    {
        $data = MovementRules::complete($input);
        $canonical = json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        return $this->repository->create($userId, $key, hash('sha256', $canonical), $data);
    }

    public function update(string $userId, string $id, string $version, array $input): array
    {
        return $this->repository->update($userId, $id, $version, MovementRules::normalize($input, true));
    }

    public function delete(string $userId, string $id, string $version): void
    {
        $this->repository->delete($userId, $id, $version);
    }
}
