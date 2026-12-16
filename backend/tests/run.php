<?php
declare(strict_types=1);

require dirname(__DIR__) . '/bootstrap.php';
ini_set('display_errors', '1');

use Finanzas\Shared\Domain\Money;
use Finanzas\Shared\Http\ApiException;
use Finanzas\Shared\Http\JsonObjectDecoder;
use Finanzas\Shared\Http\JsonResponse;
use Finanzas\Shared\Http\Request;
use Finanzas\Shared\Http\Router;
use Finanzas\Shared\Infrastructure\ConnectionFactory;
use Finanzas\Shared\Infrastructure\Environment;
use Finanzas\Modules\Auth\Http\AuthInput;
use Finanzas\Modules\Auth\Http\UserPresenter;
use Finanzas\Modules\Auth\Infrastructure\Argon2PasswordHasher;
use Finanzas\Shared\Domain\BusinessDate;
use Finanzas\Modules\Transactions\Domain\MovementRules;
use Finanzas\Modules\Transactions\Domain\MovementProblem;

$assertions = 0;
function check(bool $condition, string $message): void
{
    global $assertions;
    ++$assertions;
    if (!$condition) {
        throw new RuntimeException($message);
    }
}
function rejects(callable $operation, string $exception, ?int $status = null): void
{
    try {
        $operation();
    } catch (Throwable $error) {
        check($error instanceof $exception, 'Tipo de excepción incorrecto.');
        if ($status !== null) {
            check($error instanceof ApiException && $error->status === $status, 'HTTP incorrecto.');
        }
        return;
    }
    throw new RuntimeException('Se aceptó una entrada inválida.');
}

check(Money::positiveInput('99999999999999999.99') === '99999999999999999.99', 'Pérdida de precisión.');
foreach ([0.10, 1, null, [], '0.00', '-1.00', '0.001', '1e2', '01.00', "1.00\n", '100000000000000000.00'] as $value) {
    rejects(fn() => Money::positiveInput($value), InvalidArgumentException::class);
}
check(Money::formatDatabase('9007199254740993.01') === '9007199254740993.01', 'Importe superior a JS safe integer.');
check(Money::formatDatabase('-0.00') === '0.00', 'Normalización de cero.');
check(Money::formatDatabase('100000000000000000') === '100000000000000000.00', 'Agregado grande.');
rejects(fn() => Money::formatDatabase('1.001'), InvalidArgumentException::class);

$decoder = new JsonObjectDecoder();
check($decoder->decode('{"amount":"1.00","name":"a\"b","items":[{"x":1},{"x":2}]}')->amount === '1.00', 'JSON válido rechazado.');
foreach (['{"x":1,"x":2}', '{"x":1,"\\u0078":2}', '{"items":[{"x":1,"x":2}]}', '{', '{"x":NaN}', 'null garbage'] as $json) {
    rejects(fn() => $decoder->decode($json), ApiException::class, 400);
}
foreach (['', ' ', '{}', '[]', 'null', 'true', '1', '"texto"'] as $json) {
    rejects(fn() => $decoder->decode($json), ApiException::class, 422);
}
check($decoder->decode('{"first":{"x":1},"second":{"x":2}}')->second->x === 2, 'Confundió claves de objetos distintos.');
rejects(fn() => new Request('POST', '/', body: str_repeat('x', 65537)), ApiException::class, 413);
rejects(fn() => (new Request('POST', '/', ['content-type' => 'text/plain'], '{"x":1}'))->jsonObject(), ApiException::class, 415);
check((new Request('POST', '/', ['content-type' => 'application/json; charset=utf-8'], '{"x":1}'))->jsonObject()->x === 1, 'Content type con charset.');

$response = JsonResponse::success(['id' => '9223372036854775807', 'amount' => '1.00'], 'test-id');
$decoded = json_decode($response->json(), true, flags: JSON_THROW_ON_ERROR);
check(is_string($decoded['data']['id']) && is_string($decoded['data']['amount']), 'Conversión JSON numérica no permitida.');
$error = JsonResponse::error(new ApiException(404, 'NOT_FOUND', 'No encontrado.'), 'test-id');
check(str_contains($error->json(), '"fields":{}'), 'fields debe ser un objeto vacío.');
$router = new Router();
$router->add('GET', '/ok', fn(Request $r, string $id) => JsonResponse::success(['ok' => true], $id));
check($router->dispatch(new Request('HEAD', '/ok'), 't')->status === 200, 'HEAD sobre GET.');
rejects(fn() => $router->dispatch(new Request('POST', '/ok'), 't'), ApiException::class, 405);
rejects(fn() => $router->dispatch(new Request('GET', '/missing'), 't'), ApiException::class, 404);

