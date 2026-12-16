<?php
declare(strict_types=1);

namespace Finanzas\Modules\Auth\Domain;

final readonly class AuthenticatedSession
{
    public function __construct(public string $userId, public string $tokenId)
    {
    }
}
