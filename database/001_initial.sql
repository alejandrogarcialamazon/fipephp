-- PostgreSQL 18. Ejecutar una sola vez en una base vacía con ON_ERROR_STOP.
BEGIN;

-- NUMERIC sin coerción de escala: rechaza fracciones adicionales, no redondea.
CREATE DOMAIN money_amount AS NUMERIC
CHECK (VALUE > -100000000000000000 AND VALUE < 100000000000000000
       AND scale(VALUE) <= 2);

CREATE TABLE currencies (
    code VARCHAR(3) PRIMARY KEY CHECK (code ~ '^[A-Z]{3}$'),
    minor_units SMALLINT NOT NULL CHECK (minor_units = 2)
);
INSERT INTO currencies VALUES ('ARS', 2), ('USD', 2);

CREATE TABLE users (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email VARCHAR(254) NOT NULL CHECK (email = lower(btrim(email))),
    password_hash TEXT NOT NULL,
    name VARCHAR(100) NOT NULL CHECK (length(btrim(name)) > 0),
    timezone VARCHAR(64) NOT NULL DEFAULT 'America/Argentina/Buenos_Aires',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (email)
);

CREATE TABLE auth_tokens (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id),
    token_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    CHECK (expires_at > created_at)
);
CREATE INDEX auth_tokens_user_idx ON auth_tokens(user_id);

CREATE TABLE accounts (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id),
    name VARCHAR(100) NOT NULL CHECK (length(btrim(name)) > 0),
    type VARCHAR(16) NOT NULL CHECK (type IN ('cash', 'bank', 'wallet')),
    currency VARCHAR(3) NOT NULL REFERENCES currencies(code),
    archived_at TIMESTAMPTZ,
    version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, id, currency)
);
CREATE INDEX accounts_user_idx ON accounts(user_id, id);

CREATE TABLE categories (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id),
    name VARCHAR(100) NOT NULL CHECK (length(btrim(name)) > 0),
    kind VARCHAR(7) NOT NULL CHECK (kind IN ('income', 'expense')),
    archived_at TIMESTAMPTZ,
    version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, id, kind)
);
CREATE UNIQUE INDEX categories_active_name_idx
    ON categories(user_id, kind, lower(btrim(name))) WHERE archived_at IS NULL;

CREATE TABLE transactions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id),
    kind VARCHAR(8) NOT NULL CHECK (kind IN ('income', 'expense', 'transfer')),
    account_id BIGINT NOT NULL,
    destination_account_id BIGINT,
    category_id BIGINT,
    currency VARCHAR(3) NOT NULL REFERENCES currencies(code),
    amount money_amount NOT NULL CHECK (amount > 0),
    occurred_on DATE NOT NULL CHECK (occurred_on BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
    description VARCHAR(500) NOT NULL DEFAULT '',
    deleted_at TIMESTAMPTZ,
    version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id, account_id, currency) REFERENCES accounts(user_id, id, currency),
    FOREIGN KEY (user_id, destination_account_id, currency) REFERENCES accounts(user_id, id, currency),
    FOREIGN KEY (user_id, category_id, kind) REFERENCES categories(user_id, id, kind),
    CHECK (
        (kind IN ('income', 'expense') AND category_id IS NOT NULL AND destination_account_id IS NULL)
        OR
        (kind = 'transfer' AND category_id IS NULL AND destination_account_id IS NOT NULL
         AND account_id <> destination_account_id)
    )
);
CREATE INDEX transactions_user_date_idx ON transactions(user_id, occurred_on DESC, id DESC)
    WHERE deleted_at IS NULL;
CREATE INDEX transactions_account_idx ON transactions(user_id, account_id, currency);
CREATE INDEX transactions_destination_idx ON transactions(user_id, destination_account_id, currency)
    WHERE destination_account_id IS NOT NULL;
CREATE INDEX transactions_category_idx ON transactions(user_id, category_id, kind);

CREATE TABLE budgets (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id),
    category_id BIGINT NOT NULL,
    category_kind VARCHAR(7) NOT NULL DEFAULT 'expense' CHECK (category_kind = 'expense'),
    currency VARCHAR(3) NOT NULL REFERENCES currencies(code),
    month DATE NOT NULL CHECK (extract(day FROM month) = 1 AND month BETWEEN DATE '1900-01-01' AND DATE '9999-12-01'),
    amount money_amount NOT NULL CHECK (amount > 0),
    version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id, category_id, category_kind) REFERENCES categories(user_id, id, kind),
    UNIQUE (user_id, category_id, currency, month)
);

-- Recibo de creación de movimiento: escritura atómica junto con el movimiento.
-- La aplicación conserva recibos; sin caducidad en v1 para evitar duplicados tardíos.
CREATE TABLE transaction_requests (
    user_id BIGINT NOT NULL REFERENCES users(id),
    request_key UUID NOT NULL,
    request_hash BYTEA NOT NULL CHECK (octet_length(request_hash) = 32),
    response_body JSONB NOT NULL CHECK (jsonb_typeof(response_body) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, request_key)
);

CREATE FUNCTION touch_version() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at := clock_timestamp();
    NEW.version := OLD.version + 1;
    RETURN NEW;
END;
$$;
CREATE TRIGGER accounts_touch BEFORE UPDATE ON accounts FOR EACH ROW EXECUTE FUNCTION touch_version();
CREATE TRIGGER categories_touch BEFORE UPDATE ON categories FOR EACH ROW EXECUTE FUNCTION touch_version();
CREATE TRIGGER transactions_touch BEFORE UPDATE ON transactions FOR EACH ROW EXECUTE FUNCTION touch_version();
CREATE TRIGGER budgets_touch BEFORE UPDATE ON budgets FOR EACH ROW EXECUTE FUNCTION touch_version();

-- Una transferencia produce dos efectos desde una sola fila persistida.
CREATE VIEW account_entries AS
SELECT user_id, account_id, currency, occurred_on, id AS transaction_id,
       CASE WHEN kind = 'income' THEN amount ELSE -amount END AS signed_amount
FROM transactions WHERE deleted_at IS NULL
UNION ALL
SELECT user_id, destination_account_id, currency, occurred_on, id, amount
FROM transactions WHERE deleted_at IS NULL AND kind = 'transfer';

CREATE VIEW account_balances AS
SELECT a.user_id, a.id AS account_id, a.currency,
       COALESCE(sum(e.signed_amount), 0::NUMERIC) AS balance
FROM accounts a LEFT JOIN account_entries e
    ON e.user_id = a.user_id AND e.account_id = a.id AND e.currency = a.currency
GROUP BY a.user_id, a.id, a.currency;

COMMIT;
