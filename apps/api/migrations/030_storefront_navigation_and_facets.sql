-- Storefront navigation and facet repair (additive; no safety rule is touched).
-- Seeded header links used page codes that are not published slugs, so both
-- header items resolved to a 404. Per-profile facet seeds also produced many
-- visible rows with the same field code and no options.
BEGIN;

WITH normalized AS (
  SELECT i.id, lower(btrim(regexp_replace(i.link_value, '^/store/page/', ''))) AS page_key
  FROM navigation_items i WHERE i.link_type = 'page'
),
matched AS (
  SELECT n.id, p.slug
  FROM normalized n
  JOIN LATERAL (
    SELECT DISTINCT ON (p.code) p.slug
    FROM vw_published_pages p
    WHERE lower(p.code) = n.page_key OR replace(p.slug, '/', '') = replace(n.page_key, '/', '')
    ORDER BY p.code, p.version DESC NULLS LAST
  ) p ON true
),
repair AS (
  SELECT n.id,
    CASE WHEN m.slug IS NULL THEN 'url' ELSE 'page' END AS next_type,
    CASE WHEN m.slug IS NULL THEN '/store' ELSE m.slug END AS next_value
  FROM normalized n LEFT JOIN matched m ON m.id = n.id
)
UPDATE navigation_items i
SET link_type = r.next_type, link_value = r.next_value
FROM repair r
WHERE i.id = r.id
  AND (i.link_type <> r.next_type OR i.link_value IS DISTINCT FROM r.next_value);

-- One visible facet per channel + field code; keep the first configured row.
-- Hidden rows remain in the database for the admin control plane.
WITH ranked AS (
  SELECT id, row_number() OVER (
    PARTITION BY channel_id, lower(field_code)
    ORDER BY sort_order, id
  ) AS rn
  FROM search_facets WHERE visible = true
)
UPDATE search_facets f
SET visible = false
FROM ranked r
WHERE f.id = r.id AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_search_facets_visible_code
  ON search_facets (lower(field_code), COALESCE(channel_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE visible = true;

COMMIT;