$registration = AuthInput::parse((object) ['name' => "\u{00A0}Alejandro\u{00A0}",
    'email' => ' USER@EXAMPLE.INVALID ', 'password' => '  contraseña-123  '], true);
check($registration['name'] === 'Alejandro' && $registration['email'] === 'user@example.invalid', 'Normalización de identidad.');
check($registration['password'] === '  contraseña-123  ', 'Se alteró la contraseña.');
rejects(fn() => AuthInput::parse((object) ['name' => 'Nombre', 'email' => 'user@example.invalid', 'password' => 'corta'], true), ApiException::class, 422);
rejects(fn() => AuthInput::parse((object) ['email' => 'user@example.invalid', 'password' => 'válida', 'user_id' => '2'], false), ApiException::class, 422);
rejects(fn() => (new Request('GET', '/api/v1/me', queryString: 'user_id=2'))->assertNoQuery(), ApiException::class, 422);
$hasher = new Argon2PasswordHasher();
$hash = $hasher->hash('frase-de-prueba-123');
check(password_get_info($hash)['algoName'] === 'argon2id', 'Algoritmo de contraseña.');
check($hasher->verify('frase-de-prueba-123', $hash) && !$hasher->verify('otra-frase', $hash), 'Verificación Argon2id.');
check(!$hasher->needsRehash($hash), 'Hash nuevo requiere rehash.');
check(!$hasher->verify('contraseña-sin-cuenta', null), 'Dummy hash autentica una contraseña desconocida.');
$public = UserPresenter::user(['id' => '1', 'name' => 'Nombre', 'email' => 'user@example.invalid',
    'timezone' => 'America/Argentina/Buenos_Aires', 'created_at' => '2026-12-11 12:00:00-03',
    'updated_at' => '2026-12-11 12:00:00-03', 'password_hash' => $hash]);
check(!isset($public['password_hash']) && $public['created_at'] === '2026-12-11T15:00:00.000000Z', 'Presenter filtra hash y convierte UTC.');

check(BusinessDate::valid('1900-01-01') && BusinessDate::valid('2024-02-29'), 'Fechas válidas rechazadas.');
check(!BusinessDate::valid('2026-02-30') && !BusinessDate::valid('2025-02-29') && !BusinessDate::valid('1899-12-31'), 'Fecha inválida aceptada.');
$midnight = new DateTimeImmutable('2026-12-15T01:00:00Z');
check(BusinessDate::notFuture('2026-12-15', 'UTC', $midnight), 'Fecha UTC incorrecta.');
check(!BusinessDate::notFuture('2026-12-15', 'America/Argentina/Buenos_Aires', $midnight), 'Ignoró cambio de día por zona horaria.');
check(BusinessDate::notFuture('2026-12-14', 'America/Argentina/Buenos_Aires', $midnight), 'Hoy local rechazado.');
$movement = ['kind' => 'income', 'account_id' => '1', 'category_id' => '2', 'currency' => 'ARS', 'amount' => '0.10', 'occurred_on' => '2026-12-14'];
$normalized = MovementRules::complete($movement);
check($normalized['destination_account_id'] === null && $normalized['description'] === '', 'Defaults de movimiento incorrectos.');
check(MovementRules::complete(array_reverse($movement, true)) === $normalized, 'Orden de claves alteró el cuerpo canónico.');
rejects(fn() => MovementRules::complete([...$movement, 'amount' => 0.10]), MovementProblem::class);
rejects(fn() => MovementRules::complete([...$movement, 'category_id' => null]), MovementProblem::class);
rejects(fn() => MovementRules::normalize(['currency' => 'USD'], true), MovementProblem::class);

if (getenv('RUN_DATABASE_CHECKS') === '1') {
    $pdo = (new ConnectionFactory(new Environment()))->get();
    check($pdo->getAttribute(PDO::ATTR_EMULATE_PREPARES) === false, 'Se requieren prepares nativos.');
    $query = $pdo->prepare('SELECT CAST(:amount AS NUMERIC) + 0.01 AS amount, CAST(:id AS BIGINT) AS id, CAST(:payload AS TEXT) AS payload');
    $payload = "'; DROP TABLE users; --";
    $query->execute(['amount' => '9007199254740993.01', 'id' => '9223372036854775807', 'payload' => $payload]);
    $row = $query->fetch();
    check($row['amount'] === '9007199254740993.02', 'PDO alteró decimal exacto.');
    check($row['id'] === '9223372036854775807', 'PDO alteró BIGINT.');
    check($row['payload'] === $payload, 'La consulta no trató el parámetro como dato.');
    check($pdo->query("SELECT to_regclass('public.users')::text")->fetchColumn() === 'users', 'La tabla users no existe.');
    check($pdo->query('SHOW TIMEZONE')->fetchColumn() === 'UTC', 'Sesión DB sin UTC.');
}
echo "OK PHP: {$assertions} aserciones.\n";
