<?php
declare(strict_types=1);

// Auxiliar CLI exclusivo de la suite sobre su base desechable. No es un endpoint.
require dirname(__DIR__) . '/bootstrap.php';
ini_set('display_errors', '1');

use Finanzas\Shared\Infrastructure\ConnectionFactory;
use Finanzas\Shared\Infrastructure\Environment;

if (PHP_SAPI !== 'cli' || getenv('AUTH_TEST_MODE') !== '1') {
    exit(2);
}
$input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
$pdo = (new ConnectionFactory(new Environment()))->get();
$output = [];
switch ($input['action']) {
    case 'inspect':
        $query = $pdo->prepare('SELECT id, password_hash FROM users WHERE email = :email');
        $query->execute(['email' => $input['email']]);
        $user = $query->fetch();
        $output = ['algorithm' => password_get_info($user['password_hash'])['algoName'],
            'options' => password_get_info($user['password_hash'])['options'],
            'password_matches' => password_verify($input['password'], $user['password_hash'])];
        $query = $pdo->prepare("SELECT octet_length(token_hash) AS bytes,
            EXTRACT(EPOCH FROM (expires_at-created_at))::text AS lifetime,
            (encode(token_hash, 'hex') = :expected)::int AS digest_matches
            FROM auth_tokens WHERE user_id = :user_id ORDER BY id DESC LIMIT 1");
        $query->execute(['expected' => hash('sha256', $input['token']), 'user_id' => $user['id']]);
        $output['token'] = $query->fetch();
        break;
    case 'expire':
        $query = $pdo->prepare("UPDATE auth_tokens SET created_at = CURRENT_TIMESTAMP - INTERVAL '25 hours',
            expires_at = CURRENT_TIMESTAMP - INTERVAL '1 hour' WHERE token_hash = decode(:digest, 'hex')");
        $query->execute(['digest' => hash('sha256', $input['token'])]);
        $output = ['changed' => $query->rowCount()];
        break;
    case 'weaken_hash':
        $query = $pdo->prepare('UPDATE users SET password_hash = :hash WHERE email = :email');
        $query->execute(['hash' => password_hash($input['password'], PASSWORD_ARGON2ID,
            ['memory_cost' => 8192, 'time_cost' => 1, 'threads' => 1]), 'email' => $input['email']]);
        break;
    case 'reset_limits':
        $pdo->exec('DELETE FROM auth_rate_limits');
        break;
    case 'expire_limits':
        $pdo->exec("UPDATE auth_rate_limits SET window_start = CURRENT_TIMESTAMP - INTERVAL '2 hours'");
        break;
    case 'tokens_count':
        $query = $pdo->prepare('SELECT count(*) FROM auth_tokens t JOIN users u ON u.id=t.user_id WHERE u.email=:email');
        $query->execute(['email' => $input['email']]);
        $output = ['count' => (int) $query->fetchColumn()];
        break;
    case 'seed_balance':
        $query = $pdo->prepare("INSERT INTO transactions(user_id, kind, account_id, category_id, currency, amount, occurred_on)
            SELECT id, 'income', :account_id, :category_id, :currency, CAST(:amount AS NUMERIC), CURRENT_DATE
            FROM users WHERE email=:email RETURNING id");
        $query->execute(['account_id' => $input['account_id'], 'category_id' => $input['category_id'],
            'currency' => $input['currency'], 'amount' => $input['amount'], 'email' => $input['email']]);
        $output = ['id' => $query->fetchColumn()];
        break;
    case 'transaction_counts':
        $query = $pdo->prepare('SELECT
            (SELECT count(*) FROM transactions WHERE user_id=u.id) AS movements,
            (SELECT count(*) FROM transaction_requests WHERE user_id=u.id) AS receipts
            FROM users u WHERE email=:email');
        $query->execute(['email' => $input['email']]);
        $output = $query->fetch();
        break;
    case 'summary_toggle':
        // Estados confirmados alternativos para verificar el snapshot del resumen.
        $query = $pdo->prepare('UPDATE transactions SET amount=CAST(:amount AS NUMERIC)
            WHERE user_id=(SELECT id FROM users WHERE email=:email) AND id=:id AND kind=:kind AND deleted_at IS NULL');
        for ($i = 0; $i < 100; ++$i) {
            $pdo->beginTransaction();
            $query->execute(['amount' => $i % 2 === 0 ? '200.20' : '100.10', 'email' => $input['email'],
                'id' => $input['income_id'], 'kind' => 'income']);
            $query->execute(['amount' => $i % 2 === 0 ? '80.10' : '40.05', 'email' => $input['email'],
                'id' => $input['expense_id'], 'kind' => 'expense']);
            $pdo->commit();
            usleep(5000);
        }
        $output = ['commits' => 100];
        break;
    case 'install_receipt_failure':
        $pdo->exec("CREATE FUNCTION auth_test_reject_receipt() RETURNS TRIGGER LANGUAGE plpgsql AS \$\$
            BEGIN
                IF NEW.request_key = '00000000-0000-4000-8000-000000000001'::uuid THEN
                    RAISE EXCEPTION 'synthetic receipt failure';
                END IF;
                RETURN NEW;
            END;
            \$\$");
        $pdo->exec('CREATE TRIGGER auth_test_receipt BEFORE INSERT ON transaction_requests
            FOR EACH ROW EXECUTE FUNCTION auth_test_reject_receipt()');
        break;
    case 'remove_receipt_failure':
        $pdo->exec('DROP TRIGGER IF EXISTS auth_test_receipt ON transaction_requests');
        $pdo->exec('DROP FUNCTION IF EXISTS auth_test_reject_receipt()');
        break;
    case 'cleanup':
        // Solo identidades artificiales del prefijo único generado por esta suite.
        if (!preg_match('/\Aauth_[a-f0-9]{32}_\z/', $input['prefix'])) {
            throw new RuntimeException('Prefijo de prueba inválido.');
        }
        $pdo->beginTransaction();
        foreach (['budgets', 'transactions', 'transaction_requests', 'accounts', 'categories'] as $table) {
            $query = $pdo->prepare('DELETE FROM ' . $table . " WHERE user_id IN
                (SELECT id FROM users WHERE starts_with(email, :prefix) AND email LIKE '%@example.invalid')");
            $query->execute(['prefix' => $input['prefix']]);
        }
        $query = $pdo->prepare("DELETE FROM auth_tokens WHERE user_id IN
            (SELECT id FROM users WHERE starts_with(email, :prefix) AND email LIKE '%@example.invalid')");
        $query->execute(['prefix' => $input['prefix']]);
        $query = $pdo->prepare("DELETE FROM users WHERE starts_with(email, :prefix) AND email LIKE '%@example.invalid'");
        $query->execute(['prefix' => $input['prefix']]);
        $pdo->exec('DELETE FROM auth_rate_limits');
        $pdo->commit();
        break;
    default:
        throw new RuntimeException('Acción de prueba desconocida.');
}
echo json_encode($output, JSON_THROW_ON_ERROR);
