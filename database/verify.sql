-- No persiste datos. Ejecutar después de 001_initial.sql con ON_ERROR_STOP.
BEGIN;
CREATE FUNCTION pg_temp.expect_error(statement TEXT, expected_state TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE actual_state TEXT;
BEGIN
    BEGIN
        EXECUTE statement;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS actual_state = RETURNED_SQLSTATE;
    END;
    IF actual_state IS DISTINCT FROM expected_state THEN
        RAISE EXCEPTION 'Esperado SQLSTATE %, obtenido %: %', expected_state, actual_state, statement;
    END IF;
END;
$$;

DO $$
DECLARE u BIGINT; other_u BIGINT; a BIGINT; b BIGINT; usd BIGINT; foreign_a BIGINT;
        inc BIGINT; exp BIGINT; t BIGINT; value NUMERIC;
BEGIN
    INSERT INTO users(email, password_hash, name) VALUES ('test@example.invalid', 'not-a-real-hash', 'Prueba') RETURNING id INTO u;
    INSERT INTO users(email, password_hash, name) VALUES ('other@example.invalid', 'not-a-real-hash', 'Otro') RETURNING id INTO other_u;
    INSERT INTO accounts(user_id,name,type,currency) VALUES (u,'Banco','bank','ARS') RETURNING id INTO a;
    INSERT INTO accounts(user_id,name,type,currency) VALUES (u,'Efectivo','cash','ARS') RETURNING id INTO b;
    INSERT INTO accounts(user_id,name,type,currency) VALUES (u,'Dólares','bank','USD') RETURNING id INTO usd;
    INSERT INTO accounts(user_id,name,type,currency) VALUES (other_u,'Ajena','bank','ARS') RETURNING id INTO foreign_a;
    INSERT INTO categories(user_id,name,kind) VALUES (u,'Sueldo','income') RETURNING id INTO inc;
    INSERT INTO categories(user_id,name,kind) VALUES (u,'Comida','expense') RETURNING id INTO exp;
    INSERT INTO transactions(user_id,kind,account_id,category_id,currency,amount,occurred_on)
        VALUES (u,'income',a,inc,'ARS',1000.10,'2026-12-01');
    INSERT INTO transactions(user_id,kind,account_id,category_id,currency,amount,occurred_on)
        VALUES (u,'expense',a,exp,'ARS',100.05,'2026-12-02');
    INSERT INTO transactions(user_id,kind,account_id,destination_account_id,currency,amount,occurred_on)
        VALUES (u,'transfer',a,b,'ARS',200.02,'2026-12-03') RETURNING id INTO t;
    SELECT balance INTO value FROM account_balances WHERE account_id = a;
    IF value <> 700.03 THEN RAISE EXCEPTION 'Saldo incorrecto: %', value; END IF;
    SELECT sum(balance) INTO value FROM account_balances WHERE user_id = u AND currency = 'ARS';
    IF value <> 900.05 THEN RAISE EXCEPTION 'Transferencia altera total: %', value; END IF;

    PERFORM pg_temp.expect_error('SELECT 0.001::money_amount', '23514');
    PERFORM pg_temp.expect_error('SELECT ''NaN''::NUMERIC::money_amount', '23514');
    PERFORM pg_temp.expect_error('SELECT ''Infinity''::NUMERIC::money_amount', '23514');
    PERFORM pg_temp.expect_error('SELECT 100000000000000000::money_amount', '23514');
    PERFORM pg_temp.expect_error(format('INSERT INTO transactions(user_id,kind,account_id,category_id,currency,amount,occurred_on) VALUES (%s,''expense'',%s,%s,''ARS'',1,''2026-12-01'')', u, foreign_a, exp), '23503');
    PERFORM pg_temp.expect_error(format('INSERT INTO transactions(user_id,kind,account_id,category_id,currency,amount,occurred_on) VALUES (%s,''expense'',%s,%s,''ARS'',1,''2026-12-01'')', u, a, inc), '23503');
    PERFORM pg_temp.expect_error(format('INSERT INTO transactions(user_id,kind,account_id,destination_account_id,currency,amount,occurred_on) VALUES (%s,''transfer'',%s,%s,''ARS'',1,''2026-12-01'')', u, a, usd), '23503');
    PERFORM pg_temp.expect_error(format('INSERT INTO transactions(user_id,kind,account_id,destination_account_id,currency,amount,occurred_on) VALUES (%s,''transfer'',%s,%s,''ARS'',1,''2026-12-01'')', u, a, a), '23514');
    PERFORM pg_temp.expect_error(format('INSERT INTO transactions(user_id,kind,account_id,category_id,currency,amount,occurred_on) VALUES (%s,''expense'',%s,%s,''ARS'',0,''2026-12-01'')', u, a, exp), '23514');
    INSERT INTO budgets(user_id,category_id,currency,month,amount) VALUES (u,exp,'ARS','2026-12-01',500);
    PERFORM pg_temp.expect_error(format('INSERT INTO budgets(user_id,category_id,currency,month,amount) VALUES (%s,%s,''ARS'',''2026-12-01'',500)', u, exp), '23505');
    PERFORM pg_temp.expect_error(format('INSERT INTO budgets(user_id,category_id,currency,month,amount) VALUES (%s,%s,''ARS'',''2026-11-02'',500)', u, exp), '23514');
    PERFORM pg_temp.expect_error(format('INSERT INTO budgets(user_id,category_id,currency,month,amount) VALUES (%s,%s,''ARS'',''2026-11-01'',500)', u, inc), '23503');

    UPDATE transactions SET deleted_at = CURRENT_TIMESTAMP WHERE id = t;
    SELECT balance INTO value FROM account_balances WHERE account_id = b;
    IF value <> 0 THEN RAISE EXCEPTION 'Baja no revirtió destino'; END IF;
    IF (SELECT version FROM transactions WHERE id = t) <> 2 THEN RAISE EXCEPTION 'Versión incorrecta'; END IF;
    RAISE NOTICE 'OK: precisión, saldos, transferencias, aislamiento referencial, presupuestos y baja lógica';
END;
$$;
ROLLBACK;
