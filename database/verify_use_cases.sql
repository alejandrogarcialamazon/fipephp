-- Etapa 1.2: escenarios financieros. Cada aserción falla con ON_ERROR_STOP.
BEGIN;
CREATE FUNCTION pg_temp.assert_money(label TEXT, actual NUMERIC, expected NUMERIC)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF actual IS DISTINCT FROM expected THEN
        RAISE EXCEPTION '%: esperado %, obtenido %', label, expected, actual;
    END IF;
END;
$$;

DO $$
DECLARE u BIGINT; a BIGINT; b BIGINT; usd BIGINT; inc BIGINT; exp BIGINT;
        expense_id BIGINT; transfer_id BIGINT; budget_id BIGINT; changed INTEGER;
        opening NUMERIC; income NUMERIC; expense NUMERIC; closing NUMERIC;
BEGIN
    INSERT INTO users(email,password_hash,name) VALUES ('cases@example.invalid','not-a-real-hash','Casos') RETURNING id INTO u;
    INSERT INTO accounts(user_id,name,type,currency) VALUES (u,'Banco','bank','ARS') RETURNING id INTO a;
    INSERT INTO accounts(user_id,name,type,currency) VALUES (u,'Efectivo','cash','ARS') RETURNING id INTO b;
    INSERT INTO accounts(user_id,name,type,currency) VALUES (u,'Dólares','wallet','USD') RETURNING id INTO usd;
    INSERT INTO categories(user_id,name,kind) VALUES (u,'Ingresos','income') RETURNING id INTO inc;
    INSERT INTO categories(user_id,name,kind) VALUES (u,'Comida','expense') RETURNING id INTO exp;

    INSERT INTO transactions(user_id,kind,account_id,category_id,currency,amount,occurred_on)
    VALUES (u,'income',a,inc,'ARS',5000.10,'2026-11-30'),
           (u,'income',a,inc,'ARS',1000.20,'2026-12-01'),
           (u,'income',usd,inc,'USD',75.50,'2026-12-02');
    INSERT INTO transactions(user_id,kind,account_id,category_id,currency,amount,occurred_on)
    VALUES (u,'expense',a,exp,'ARS',120.05,'2026-12-31') RETURNING id INTO expense_id;
    INSERT INTO transactions(user_id,kind,account_id,destination_account_id,currency,amount,occurred_on)
    VALUES (u,'transfer',a,b,'ARS',400.03,'2026-12-10') RETURNING id INTO transfer_id;
    INSERT INTO budgets(user_id,category_id,currency,month,amount)
    VALUES (u,exp,'ARS','2026-12-01',100) RETURNING id INTO budget_id;

    PERFORM pg_temp.assert_money('Banco después de transferencia', (SELECT balance FROM account_balances WHERE account_id=a), 5480.22);
    PERFORM pg_temp.assert_money('Destino después de transferencia', (SELECT balance FROM account_balances WHERE account_id=b), 400.03);
    PERFORM pg_temp.assert_money('USD separado', (SELECT balance FROM account_balances WHERE account_id=usd), 75.50);
    SELECT COALESCE(sum(signed_amount),0) INTO opening FROM account_entries
        WHERE user_id=u AND currency='ARS' AND occurred_on < DATE '2026-12-01';
    SELECT COALESCE(sum(amount) FILTER (WHERE kind='income'),0),
           COALESCE(sum(amount) FILTER (WHERE kind='expense'),0)
        INTO income,expense FROM transactions WHERE user_id=u AND currency='ARS'
        AND deleted_at IS NULL AND occurred_on >= DATE '2026-12-01' AND occurred_on < DATE '2027-01-01';
    SELECT COALESCE(sum(signed_amount),0) INTO closing FROM account_entries
        WHERE user_id=u AND currency='ARS' AND occurred_on < DATE '2027-01-01';
    PERFORM pg_temp.assert_money('Apertura diciembre', opening, 5000.10);
    PERFORM pg_temp.assert_money('Ingresos sin transferencias', income, 1000.20);
    PERFORM pg_temp.assert_money('Gastos sin transferencias', expense, 120.05);
    PERFORM pg_temp.assert_money('Cierre diciembre', closing, 5880.25);
    PERFORM pg_temp.assert_money('Identidad apertura más flujo', opening+income-expense, closing);
    PERFORM pg_temp.assert_money('Presupuesto excedido permitido', (SELECT amount FROM budgets WHERE id=budget_id)-expense, -20.05);

    -- Un movimiento posterior cambia el saldo vigente, no el cierre de diciembre.
    INSERT INTO transactions(user_id,kind,account_id,category_id,currency,amount,occurred_on)
    VALUES (u,'expense',b,exp,'ARS',20.01,'2027-01-01');
    PERFORM pg_temp.assert_money('Patrimonio vigente ARS', (SELECT sum(balance) FROM account_balances WHERE user_id=u AND currency='ARS'), 5860.24);
    PERFORM pg_temp.assert_money('Cierre histórico no cambia', (SELECT sum(signed_amount) FROM account_entries WHERE user_id=u AND currency='ARS' AND occurred_on < DATE '2027-01-01'), 5880.25);

    UPDATE transactions SET amount=130.05 WHERE id=expense_id AND user_id=u AND version=1;
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed <> 1 THEN RAISE EXCEPTION 'Primera escritura condicional falló'; END IF;
    UPDATE transactions SET amount=999.99 WHERE id=expense_id AND user_id=u AND version=1;
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Versión obsoleta sobrescribió un cambio'; END IF;
    PERFORM pg_temp.assert_money('Corrección actualiza saldo', (SELECT balance FROM account_balances WHERE account_id=a), 5470.22);

    UPDATE transactions SET deleted_at=CURRENT_TIMESTAMP WHERE id=expense_id AND version=2;
    PERFORM pg_temp.assert_money('Baja del gasto revierte saldo', (SELECT balance FROM account_balances WHERE account_id=a), 5600.27);
    PERFORM pg_temp.assert_money('Baja libera presupuesto', (SELECT COALESCE(sum(amount),0) FROM transactions WHERE user_id=u AND category_id=exp AND currency='ARS' AND deleted_at IS NULL AND occurred_on >= DATE '2026-12-01' AND occurred_on < DATE '2027-01-01'), 0);

    -- Archivar conserva el patrimonio y los movimientos históricos.
    UPDATE accounts SET archived_at=CURRENT_TIMESTAMP WHERE id=b;
    PERFORM pg_temp.assert_money('Archivo conserva patrimonio', (SELECT sum(balance) FROM account_balances WHERE user_id=u AND currency='ARS'), 5980.29);
    UPDATE transactions SET deleted_at=CURRENT_TIMESTAMP WHERE id=transfer_id;
    PERFORM pg_temp.assert_money('Baja transferencia conserva patrimonio', (SELECT sum(balance) FROM account_balances WHERE user_id=u AND currency='ARS'), 5980.29);
    PERFORM pg_temp.assert_money('Saldo negativo permitido', (SELECT balance FROM account_balances WHERE account_id=b), -20.01);
    RAISE NOTICE 'OK: 17 aserciones financieras y 2 escrituras condicionales';
END;
$$;
ROLLBACK;
