<?php
declare(strict_types=1);

namespace Finanzas\Shared\Infrastructure;

use PDO;
use PDOException;

final class ConnectionFactory
{
    private ?PDO $connection = null;

    public function __construct(private readonly Environment $environment)
    {
    }

    public function get(): PDO
    {
        if ($this->connection !== null) {
            return $this->connection;
        }
        $db = $this->environment->database();
        $dsn = sprintf('pgsql:host=%s;port=%s;dbname=%s;sslmode=%s;connect_timeout=3',
            $db['host'], $db['port'], $db['name'], $db['sslmode']);
        try {
            $pdo = new PDO($dsn, $db['user'], $db['password'], [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES => false,
                PDO::ATTR_STRINGIFY_FETCHES => true,
                PDO::ATTR_PERSISTENT => false,
            ]);
        } catch (PDOException $error) {
            throw new DatabaseUnavailable('Database unavailable.', previous: $error);
        }
        $pdo->exec("SET TIME ZONE 'UTC'");
        $pdo->exec("SET DateStyle TO 'ISO, YMD'");
        $pdo->exec("SET statement_timeout = '5s'");
        $pdo->exec("SET lock_timeout = '3s'");
        $pdo->exec('SET search_path TO public');
        return $this->connection = $pdo;
    }
}
