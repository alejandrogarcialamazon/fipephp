<?php
declare(strict_types=1);

// SOLO servidor de pruebas. Nunca incluido desde public/index.php.
require dirname(__DIR__) . '/bootstrap.php';

use Finanzas\Shared\Http\JsonResponse;
use Finanzas\Shared\Http\Request;
use Finanzas\Shared\Http\Router;

$router = new Router();
$router->add('POST', '/_test/echo', static function (Request $request, string $id): JsonResponse {
    return JsonResponse::success($request->jsonObject(), $id);
});
$router->add('GET', '/_test/error', static function (Request $request, string $id): JsonResponse {
    throw new RuntimeException('sentinel-private-password-do-not-expose');
});
createApplication($router)->run();
