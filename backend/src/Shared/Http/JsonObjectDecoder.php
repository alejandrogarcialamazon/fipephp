<?php
declare(strict_types=1);

namespace Finanzas\Shared\Http;

use JsonException;
use stdClass;

final class JsonObjectDecoder
{
    private int $offset = 0;

    public function decode(string $raw): stdClass
    {
        if (trim($raw) === '') {
            throw ApiException::validation(['body' => ['Se requiere un objeto JSON no vacío.']]);
        }
        try {
            $value = json_decode($raw, false, 64, JSON_THROW_ON_ERROR);
        } catch (JsonException) {
            throw new ApiException(400, 'BAD_JSON', 'El cuerpo no es un JSON válido.');
        }
        // json_decode valida la gramática. El recorrido adicional detecta claves
        // repetidas, también escapadas y en objetos anidados, que PHP sobrescribiría.
        $this->offset = 0;
        $this->scanValue($raw);
        if (!$value instanceof stdClass || get_object_vars($value) === []) {
            throw ApiException::validation(['body' => ['Se requiere un objeto JSON no vacío.']]);
        }
        return $value;
    }

    private function whitespace(string $raw): void
    {
        while (isset($raw[$this->offset]) && str_contains(" \t\r\n", $raw[$this->offset])) {
            ++$this->offset;
        }
    }

    private function scanString(string $raw): string
    {
        $start = $this->offset++;
        while ($raw[$this->offset] !== '"') {
            if ($raw[$this->offset] === '\\') {
                ++$this->offset;
            }
            ++$this->offset;
        }
        ++$this->offset;
        return json_decode(substr($raw, $start, $this->offset - $start), false, 64, JSON_THROW_ON_ERROR);
    }

    private function scanValue(string $raw): void
    {
        $this->whitespace($raw);
        $char = $raw[$this->offset];
        if ($char === '"') {
            $this->scanString($raw);
            return;
        }
        if ($char === '{' || $char === '[') {
            $object = $char === '{';
            $end = $object ? '}' : ']';
            $seen = [];
            ++$this->offset;
            $this->whitespace($raw);
            if ($raw[$this->offset] === $end) {
                ++$this->offset;
                return;
            }
            while (true) {
                if ($object) {
                    $this->whitespace($raw);
                    $key = 'key:' . $this->scanString($raw);
                    if (isset($seen[$key])) {
                        throw new ApiException(400, 'BAD_JSON', 'El JSON contiene claves repetidas.');
                    }
                    $seen[$key] = true;
                    $this->whitespace($raw);
                    ++$this->offset; // ':'; ya validado por json_decode.
                }
                $this->scanValue($raw);
                $this->whitespace($raw);
                if ($raw[$this->offset++] === $end) {
                    return;
                }
            }
        }
        while (isset($raw[$this->offset]) && !str_contains(",]} \t\r\n", $raw[$this->offset])) {
            ++$this->offset;
        }
    }
}
