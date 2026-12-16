<?php
declare(strict_types=1);

namespace Finanzas\Modules\Auth\Application;

use Finanzas\Modules\Auth\Domain\AuthenticatedSession;
use Finanzas\Modules\Auth\Domain\AuthProblem;

final readonly class AuthService
{
    public function __construct(
        private UserRepository $users,
        private TokenRepository $tokens,
        private PasswordHasher $passwords,
        private AttemptLimiter $attempts,
    ) {
    }

    public function register(string $name, string $email, string $password, string $clientAddress): array
    {
        $this->attempts->consume('register', $clientAddress);
        $user = $this->users->create($name, $email, $this->passwords->hash($password));
        return $user ?? throw new AuthProblem('EMAIL_EXISTS');
    }

    public function login(string $email, string $password, string $clientAddress): array
    {
        $this->attempts->consume('login', $clientAddress);
        $user = $this->users->credentials($email);
        $valid = $this->passwords->verify($password, $user['password_hash'] ?? null);
        if ($user === null || !$valid) {
            throw new AuthProblem('UNAUTHENTICATED');
        }
        if ($this->passwords->needsRehash($user['password_hash'])) {
            $this->users->replaceHash($user['id'], $user['password_hash'], $this->passwords->hash($password));
        }
        $publicUser = $this->users->find($user['id']) ?? throw new AuthProblem('UNAUTHENTICATED');
        $token = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
        $expires = $this->tokens->issue($user['id'], hash('sha256', $token));
        return ['token' => $token, 'token_type' => 'Bearer', 'expires_at' => $expires,
            'user' => $publicUser];
    }

    public function authenticate(string $token): AuthenticatedSession
    {
        return $this->tokens->findValid(hash('sha256', $token)) ?? throw new AuthProblem('UNAUTHENTICATED');
    }

    public function currentUser(AuthenticatedSession $session): array
    {
        return $this->users->find($session->userId) ?? throw new AuthProblem('UNAUTHENTICATED');
    }

    public function logout(AuthenticatedSession $session): void
    {
        if (!$this->tokens->revoke($session)) {
            throw new AuthProblem('UNAUTHENTICATED');
        }
    }
}
