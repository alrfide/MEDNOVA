import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const BASE = (process.env.API_BASE_URL || 'http://localhost:4100').replace(/\/$/, '');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

const counter = (text, name) => {
  const match = text.match(new RegExp(`^mednova_${name}_total (\\d+)$`, 'm'));
  return match ? Number(match[1]) : null;
};

test('MEDNOVA platform hardening: restricted reader is tenant-scoped and metrics are live', async (t) => {
  try {
    await t.test('/metrics exposes business counters and rejects unsigned Stripe webhooks', async () => {
      const beforeResponse = await fetch(`${BASE}/metrics`);
      assert.equal(beforeResponse.status, 200);
      const before = await beforeResponse.text();
      for (const name of ['storeOrdersPlaced', 'storeOrdersCancelled', 'supportCasesOpened',
        'supportDecisions', 'promoEventsRecorded', 'webhookEventsClaimed', 'webhookSignatureRejected']) {
        assert.notEqual(counter(before, name), null, `missing counter ${name}`);
      }
      assert.match(before, /^mednova_stripe_configured [01]$/m);

      const rejected = await fetch(`${BASE}/api/webhooks/stripe`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'Stripe-Signature': `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}`},
        body: JSON.stringify({id: `evt_${randomUUID()}`, type: 'checkout.session.completed'}),
      });
      assert.equal(rejected.status, 401);

      const after = await (await fetch(`${BASE}/metrics`)).text();
      assert.equal(counter(after, 'webhookSignatureRejected'), counter(before, 'webhookSignatureRejected') + 1);
    });

    await t.test('RLS confines a restricted reader to its own tenant rows', async (ctx) => {
      const role = await db.query('SELECT 1 FROM pg_roles WHERE rolname=$1', ['mednova_reader']);
      if (!role.rowCount) return ctx.skip('mednova_reader role is not available in this environment');
      // Grant exactly the tables this check queries. The committed seed restore
      // intentionally omits role privileges, so the test must be self-contained
      // rather than relying on migration 037 having run in this database.
      await db.query(`GRANT SELECT ON store_orders,store_order_lines,store_order_events,store_addresses,
        storefront_promo_events,store_support_cases,store_support_messages,
        store_delivery_zones,store_coupons TO mednova_reader`);
      const canSwitch = await db.query('SELECT set_config($1,$2,true)', ['role', 'mednova_reader']).catch(() => null);
      if (!canSwitch) return ctx.skip('application role is not a member of mednova_reader');

      const org = (await db.query('SELECT id FROM organizations ORDER BY id LIMIT 1')).rows[0]?.id;
      const user = (await db.query('SELECT id FROM app_users ORDER BY id LIMIT 1')).rows[0]?.id;
      assert.ok(org && user, 'tenant fixtures are required for the RLS check');
      const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
      const tenantOrderNo = `MN-RLS-${suffix}`;
      const guestOrderNo = `MN-RLSG-${suffix}`;
      const caseNo = `SUP-RLS-${suffix}`;

      await db.query('BEGIN');
      try {
        await db.query(`INSERT INTO store_orders(order_no,tracking_token,channel_code,buyer_user_id,organization_id,
          customer_name,customer_phone,zone_code,zone_name,city,address,payment_method,status,subtotal,total)
          VALUES($1,$2,'WEB',$3,$4,'RLS Tenant','770000001','SANAA_CITY','أمانة العاصمة','صنعاء','tenant address','cash_on_delivery','placed',1000,1000),
                ($5,$6,'WEB',NULL,NULL,'RLS Guest','770000002','SANAA_CITY','أمانة العاصمة','صنعاء','guest address','cash_on_delivery','placed',1000,1000)`,
        [tenantOrderNo, `t${suffix}`, user, org, guestOrderNo, `g${suffix}`]);
        await db.query(`INSERT INTO store_order_lines(order_id,sku,name,unit_price,quantity,line_total)
          SELECT id,$2,'RLS item',1000,1,1000 FROM store_orders WHERE order_no=$1`, [tenantOrderNo, `RLS-${suffix}`]);
        await db.query(`INSERT INTO store_order_events(order_id,status) SELECT id,'placed' FROM store_orders WHERE order_no=$1`, [tenantOrderNo]);
        await db.query(`INSERT INTO store_addresses(user_id,recipient_name,phone,zone_code,city,address)
          VALUES($1,'RLS Address','770000003','SANAA_CITY','صنعاء','reader address')`, [user]);
        await db.query(`INSERT INTO store_support_cases(case_no,order_id,customer_name,customer_phone,kind,reason,organization_id)
          SELECT $2,id,'RLS Tenant','770000001','return','RLS verification',$3 FROM store_orders WHERE order_no=$1`, [tenantOrderNo, caseNo, org]);
        await db.query(`INSERT INTO store_support_messages(case_id,author_role,body)
          SELECT id,'customer',$2 FROM store_support_cases WHERE case_no=$1`, [caseNo, `rls message ${suffix}`]);
        await db.query(`INSERT INTO storefront_promo_events(channel_code,block_key,promo_code,event_type)
          VALUES('WEB','rls.check',$1,'impression')`, [`RLS_${suffix}`]);

        await db.query('SELECT set_config($1,$2,true)', ['role', 'mednova_reader']);
        await db.query('SELECT set_config($1,$2,true)', ['app.tenant_id', org]);
        await db.query('SELECT set_config($1,$2,true)', ['app.user_id', user]);
        await db.query("SELECT set_config('app.bypass_tenant','false',true)");

        const visible = {};
        for (const [name, statement, params] of [
          ['tenantOrders', 'SELECT count(*)::int AS n FROM store_orders WHERE order_no=$1', [tenantOrderNo]],
          ['guestOrders', 'SELECT count(*)::int AS n FROM store_orders WHERE order_no=$1', [guestOrderNo]],
          ['lines', 'SELECT count(*)::int AS n FROM store_order_lines WHERE sku=$1', [`RLS-${suffix}`]],
          ['events', 'SELECT count(*)::int AS n FROM store_order_events WHERE order_id IN (SELECT id FROM store_orders WHERE order_no=$1)', [tenantOrderNo]],
          ['addresses', 'SELECT count(*)::int AS n FROM store_addresses WHERE recipient_name=$1', ['RLS Address']],
          ['cases', 'SELECT count(*)::int AS n FROM store_support_cases WHERE case_no=$1', [caseNo]],
          ['messages', 'SELECT count(*)::int AS n FROM store_support_messages WHERE body=$1', [`rls message ${suffix}`]],
          ['promoEvents', 'SELECT count(*)::int AS n FROM storefront_promo_events WHERE promo_code=$1', [`RLS_${suffix}`]],
          ['activeZones', 'SELECT count(*)::int AS n FROM store_delivery_zones WHERE active=true', []],
        ]) {
          visible[name] = Number((await db.query(statement, params)).rows[0].n);
        }
        assert.equal(visible.tenantOrders, 1);
        assert.equal(visible.guestOrders, 0, 'guest orders must stay invisible to tenant readers');
        assert.equal(visible.lines, 1);
        assert.equal(visible.events, 1);
        assert.equal(visible.addresses, 1);
        assert.equal(visible.cases, 1);
        assert.equal(visible.messages, 1);
        assert.equal(visible.promoEvents, 0, 'anonymous telemetry must not be readable');
        assert.ok(visible.activeZones > 0, 'active public configuration should remain readable');
        const writeDenied = await db.query(`INSERT INTO store_orders(order_no,tracking_token,customer_name,customer_phone,zone_code,zone_name,city,address,payment_method,subtotal,total)
          VALUES($1,$2,'Denied','770000009','SANAA_CITY','أمانة العاصمة','صنعاء','x','cash_on_delivery',1,1)`,
        [`MN-RLS-W${suffix}`, `w${suffix}`]).catch((error) => error);
        assert.ok(writeDenied instanceof Error, 'reader must not be able to write');
      } finally {
        await db.query('ROLLBACK').catch(() => {});
      }
    });
  } finally {
    await db.query('ROLLBACK').catch(() => {});
    await db.end();
  }
});
