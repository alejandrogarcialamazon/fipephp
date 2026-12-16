<?php
declare(strict_types=1);

namespace Finanzas\Modules\Summary\Application;

interface SummaryRepository
{
    /** Monedas y categorías desde un mismo snapshot, con importes como strings. */
    public function calculate(string $userId, string $from, string $to, ?string $currency): array;
}
