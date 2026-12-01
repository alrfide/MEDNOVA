-- 039_user_permissions.sql
-- Phase 8.1: granular per-user permissions (additive override on top of role defaults).
-- A user with rows in user_permissions uses them as an explicit allow-list;
-- a user with no rows inherits the default permission set of their role.
CREATE TABLE IF NOT EXISTS user_permissions (
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  permission_key text NOT NULL,
  granted boolean NOT NULL DEFAULT true,
  granted_by uuid REFERENCES app_users(id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, permission_key)
);
CREATE INDEX IF NOT EXISTS idx_user_permissions_user ON user_permissions(user_id);
