<?php
declare(strict_types=1);

namespace Finanzas\Modules\Auth\Http;

use Finanzas\Modules\Auth\Domain\AuthProblem;
use Finanzas\Shared\Http\ApiException;

final class AuthErrorMapper
{
    public static function convert(AuthProblem $problem): ApiException
    {
        return match ($problem->reason) {
            'UNAUTHENTICATED' => new ApiException(401, 'UNAUTHENTICATED', 'Credenciales o sesión inválidas.',
                headers: ['WWW-Authenticate' => 'Bearer realm="finanzas"']),
            'EMAIL_EXISTS' => new ApiException(409, 'CONFLICT', 'El email ya está registrado.', ['email' => ['El email ya está registrado.']]),
            'RATE_LIMITED' => new ApiException(429, 'RATE_LIMITED', 'Demasiados intentos. Intentá nuevamente más tarde.',
                headers: ['Retry-After' => (string) $problem->retryAfter]),
            default => new ApiException(500, 'INTERNAL_ERROR', 'Ocurrió un error interno.'),
        };
    }
}
