// One pricing engine for every selling surface.
// Priority: org quantity > quantity > org price > channel price list > base price.
// Offers are applied per line after the unit price is resolved.
const today = () => new Date().toISOString().slice(0, 10);

export async function resolveSalePrice(client, input) {
  const day = today();
  const productId = String(input.productId);
  const quantity = Number(input.quantity) || 1;
  const buyerId = input.buyerId ? String(input.buyerId) : null;

  if (buyerId) {
    const orgQty = await client.query(`SELECT unit_price FROM product_quantity_prices
      WHERE product_id=$1 AND organization_id=$2 AND min_quantity<=$3
        AND (valid_from IS NULL OR valid_from<=$4) AND (valid_to IS NULL OR valid_to>=$4)
      ORDER BY min_quantity DESC LIMIT 1`, [productId, buyerId, quantity, day]);
    if (orgQty.rowCount) return { unitPrice: Number(orgQty.rows[0].unit_price), source: 'org_quantity_price' };
  }

  const qty = await client.query(`SELECT unit_price FROM product_quantity_prices
    WHERE product_id=$1 AND organization_id IS NULL AND min_quantity<=$2
      AND (valid_from IS NULL OR valid_from<=$3) AND (valid_to IS NULL OR valid_to>=$3)
    ORDER BY min_quantity DESC LIMIT 1`, [productId, quantity, day]);
  if (qty.rowCount) return { unitPrice: Number(qty.rows[0].unit_price), source: 'quantity_price' };

  if (buyerId) {
    const org = await client.query(`SELECT price FROM product_prices
      WHERE product_id=$1 AND organization_id=$2
        AND (valid_from IS NULL OR valid_from<=$3) AND (valid_to IS NULL OR valid_to>=$3)
      ORDER BY valid_from DESC NULLS LAST LIMIT 1`, [productId, buyerId, day]);
    if (org.rowCount) return { unitPrice: Number(org.rows[0].price), source: 'org_price' };
  }

  if (input.priceListId) {
    const listed = await client.query(`SELECT price FROM product_prices
      WHERE product_id=$1 AND price_list_id=$2 AND organization_id IS NULL
        AND (valid_from IS NULL OR valid_from<=$3) AND (valid_to IS NULL OR valid_to>=$3)
      ORDER BY valid_from DESC NULLS LAST LIMIT 1`, [productId, String(input.priceListId), day]);
    if (listed.rowCount) return { unitPrice: Number(listed.rows[0].price), source: 'channel_price_list' };
  }

  const base = await client.query(`SELECT price FROM product_prices
    WHERE product_id=$1 AND organization_id IS NULL
      AND (price_list_id IS NULL OR price_list_id IN (SELECT id FROM price_lists WHERE code='BASE' AND active=true))
      AND (valid_from IS NULL OR valid_from<=$2) AND (valid_to IS NULL OR valid_to>=$2)
    ORDER BY (price_list_id IS NOT NULL) DESC,valid_from DESC NULLS LAST LIMIT 1`, [productId, day]);
  if (base.rowCount) return { unitPrice: Number(base.rows[0].price), source: 'base_price' };

  // Backward-compatible fallback for legacy rows written before price lists existed.
  const legacy = await client.query(`SELECT price FROM product_prices
    WHERE product_id=$1 AND organization_id IS NULL
      AND (valid_from IS NULL OR valid_from<=$2) AND (valid_to IS NULL OR valid_to>=$2)
    ORDER BY valid_from DESC NULLS LAST LIMIT 1`, [productId, day]);
  if (legacy.rowCount) return { unitPrice: Number(legacy.rows[0].price), source: 'legacy_price' };

  return null;
}

export async function bestOfferDiscount(client, input) {
  const day = today();
  const offers = await client.query(`SELECT name,type,value,free_quantity,min_quantity FROM offers
    WHERE active=true AND (product_id IS NULL OR product_id=$1)
      AND (organization_id IS NULL OR organization_id=$2)
      AND (starts_on IS NULL OR starts_on<=$3) AND (ends_on IS NULL OR ends_on>=$3)
      AND min_quantity<=$4`,
  [String(input.productId), input.buyerId || null, day, Number(input.quantity) || 1]);
  let best = { discount: 0, offerName: '' };
  const lineTotal = (Number(input.quantity) || 1) * Number(input.unitPrice) || 0;
  for (const offer of offers.rows) {
    let discount = 0;
    if (offer.type === 'percentage') discount = lineTotal * Number(offer.value) / 100;
    else if (offer.type === 'fixed_per_unit') discount = (Number(input.quantity) || 1) * Number(offer.value);
    else if (offer.type === 'buy_x_get_y') {
      const free = Math.floor((Number(input.quantity) || 1) / Math.max(1, Number(offer.min_quantity))) * Number(offer.free_quantity || 0);
      discount = Math.min(free, Number(input.quantity) || 1) * Number(input.unitPrice);
    }
    discount = Math.min(discount, lineTotal);
    if (discount > best.discount) best = { discount: Math.round(discount * 100) / 100, offerName: String(offer.name) };
  }
  return best;
}

export async function defaultChannelPriceListId(client) {
  const configured = await client.query("SELECT value FROM admin_settings WHERE key='default_channel'");
  const parsed = configured.rows[0]?.value;
  const code = parsed && typeof parsed === 'object' ? String(parsed.code || parsed.value || '') : String(parsed || '');
  let row;
  if (code) row = (await client.query('SELECT price_list_id FROM store_channels WHERE active=true AND code=$1', [code])).rows[0];
  if (!row) row = (await client.query('SELECT price_list_id FROM store_channels WHERE active=true ORDER BY code LIMIT 1')).rows[0];
  return row?.price_list_id || null;
}
