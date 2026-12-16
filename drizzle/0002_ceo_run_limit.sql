-- The CEO handles every owner message as a run, so 20 runs a day is too few; money caps still apply.
-- Only rows still on the original default are changed (an owner edit is kept).
UPDATE "hq"."budgets" SET "max_runs_per_day" = 100 WHERE "agent_id" = 'ceo' AND "max_runs_per_day" = 20;
