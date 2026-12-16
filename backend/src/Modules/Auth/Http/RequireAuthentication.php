<?php
declare(strict_types=1);

namespace Finanzas\Modules\Auth\Http;

use Closure;
use Finanzas\Modules\Auth\Application\AuthService;
use Finanzas\Modules\Auth\Domain\AuthProblem;
use Finanzas\Shared\Http\JsonResponse;
use Finanzas\Shared\Http\Request;

final readonly class RequireAuthentication
{
    public function __construct(private AuthService $auth)
    {
    }

    public function wrap(Closure $next): Closure
    {
        return function (Request $request, string $requestId) use ($next): JsonResponse {
            try {
                if (!preg_match('/\ABearer +([A-Za-z0-9_-]{43})\z/i', $request->headers['authorization'] ?? '', $match)) {
                    throw new AuthProblem('UNAUTHENTICATED');
                }
                $session = $this->auth->authenticate($match[1]);
            } catch (AuthProblem $problem) {
                throw AuthErrorMapper::convert($problem);
            }
            return $next($request, $requestId, $session);
        };
    }
}
