<?php
declare(strict_types=1);

namespace Finanzas\Modules\Catalog\Application;

use Finanzas\Modules\Catalog\Domain\CatalogResource;

interface CatalogRepository
{
    public function currencies(): array;
    /** Devuelve items y total desde el mismo snapshot. */
    public function list(CatalogResource $resource, string $userId, array $filters): array;
    public function find(CatalogResource $resource, string $userId, string $id): ?array;
    public function create(CatalogResource $resource, string $userId, array $input): array;
    public function update(CatalogResource $resource, string $userId, string $id, string $version, array $changes): array;
}
