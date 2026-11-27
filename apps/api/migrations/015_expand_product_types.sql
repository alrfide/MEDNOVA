-- Align the database product-type check with the directory-driven catalog form.
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_product_type_check;
ALTER TABLE products ADD CONSTRAINT products_product_type_check
  CHECK (product_type IN ('medicine','consumable','device','asset','service','accessory','measure'));
