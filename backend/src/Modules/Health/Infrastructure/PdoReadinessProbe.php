<?php
declare(strict_types=1);

namespace Finanzas\Modules\Health\Infrastructure;

use Finanzas\Modules\Health\Application\ReadinessProbe;
use Finanzas\Shared\Infrastructure\ConnectionFactory;
use RuntimeException;

final readonly class PdoReadinessProbe implements ReadinessProbe
{
    public function __construct(private ConnectionFactory $connections)
    {
    }

    public function check(): bool
    {
        foreach (['pdo_pgsql', 'bcmath', 'mbstring'] as $extension) {
            if (!extension_loaded($extension)) {
                throw new RuntimeException('Extensión requerida no disponible.');
            }
        }
        if (!defined('PASSWORD_ARGON2ID')) {
            throw new RuntimeException('Argon2id no disponible.');
        }
        $query = $this->connections->get()->prepare('SELECT to_regclass(:relation)::text');
        foreach (['users', 'auth_tokens', 'currencies', 'accounts', 'categories', 'transactions',
            'budgets', 'transaction_requests', 'account_entries', 'account_balances', 'auth_rate_limits'] as $relation) {
            $query->execute(['relation' => 'public.' . $relation]);
            if ($query->fetchColumn() === null) {
                return false;
            }
        }
        return true;
    }
}
