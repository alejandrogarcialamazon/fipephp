<?php
declare(strict_types=1);

namespace Finanzas\Modules\Health\Application;

interface ReadinessProbe
{
    public function check(): bool;
}
