<?php
declare(strict_types=1);

namespace Finanzas\Modules\Auth\Infrastructure;

use Finanzas\Modules\Auth\Application\AttemptLimiter;
use Finanzas\Modules\Auth\Domain\AuthProblem;
use Finanzas\Shared\Infrastructure\ConnectionFactory;
use InvalidArgumentException;

final readonly class PdoAttemptLimiter implements AttemptLimiter
{
    public function __construct(private ConnectionFactory $connections)
    {
    }

    public function consume(string $scope, string $clientAddress): void
    {
        [$maximum, $seconds] = match ($scope) {
            'login' => [20, 900],
            'register' => [5, 3600],
            default => throw new InvalidArgumentException('Scope inválido.'),
        };
        // Una sola sentencia autocommit: también cuenta los intentos fallidos y
        // funciona con varios workers. No extender la ventana al rechazar.
        $query = $this->connections->get()->prepare("INSERT INTO auth_rate_limits(scope, client_hash, window_start, attempts)
            VALUES (:scope, decode(:client, 'hex'), statement_timestamp(), 1)
            ON CONFLICT (scope, client_hash) DO UPDATE SET
                window_start = CASE WHEN auth_rate_limits.window_start <= EXCLUDED.window_start - make_interval(secs => :window_seconds)
                    THEN EXCLUDED.window_start ELSE auth_rate_limits.window_start END,
                attempts = CASE WHEN auth_rate_limits.window_start <= EXCLUDED.window_start - make_interval(secs => :reset_seconds)
                    THEN 1 ELSE LEAST(auth_rate_limits.attempts, CAST(:cap AS INTEGER)) + 1 END
            RETURNING attempts, GREATEST(1, CEIL(EXTRACT(EPOCH FROM
                (window_start + make_interval(secs => :ttl_seconds) - statement_timestamp()))))::text AS retry_after");
        $query->execute(['scope' => $scope, 'client' => hash('sha256', $clientAddress),
            'window_seconds' => $seconds, 'reset_seconds' => $seconds, 'cap' => $maximum, 'ttl_seconds' => $seconds]);
        $row = $query->fetch();
        if ((int) $row['attempts'] > $maximum) {
            throw new AuthProblem('RATE_LIMITED', (int) $row['retry_after']);
        }
    }
}
