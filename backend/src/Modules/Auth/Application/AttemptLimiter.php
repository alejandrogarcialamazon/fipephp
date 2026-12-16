<?php
declare(strict_types=1);

namespace Finanzas\Modules\Auth\Application;

interface AttemptLimiter
{
    public function consume(string $scope, string $clientAddress): void;
}
