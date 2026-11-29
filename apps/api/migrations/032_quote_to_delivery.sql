-- Quote-to-cash workflow: customer RFQ -> quoted price -> approval -> sales order -> payment -> delivery.
BEGIN;

CREATE TABLE IF NOT EXISTS quote_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_no text NOT NULL UNIQUE,
  organization_id uuid NOT NULL REFERENCES organizations(id),
  requested_by uuid REFERENCES app_users(id),
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested','quoted','accepted','rejected','converted','cancelled')),
  notes text,
  quoted_at timestamptz,
  quoted_by uuid REFERENCES app_users(id),
  valid_until date,
  customer_response text,
  sales_order_id uuid REFERENCES sales_orders(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS quote_request_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES quote_requests(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  quoted_unit_price numeric(14,2),
  notes text
);

CREATE INDEX IF NOT EXISTS idx_quotes_org_time ON quote_requests(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotes_status ON quote_requests(status);
CREATE INDEX IF NOT EXISTS idx_quote_lines_request ON quote_request_lines(request_id);

COMMIT;
