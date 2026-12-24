ALTER TABLE "users"
ADD COLUMN "mfa_required" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "mfa_verified_at" TIMESTAMPTZ;

ALTER TABLE "audit_logs"
ADD COLUMN "ip_address" VARCHAR(45),
ADD COLUMN "user_agent" VARCHAR(512),
ADD COLUMN "severity" VARCHAR(16) NOT NULL DEFAULT 'info',
ADD COLUMN "before_data" JSONB,
ADD COLUMN "after_data" JSONB;

CREATE TABLE "admin_users" (
  "user_id" UUID PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "mfa_required" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "activity_events" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" UUID REFERENCES "users"("id") ON DELETE SET NULL,
  "event_type" VARCHAR(80) NOT NULL,
  "severity" VARCHAR(16) NOT NULL DEFAULT 'info',
  "metadata" JSONB,
  "ip_address" VARCHAR(45),
  "user_agent" VARCHAR(512),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "activity_events_user_id_created_at_idx" ON "activity_events"("user_id", "created_at");
CREATE INDEX "activity_events_event_type_created_at_idx" ON "activity_events"("event_type", "created_at");

CREATE TABLE "app_settings" (
  "key" VARCHAR(80) PRIMARY KEY,
  "value" JSONB NOT NULL,
  "description" VARCHAR(255),
  "updated_by_id" UUID REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "error_logs" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "level" VARCHAR(16) NOT NULL,
  "message" VARCHAR(2000) NOT NULL,
  "path" VARCHAR(500),
  "metadata" JSONB,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "error_logs_level_created_at_idx" ON "error_logs"("level", "created_at");

CREATE TABLE "webhook_logs" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "provider" VARCHAR(80) NOT NULL,
  "status_code" INTEGER NOT NULL,
  "success" BOOLEAN NOT NULL,
  "payload_hash" VARCHAR(64) NOT NULL,
  "metadata" JSONB,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "webhook_logs_success_created_at_idx" ON "webhook_logs"("success", "created_at");

CREATE TRIGGER "admin_users_set_updated_at" BEFORE UPDATE ON "admin_users"
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER "app_settings_set_updated_at" BEFORE UPDATE ON "app_settings"
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
