<?php
declare(strict_types=1);

namespace Finanzas\Modules\Catalog\Http;

use DateTimeImmutable;
use DateTimeZone;
use Finanzas\Modules\Catalog\Domain\CatalogResource;
use Finanzas\Shared\Domain\Money;

final class CatalogPresenter
{
    public static function resource(array $row, CatalogResource $resource): array
    {
        $utc = new DateTimeZone('UTC');
        $data = ['id' => (string) $row['id'], 'name' => $row['name'], 'archived' => $row['archived_at'] !== null,
            'version' => (string) $row['version'],
            'created_at' => (new DateTimeImmutable($row['created_at']))->setTimezone($utc)->format('Y-m-d\TH:i:s.u\Z'),
            'updated_at' => (new DateTimeImmutable($row['updated_at']))->setTimezone($utc)->format('Y-m-d\TH:i:s.u\Z')];
        if ($resource === CatalogResource::Accounts) {
            return [...$data, 'type' => $row['type'], 'currency' => $row['currency'], 'balance' => Money::formatDatabase($row['balance'])];
        }
        return [...$data, 'kind' => $row['kind']];
    }
}
