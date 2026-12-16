<?php
declare(strict_types=1);

require_once __DIR__ . '/autoload.php';

use Finanzas\Modules\Health\Application\CheckReadiness;
use Finanzas\Modules\Health\Http\HealthController;
use Finanzas\Modules\Health\Infrastructure\PdoReadinessProbe;
use Finanzas\Shared\Http\Kernel;
use Finanzas\Shared\Http\Router;
use Finanzas\Shared\Infrastructure\ConnectionFactory;
use Finanzas\Shared\Infrastructure\Environment;
use Finanzas\Shared\Infrastructure\Logger;
use Finanzas\Modules\Auth\Application\AuthService;
use Finanzas\Modules\Auth\Http\AuthController;
use Finanzas\Modules\Auth\Http\RequireAuthentication;
use Finanzas\Modules\Auth\Infrastructure\Argon2PasswordHasher;
use Finanzas\Modules\Auth\Infrastructure\PdoAttemptLimiter;
use Finanzas\Modules\Auth\Infrastructure\PdoTokenRepository;
use Finanzas\Modules\Auth\Infrastructure\PdoUserRepository;
use Finanzas\Modules\Catalog\Application\CatalogService;
use Finanzas\Modules\Catalog\Domain\CatalogResource;
use Finanzas\Modules\Catalog\Http\CatalogController;
use Finanzas\Modules\Catalog\Infrastructure\PdoCatalogRepository;
use Finanzas\Modules\Transactions\Application\TransactionService;
use Finanzas\Modules\Transactions\Http\TransactionController;
use Finanzas\Modules\Transactions\Infrastructure\PdoTransactionRepository;
use Finanzas\Modules\Summary\Application\SummaryService;
use Finanzas\Modules\Summary\Http\SummaryController;
use Finanzas\Modules\Summary\Infrastructure\PdoSummaryRepository;
use Finanzas\Modules\Budgets\Application\BudgetService;
use Finanzas\Modules\Budgets\Http\BudgetController;
use Finanzas\Modules\Budgets\Infrastructure\PdoBudgetRepository;

date_default_timezone_set('UTC');
ini_set('display_errors', '0');
ini_set('zend.exception_ignore_args', '1');
error_reporting(E_ALL);
set_error_handler(static function (int $severity, string $message, string $file, int $line): bool {
    if (!(error_reporting() & $severity)) {
        return false;
    }
    throw new ErrorException($message, 0, $severity, $file, $line);
});

function createApplication(?Router $router = null): Kernel
{
    $router ??= new Router();
    $connections = new ConnectionFactory(new Environment());
    $controller = new HealthController(new CheckReadiness(new PdoReadinessProbe($connections)));
    $router->add('GET', '/api/v1/health/live', $controller->live(...));
    $router->add('GET', '/api/v1/health/ready', $controller->ready(...));
    $auth = new AuthService(new PdoUserRepository($connections), new PdoTokenRepository($connections),
        new Argon2PasswordHasher(), new PdoAttemptLimiter($connections));
    $authController = new AuthController($auth);
    $authenticated = new RequireAuthentication($auth);
    $router->add('POST', '/api/v1/auth/register', $authController->register(...));
    $router->add('POST', '/api/v1/auth/login', $authController->login(...));
    $router->add('POST', '/api/v1/auth/logout', $authenticated->wrap($authController->logout(...)));
    $router->add('GET', '/api/v1/me', $authenticated->wrap($authController->me(...)));
    $catalog = new PdoCatalogRepository($connections);
    foreach ([CatalogResource::Accounts, CatalogResource::Categories] as $resource) {
        $catalogController = new CatalogController(new CatalogService($catalog, $resource), $resource);
        $collection = '/api/v1/' . $resource->value;
        $router->add('GET', $collection, $authenticated->wrap($catalogController->list(...)));
        $router->add('POST', $collection, $authenticated->wrap($catalogController->create(...)));
        $router->add('GET', $collection . '/{id}', $authenticated->wrap($catalogController->get(...)));
        $router->add('PATCH', $collection . '/{id}', $authenticated->wrap($catalogController->update(...)));
        $router->add('DELETE', $collection . '/{id}', $authenticated->wrap($catalogController->delete(...)));
    }
    $currencies = new CatalogController(new CatalogService($catalog, CatalogResource::Accounts), CatalogResource::Accounts);
    $router->add('GET', '/api/v1/currencies', $authenticated->wrap($currencies->currencies(...)));
    $movements = new TransactionController(new TransactionService(new PdoTransactionRepository($connections)));
    $router->add('GET', '/api/v1/transactions', $authenticated->wrap($movements->list(...)));
    $router->add('POST', '/api/v1/transactions', $authenticated->wrap($movements->create(...)));
    $router->add('GET', '/api/v1/transactions/{id}', $authenticated->wrap($movements->get(...)));
    $router->add('PATCH', '/api/v1/transactions/{id}', $authenticated->wrap($movements->update(...)));
    $router->add('DELETE', '/api/v1/transactions/{id}', $authenticated->wrap($movements->delete(...)));
    $summary = new SummaryController(new SummaryService(new PdoSummaryRepository($connections)));
    $router->add('GET', '/api/v1/summary', $authenticated->wrap($summary->get(...)));
    $budgets = new BudgetController(new BudgetService(new PdoBudgetRepository($connections)));
    $router->add('GET', '/api/v1/budgets', $authenticated->wrap($budgets->list(...)));
    $router->add('POST', '/api/v1/budgets', $authenticated->wrap($budgets->create(...)));
    $router->add('GET', '/api/v1/budgets/{id}', $authenticated->wrap($budgets->get(...)));
    $router->add('PATCH', '/api/v1/budgets/{id}', $authenticated->wrap($budgets->update(...)));
    $router->add('DELETE', '/api/v1/budgets/{id}', $authenticated->wrap($budgets->delete(...)));
    return new Kernel($router, new Logger());
}
