<?php
declare(strict_types=1);

namespace Finanzas\Modules\Auth\Http;

use Finanzas\Modules\Auth\Application\AuthService;
use Finanzas\Modules\Auth\Domain\AuthenticatedSession;
use Finanzas\Modules\Auth\Domain\AuthProblem;
use Finanzas\Shared\Http\ApiException;
use Finanzas\Shared\Http\JsonResponse;
use Finanzas\Shared\Http\Request;

final readonly class AuthController
{
    public function __construct(private AuthService $auth)
    {
    }

    private function domain(callable $operation): mixed
    {
        try {
            return $operation();
        } catch (AuthProblem $problem) {
            throw AuthErrorMapper::convert($problem);
        }
    }

    public function register(Request $request, string $requestId): JsonResponse
    {
        $request->assertNoQuery();
        $input = AuthInput::parse($request->jsonObject(), true);
        $user = $this->domain(fn() => $this->auth->register($input['name'], $input['email'], $input['password'], $request->clientAddress));
        return JsonResponse::success(UserPresenter::user($user), $requestId, 201, ['Location' => '/api/v1/me']);
    }

    public function login(Request $request, string $requestId): JsonResponse
    {
        $request->assertNoQuery();
        $input = AuthInput::parse($request->jsonObject(), false);
        $session = $this->domain(fn() => $this->auth->login($input['email'], $input['password'], $request->clientAddress));
        $session['user'] = UserPresenter::user($session['user']);
        $session['expires_at'] = UserPresenter::timestamp($session['expires_at']);
        return JsonResponse::success($session, $requestId);
    }

    public function me(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $request->assertNoQuery();
        $user = $this->domain(fn() => $this->auth->currentUser($session));
        return JsonResponse::success(UserPresenter::user($user), $requestId);
    }

    public function logout(Request $request, string $requestId, AuthenticatedSession $session): JsonResponse
    {
        $request->assertNoQuery();
        if ($request->body !== '') {
            throw ApiException::validation(['body' => ['Logout no admite cuerpo.']]);
        }
        $this->domain(fn() => $this->auth->logout($session));
        return JsonResponse::success(['revoked' => true], $requestId);
    }
}
