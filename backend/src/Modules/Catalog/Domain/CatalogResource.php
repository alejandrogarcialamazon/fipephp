<?php
declare(strict_types=1);

namespace Finanzas\Modules\Catalog\Domain;

enum CatalogResource: string
{
    case Accounts = 'accounts';
    case Categories = 'categories';
}
