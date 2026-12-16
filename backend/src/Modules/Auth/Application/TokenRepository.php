<?php
declare(strict_types=1);

namespace Finanzas\Modules\Auth\Application;

use Finanzas\Modules\Auth\Domain\AuthenticatedSession;

interface TokenRepository
{
    /** Persiste el digest hexadecimal y devuelve expires_at de PostgreSQL. */
    public function issue(string $userId, string $digest): string;
    public function findValid(string $digest): ?AuthenticatedSession;
    public function revoke(AuthenticatedSession $session): bool;
}
