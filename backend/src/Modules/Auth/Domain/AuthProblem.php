<?php
declare(strict_types=1);

namespace Finanzas\Modules\Auth\Domain;

use RuntimeException;

final class AuthProblem extends RuntimeException
{
    public function __construct(public readonly string $reason, public readonly int $retryAfter = 0)
    {
        parent::__construct($reason);
    }
}
