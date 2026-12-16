<?php
declare(strict_types=1);

namespace Finanzas\Modules\Auth\Infrastructure;

use Finanzas\Modules\Auth\Application\TokenRepository;
use Finanzas\Modules\Auth\Domain\AuthenticatedSession;
use Finanzas\Shared\Infrastructure\ConnectionFactory;

final readonly class PdoTokenRepository implements TokenRepository
{
    public function __construct(private ConnectionFactory $connections)
    {
    }

    public function issue(string $userId, string $digest): string
    {
        $query = $this->connections->get()->prepare("INSERT INTO auth_tokens(user_id, token_hash, expires_at)
            VALUES (:user_id, decode(:digest, 'hex'), CURRENT_TIMESTAMP + INTERVAL '24 hours') RETURNING expires_at");
        $query->execute(['user_id' => $userId, 'digest' => $digest]);
        return $query->fetchColumn();
    }

    public function findValid(string $digest): ?AuthenticatedSession
    {
        $query = $this->connections->get()->prepare("SELECT id, user_id FROM auth_tokens
            WHERE token_hash = decode(:digest, 'hex') AND revoked_at IS NULL AND expires_at > statement_timestamp()");
        $query->execute(['digest' => $digest]);
        $row = $query->fetch();
        return $row ? new AuthenticatedSession($row['user_id'], $row['id']) : null;
    }

    public function revoke(AuthenticatedSession $session): bool
    {
        $query = $this->connections->get()->prepare('UPDATE auth_tokens SET revoked_at = clock_timestamp()
            WHERE id = :id AND user_id = :user_id AND revoked_at IS NULL AND expires_at > statement_timestamp()');
        $query->execute(['id' => $session->tokenId, 'user_id' => $session->userId]);
        return $query->rowCount() === 1;
    }
}
