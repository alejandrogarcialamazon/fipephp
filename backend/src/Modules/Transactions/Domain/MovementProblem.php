<?php
declare(strict_types=1);

namespace Finanzas\Modules\Transactions\Domain;

use RuntimeException;

final class MovementProblem extends RuntimeException
{
    public function __construct(public readonly string $reason, public readonly array $fields = [])
    {
        parent::__construct($reason);
    }
}
