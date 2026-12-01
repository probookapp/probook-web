-- Unpaid invoices of subscriptions that were cancelled were never owed, yet
-- they kept counting as debts to chase on the admin dashboard. Cancelling a
-- subscription now voids them; this does the same for the rows already there.
UPDATE "subscription_invoices" AS i
SET "status" = 'void'
FROM "subscriptions" AS s
WHERE i."subscription_id" = s."id"
  AND i."status" = 'unpaid'
  AND s."status" = 'cancelled';
