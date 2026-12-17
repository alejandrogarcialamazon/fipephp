<?php
declare(strict_types=1);

namespace Finanzas\Modules\Web\Http;

use Finanzas\Shared\Http\ApiException;
use Finanzas\Shared\Http\JsonResponse;

/** La misma entrada funciona con Apache y con el router de php -S. */
final class WebPage
{
    public static function serve(): bool
    {
        $path = explode('?', $_SERVER['REQUEST_URI'] ?? '/', 2)[0];
        $assets = [
            '/app/assets/app.js' => 'text/javascript; charset=utf-8',
            '/app/assets/api.js' => 'text/javascript; charset=utf-8',
            '/app/assets/session.js' => 'text/javascript; charset=utf-8',
            '/app/assets/dashboard.js' => 'text/javascript; charset=utf-8',
            '/app/assets/catalog.js' => 'text/javascript; charset=utf-8',
            '/app/assets/movements.js' => 'text/javascript; charset=utf-8',
            '/app/assets/dates.js' => 'text/javascript; charset=utf-8',
            '/app/assets/money.js' => 'text/javascript; charset=utf-8',
            '/app/assets/styles.css' => 'text/css; charset=utf-8',
            '/app/assets/favicon.svg' => 'image/svg+xml',
            '/app/assets/chevron.svg' => 'image/svg+xml',
        ];
        if (!in_array($path, ['/', '/app', '/app/', '/app/index.php'], true) && !isset($assets[$path])) {
            return false;
        }
        $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
        if (!in_array($method, ['GET', 'HEAD'], true)) {
            JsonResponse::error(new ApiException(405, 'METHOD_NOT_ALLOWED', 'Método no permitido.', [],
                ['Allow' => 'GET, HEAD']), bin2hex(random_bytes(16)))->emit();
            return true;
        }
        header('Cache-Control: no-store');
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: no-referrer');
        if ($path === '/' || $path === '/app') {
            header('Location: /app/', true, 302);
            return true;
        }
        $backend = dirname(__DIR__, 4);
        if (isset($assets[$path])) {
            // Lista cerrada: nunca resolver rutas de archivos enviadas por el cliente.
            header('Content-Type: ' . $assets[$path]);
            $file = $backend . '/public' . $path;
        } else {
            header('Content-Type: text/html; charset=utf-8');
            header("Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'");
            header('X-Frame-Options: DENY');
            $file = $backend . '/resources/web/app.html';
        }
        if ($method !== 'HEAD') {
            readfile($file);
        }
        return true;
    }
}
