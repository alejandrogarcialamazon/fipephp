<?php
declare(strict_types=1);

require dirname(__DIR__) . '/bootstrap.php';

if (Finanzas\Modules\Web\Http\WebPage::serve()) {
    return;
}

createApplication()->run();
