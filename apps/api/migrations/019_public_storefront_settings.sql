BEGIN;

-- Settings exposed by the public storefront are chosen by the administrator,
-- not hardcoded in the client. The control-center settings form toggles this flag.
ALTER TABLE admin_settings ADD COLUMN IF NOT EXISTS public_visible boolean NOT NULL DEFAULT false;

UPDATE admin_settings SET public_visible=true WHERE key IN (
  'store_name','store_name_en','store_slogan','store_address','store_phone','store_email',
  'footer_text','currency','locale','tax_rate','tax_included','default_channel','timezone'
);

COMMIT;
