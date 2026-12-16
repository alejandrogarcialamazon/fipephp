<?php
declare(strict_types=1);

namespace Finanzas\Modules\Catalog\Domain;

use RuntimeException;

final class CatalogProblem extends RuntimeException
{
    public function __construct(public readonly string $reason)
    {
        parent::__construct($reason);
    }
}
