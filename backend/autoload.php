<?php
declare(strict_types=1);

// Carga PSR-4 del namespace propio; sin dependencias de Composer en esta etapa.
spl_autoload_register(static function (string $class): void {
    $prefix = 'Finanzas\\';
    if (!str_starts_with($class, $prefix)) {
        return;
    }
    $file = __DIR__ . '/src/' . str_replace('\\', '/', substr($class, strlen($prefix))) . '.php';
    if (is_file($file)) {
        require $file;
    }
});
