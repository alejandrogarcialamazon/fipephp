<?php
declare(strict_types=1);

namespace Finanzas\Shared\Infrastructure;

use PDOException;
use Throwable;

final class Logger
{
    public function failure(string $requestId, Throwable $error): void
    {
        $cause = $error->getPrevious() ?? $error;
        $entry = ['event' => 'request_failed', 'request_id' => $requestId, 'exception_type' => $cause::class];
        if ($cause instanceof PDOException && preg_match('/\A[A-Z0-9]{5}\z/', (string) $cause->getCode())) {
            $entry['sqlstate'] = (string) $cause->getCode();
        }
        // No registrar message/trace: pueden contener DSN, SQL, parámetros o secretos.
        error_log(json_encode($entry, JSON_THROW_ON_ERROR));
    }
}
