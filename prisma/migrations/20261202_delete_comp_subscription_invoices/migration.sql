-- An offered subscription (price 0) owes nothing and should never have been
-- billed. Its invoices that no money moved on (unpaid, or voided unpaid) are
-- removed; a paid or refunded one is a record of a real payment and stays.
DELETE FROM "subscription_invoices" AS i
USING "subscriptions" AS s
WHERE i."subscription_id" = s."id"
  AND s."price_at_purchase" = 0
  AND i."status" IN ('unpaid', 'void');
