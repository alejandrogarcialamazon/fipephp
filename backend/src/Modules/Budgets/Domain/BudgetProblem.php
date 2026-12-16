<?php
declare(strict_types=1);

namespace Finanzas\Modules\Budgets\Domain;

use RuntimeException;

final class BudgetProblem extends RuntimeException
{
    public function __construct(public readonly string $reason)
    {
        parent::__construct($reason);
    }
}
