<?php
declare(strict_types=1);

namespace Finanzas\Modules\Summary\Application;

final readonly class SummaryService
{
    public function __construct(private SummaryRepository $repository)
    {
    }

    public function get(string $userId, array $filters): array
    {
        return ['from' => $filters['from'], 'to' => $filters['to'],
            'currencies' => $this->repository->calculate($userId, $filters['from'], $filters['to'], $filters['currency'] ?? null)];
    }
}
