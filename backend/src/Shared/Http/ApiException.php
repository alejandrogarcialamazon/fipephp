<?php
declare(strict_types=1);

namespace Finanzas\Shared\Http;

use RuntimeException;
use Throwable;

final class ApiException extends RuntimeException
{
    public function __construct(
        public readonly int $status,
        public readonly string $errorCode,
        string $publicMessage,
        public readonly array $fields = [],
        public readonly array $headers = [],
        ?Throwable $previous = null,
    ) {
        parent::__construct($publicMessage, 0, $previous);
    }

    public static function validation(array $fields): self
    {
        return new self(422, 'VALIDATION_ERROR', 'Revisá los campos indicados.', $fields);
    }
}
