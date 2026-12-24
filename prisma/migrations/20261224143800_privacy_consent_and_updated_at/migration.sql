ALTER TABLE "users"
ADD COLUMN "consent_accepted_at" TIMESTAMPTZ,
ADD COLUMN "privacy_policy_version" VARCHAR(40),
ADD CONSTRAINT "users_privacy_consent_pair_check"
CHECK (("consent_accepted_at" IS NULL) = ("privacy_policy_version" IS NULL));

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW."updated_at" = CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "users_set_updated_at" BEFORE UPDATE ON "users"
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER "organizations_set_updated_at" BEFORE UPDATE ON "organizations"
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER "financial_settings_set_updated_at" BEFORE UPDATE ON "financial_settings"
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER "movements_set_updated_at" BEFORE UPDATE ON "movements"
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER "financial_goals_set_updated_at" BEFORE UPDATE ON "financial_goals"
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER "scheduled_payments_set_updated_at" BEFORE UPDATE ON "scheduled_payments"
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER "recurring_expenses_set_updated_at" BEFORE UPDATE ON "recurring_expenses"
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER "budgets_set_updated_at" BEFORE UPDATE ON "budgets"
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
