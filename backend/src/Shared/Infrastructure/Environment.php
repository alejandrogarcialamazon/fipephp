<?php
declare(strict_types=1);

namespace Finanzas\Shared\Infrastructure;

use RuntimeException;

final class Environment
{
    public function text(string $key, ?string $default = null): string
    {
        $value = getenv($key);
        if ($value === false || $value === '') {
            return $default ?? throw new RuntimeException('Configuración requerida: ' . $key);
        }
        return $value;
    }

    public function database(): array
    {
        $host = $this->text('DB_HOST', 'db');
        $name = $this->text('DB_NAME');
        $user = $this->text('DB_USER');
        $port = $this->text('DB_PORT', '5432');
        $ssl = $this->text('DB_SSLMODE', 'prefer');
        // Impedir que una variable inserte opciones adicionales en el DSN.
        if (!preg_match('/\A(?:[A-Za-z0-9_.:-]+|\/[A-Za-z0-9_\/.-]+)\z/', $host)
            || !preg_match('/\A[A-Za-z_][A-Za-z0-9_]{0,62}\z/', $name)
            || !preg_match('/\A[A-Za-z_][A-Za-z0-9_]{0,62}\z/', $user)
            || !preg_match('/\A[1-9][0-9]{0,4}\z/', $port) || (int) $port > 65535
            || !in_array($ssl, ['disable', 'prefer', 'require', 'verify-ca', 'verify-full'], true)) {
            throw new RuntimeException('Configuración de base inválida.');
        }
        return ['host' => $host, 'name' => $name, 'user' => $user, 'port' => $port,
            'password' => $this->text('DB_PASSWORD'), 'sslmode' => $ssl];
    }
}
