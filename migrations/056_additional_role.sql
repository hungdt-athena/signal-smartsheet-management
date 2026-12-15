-- 056: additional role (sub role) for dashboard users.
-- Sits next to the access role: an evaluator can also be a Recorder or a Report owner.
-- Report owner may use the Short List export (Slides / Sheets / xlsx), same as a manager.
-- Valid values are enforced in the API, not a CHECK, so a new sub role needs no migration.
ALTER TABLE dashboard_users ADD COLUMN IF NOT EXISTS additional_role TEXT;

-- Recorder used to be a job title. It is a sub role now.
UPDATE dashboard_users SET additional_role = 'recorder', title = NULL WHERE title = 'Recorder';
