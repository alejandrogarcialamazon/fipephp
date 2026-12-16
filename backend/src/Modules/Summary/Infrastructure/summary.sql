-- Un solo SELECT: apertura, flujos y categorías comparten snapshot MVCC.
WITH params AS (
    SELECT CAST(:user_id AS BIGINT) AS owner,
           CAST(:period_from AS DATE) AS start_on,
           CAST(:period_to AS DATE) AS end_on,
           CAST(:currency AS VARCHAR(3)) AS requested_currency
), currency_scope AS (
    -- El archivo no elimina el patrimonio; incluir también cuentas archivadas.
    SELECT DISTINCT a.currency
    FROM accounts a JOIN params p ON a.user_id = p.owner
    WHERE p.requested_currency IS NULL OR a.currency = p.requested_currency
), scoped_movements AS (
    SELECT t.currency, t.kind, t.category_id, t.amount, t.occurred_on
    FROM transactions t
    JOIN params p ON t.user_id = p.owner
    JOIN currency_scope c ON c.currency = t.currency
    WHERE t.deleted_at IS NULL AND t.occurred_on <= p.end_on
      -- Las transferencias propias de igual moneda se cancelan en patrimonio.
      AND t.kind IN ('income', 'expense')
), totals AS (
    SELECT c.currency,
           COALESCE(SUM(CASE WHEN m.occurred_on < p.start_on
               THEN CASE WHEN m.kind = 'income' THEN m.amount ELSE -m.amount END
               ELSE 0::NUMERIC END), 0::NUMERIC) AS opening_balance,
           COALESCE(SUM(m.amount) FILTER (
               WHERE m.occurred_on >= p.start_on AND m.kind = 'income'), 0::NUMERIC) AS income,
           COALESCE(SUM(m.amount) FILTER (
               WHERE m.occurred_on >= p.start_on AND m.kind = 'expense'), 0::NUMERIC) AS expense
    FROM currency_scope c CROSS JOIN params p
    LEFT JOIN scoped_movements m ON m.currency = c.currency
    GROUP BY c.currency
), category_totals AS (
    SELECT m.currency, m.category_id, m.kind, SUM(m.amount) AS total
    FROM scoped_movements m CROSS JOIN params p
    WHERE m.occurred_on >= p.start_on
    GROUP BY m.currency, m.category_id, m.kind
)
SELECT t.currency, t.opening_balance, t.income, t.expense,
       t.income - t.expense AS net,
       t.opening_balance + t.income - t.expense AS closing_balance,
       c.category_id, c.kind AS category_kind, c.total AS category_total
FROM totals t
LEFT JOIN category_totals c ON c.currency = t.currency
ORDER BY t.currency ASC, c.category_id ASC NULLS LAST;
