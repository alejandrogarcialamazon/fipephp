<?php
declare(strict_types=1);

namespace Finanzas\Modules\Auth\Http;

use Finanzas\Shared\Http\ApiException;
use stdClass;

final class AuthInput
{
    public static function parse(stdClass $body, bool $registration): array
    {
        $input = get_object_vars($body);
        $allowed = $registration ? ['name', 'email', 'password'] : ['email', 'password'];
        $errors = [];
        foreach (array_diff(array_keys($input), $allowed) as $field) {
            $errors[$field][] = 'Campo no permitido.';
        }
        foreach ($allowed as $field) {
            if (!isset($input[$field]) || !is_string($input[$field])) {
                $errors[$field][] = 'Se requiere una cadena de texto.';
            }
        }
        if (isset($input['email']) && is_string($input['email'])) {
            $input['email'] = strtolower(trim($input['email']));
            if (strlen($input['email']) > 254 || !filter_var($input['email'], FILTER_VALIDATE_EMAIL)
                || preg_match('/[^\x21-\x7E]/', $input['email'])) {
                $errors['email'][] = 'Ingresá un email ASCII válido de hasta 254 caracteres.';
            }
        }
        if (isset($input['password']) && is_string($input['password'])) {
            $length = mb_strlen($input['password'], 'UTF-8');
            $minimum = $registration ? 12 : 1;
            if ($length < $minimum || $length > 128 || str_contains($input['password'], "\0")) {
                $errors['password'][] = "La contraseña debe tener entre {$minimum} y 128 caracteres, sin NUL.";
            }
        }
        if ($registration && isset($input['name']) && is_string($input['name'])) {
            $input['name'] = preg_replace('/\A[\p{Z}\s]+|[\p{Z}\s]+\z/u', '', $input['name']);
            if (mb_strlen($input['name'], 'UTF-8') < 1 || mb_strlen($input['name'], 'UTF-8') > 100
                || preg_match('/[\x00-\x1F\x7F]/', $input['name'])) {
                $errors['name'][] = 'El nombre debe tener entre 1 y 100 caracteres, sin controles ASCII.';
            }
        }
        if ($errors !== []) {
            throw ApiException::validation($errors);
        }
        return $input;
    }
}
