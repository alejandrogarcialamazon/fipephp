<?php
declare(strict_types=1);

namespace Finanzas\Modules\Health\Application;

final readonly class CheckReadiness
{
    public function __construct(private ReadinessProbe $probe)
    {
    }

    public function check(): bool
    {
        return $this->probe->check();
    }
}
