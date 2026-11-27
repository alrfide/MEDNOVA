BEGIN;

-- ON CONFLICT (page_id, code) in the admin API needs a plain unique index.
-- PostgreSQL cannot infer a partial index for that conflict target, and null
-- codes remain distinct in a regular unique index, so blocks without a code
-- are still allowed.
DROP INDEX IF EXISTS uq_page_blocks_page_code;
CREATE UNIQUE INDEX IF NOT EXISTS uq_page_blocks_page_code ON page_blocks(page_id, code);

COMMIT;
