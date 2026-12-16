-- Etapa 2.2. Ejecutar una sola vez después de 001_initial.sql.
BEGIN;
CREATE TABLE auth_rate_limits (
    scope VARCHAR(8) NOT NULL CHECK (scope IN ('login', 'register')),
    client_hash BYTEA NOT NULL CHECK (octet_length(client_hash) = 32),
    window_start TIMESTAMPTZ NOT NULL,
    attempts INTEGER NOT NULL CHECK (attempts > 0),
    PRIMARY KEY (scope, client_hash)
);
CREATE INDEX auth_rate_limits_window_idx ON auth_rate_limits(window_start);
COMMIT;
