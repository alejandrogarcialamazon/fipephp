<?php
declare(strict_types=1);

namespace Finanzas\Modules\Auth\Application;

interface PasswordHasher
{
    public function hash(string $password): string;
    /** Con hash null también realiza una verificación Argon2id. */
    public function verify(string $password, ?string $hash): bool;
    public function needsRehash(string $hash): bool;
}
