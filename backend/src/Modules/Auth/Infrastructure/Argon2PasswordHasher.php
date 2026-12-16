<?php
declare(strict_types=1);

namespace Finanzas\Modules\Auth\Infrastructure;

use Finanzas\Modules\Auth\Application\PasswordHasher;

final class Argon2PasswordHasher implements PasswordHasher
{
    private const OPTIONS = ['memory_cost' => 65536, 'time_cost' => 3, 'threads' => 1];
    // Hash de una frase artificial, sin cuenta asociada. Evita la ruta rápida
    // de password_verify cuando el email no existe; no es una credencial real.
    private const DUMMY_HASH = '$argon2id$v=19$m=65536,t=3,p=1$UUZrYjVhQkJUdnA5Vk9Pdg$WLA3cgj9Zy//09OTvW5mStuwB4BdObnOIdpjsqxWCRM';

    public function hash(string $password): string
    {
        return password_hash($password, PASSWORD_ARGON2ID, self::OPTIONS);
    }

    public function verify(string $password, ?string $hash): bool
    {
        return password_verify($password, $hash ?? self::DUMMY_HASH);
    }

    public function needsRehash(string $hash): bool
    {
        return password_needs_rehash($hash, PASSWORD_ARGON2ID, self::OPTIONS);
    }
}
