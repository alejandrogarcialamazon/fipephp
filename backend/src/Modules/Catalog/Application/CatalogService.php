<?php
declare(strict_types=1);

namespace Finanzas\Modules\Catalog\Application;

use Finanzas\Modules\Catalog\Domain\CatalogProblem;
use Finanzas\Modules\Catalog\Domain\CatalogResource;

final readonly class CatalogService
{
    public function __construct(private CatalogRepository $repository, private CatalogResource $resource)
    {
    }

    public function currencies(): array
    {
        return $this->repository->currencies();
    }

    public function list(string $userId, array $filters): array
    {
        return $this->repository->list($this->resource, $userId, $filters);
    }

    public function get(string $userId, string $id): array
    {
        return $this->repository->find($this->resource, $userId, $id) ?? throw new CatalogProblem('NOT_FOUND');
    }

    public function create(string $userId, array $input): array
    {
        return $this->repository->create($this->resource, $userId, $input);
    }

    public function update(string $userId, string $id, string $version, array $changes): array
    {
        return $this->repository->update($this->resource, $userId, $id, $version, $changes);
    }
}
