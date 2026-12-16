<?php
declare(strict_types=1);

namespace Finanzas\Shared\Infrastructure;

use RuntimeException;

final class DatabaseUnavailable extends RuntimeException
{
}
