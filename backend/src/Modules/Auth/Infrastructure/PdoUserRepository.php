<?php
declare(strict_types=1);

namespace Finanzas\Modules\Auth\Infrastructure;

use Finanzas\Modules\Auth\Application\UserRepository;
use Finanzas\Shared\Infrastructure\ConnectionFactory;

final readonly class PdoUserRepository implements UserRepository
{
    private const PUBLIC_COLUMNS = 'id, name, email, timezone, created_at, updated_at';

    public function __construct(private ConnectionFactory $connections)
    {
    }

    public function create(string $name, string $email, string $hash): ?array
    {
        $query = $this->connections->get()->prepare('INSERT INTO users (name, email, password_hash)
            VALUES (:name, :email, :hash) ON CONFLICT (email) DO NOTHING RETURNING ' . self::PUBLIC_COLUMNS);
        $query->execute(['name' => $name, 'email' => $email, 'hash' => $hash]);
        return $query->fetch() ?: null;
    }

    public function credentials(string $email): ?array
    {
        $query = $this->connections->get()->prepare('SELECT id, password_hash FROM users WHERE email = :email');
        $query->execute(['email' => $email]);
        return $query->fetch() ?: null;
    }

    public function find(string $id): ?array
    {
        $query = $this->connections->get()->prepare('SELECT ' . self::PUBLIC_COLUMNS . ' FROM users WHERE id = :id');
        $query->execute(['id' => $id]);
        return $query->fetch() ?: null;
    }

    public function replaceHash(string $id, string $oldHash, string $newHash): void
    {
        $query = $this->connections->get()->prepare('UPDATE users SET password_hash = :new_hash, updated_at = clock_timestamp()
            WHERE id = :id AND password_hash = :old_hash');
        $query->execute(['new_hash' => $newHash, 'id' => $id, 'old_hash' => $oldHash]);
    }
}
