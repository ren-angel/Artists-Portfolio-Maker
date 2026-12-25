-- Planner fields found missing when comparing with a real fair spreadsheet:
-- table size, optional opening hours, the application form link, a contact
-- and the "didn't apply" status. Additive only.

ALTER TABLE planner_events
  -- Free text: artists write "0,7x0,8", "1,40x70" or "meia mesa".
  ADD COLUMN booth_size text NOT NULL DEFAULT '' CHECK (length(booth_size) <= 60),
  -- Wall-clock hours in the site's time zone, the same on every day.
  ADD COLUMN start_time time,
  ADD COLUMN end_time time,
  ADD COLUMN application_url text NOT NULL DEFAULT '' CHECK (length(application_url) <= 500),
  ADD COLUMN contact text NOT NULL DEFAULT '' CHECK (length(contact) <= 200),
  ADD CONSTRAINT planner_events_start_time_check CHECK (start_time IS NULL OR starts_on IS NOT NULL),
  ADD CONSTRAINT planner_events_end_time_check CHECK (end_time IS NULL OR start_time IS NOT NULL),
  -- On a one-day event the end hour comes after the start hour.
  ADD CONSTRAINT planner_events_hours_check CHECK (
    end_time IS NULL OR start_time IS NULL OR (ends_on IS NOT NULL AND ends_on > starts_on) OR end_time > start_time);

ALTER TABLE planner_events DROP CONSTRAINT planner_events_status_check;
ALTER TABLE planner_events ADD CONSTRAINT planner_events_status_check CHECK (status IN
  ('interest','open_call','applied','awaiting_result','approved','rejected','paid','confirmed','attended','skipped','canceled'));
