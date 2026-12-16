<?php
declare(strict_types=1);

namespace Finanzas\Modules\Auth\Application;

interface UserRepository
{
    /** Devuelve solo campos públicos; null si el email ya existe. */
    public function create(string $name, string $email, string $hash): ?array;
    /** Registro interno, incluye password_hash. Nunca serializar directamente. */
    public function credentials(string $email): ?array;
    public function find(string $id): ?array;
    public function replaceHash(string $id, string $oldHash, string $newHash): void;
}
