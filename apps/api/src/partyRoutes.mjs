import { z } from 'zod';
import { sendCsv } from './services/csvExport.mjs';

const num = value => Number(value || 0);
const money = value => Math.round((num(value) + Number.EPSILON) * 100) / 100;
const uuid = z.string().uuid();
const isoDate = z.string().date();
const PARTY_TYPES = { customer: 'sales', supplier: 'purchase' };

const httpStatus = error => (error?.status ? error.status : 500);
const fail = (res, error, fallback) => {
  const message = typeof error === 'string' ? error : error?.message || fallback;
  res.status(typeof error === 'string' ? 400 : httpStatus(error)).json({ error: message });
};

const isoDay = value => {
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return String(value || '').slice(0, 10);
};

const readPartyType = value => (Object.prototype.hasOwnProperty.call(PARTY_TYPES, String(value)) ? String(value) : null);

const partyList = async (query, partyType, search) => {
  const invoiceType = PARTY_TYPES[partyType];
  return (await query(
    `SELECT o.id,o.name,o.type,o.phone,o.credit_limit::float8 AS credit_limit,
       COUNT(i.id)::int AS invoice_count,
       COALESCE(SUM(i.total),0)::float8 AS invoiced,
       COALESCE(SUM(i.paid),0)::float8 AS paid,
       COALESCE(SUM(i.total-i.paid),0)::float8 AS balance
     FROM organizations o
     JOIN invoices i ON i.organization_id=o.id AND i.type=$1 AND i.status<>'void'
     WHERE ($2='' OR o.name ILIKE '%'||$2||'%' OR COALESCE(o.phone,'') ILIKE '%'||$2||'%')
     GROUP BY o.id,o.name,o.type,o.phone,o.credit_limit
     ORDER BY balance DESC,o.name
     LIMIT 500`,
    [invoiceType, search]
  )).rows.map(row => ({
    ...row,
    invoiced: money(row.invoiced), paid: money(row.paid), balance: money(row.balance),
  }));
};

const partyStatement = async (query, { organizationId, partyType, from, to }) => {
  const invoiceType = PARTY_TYPES[partyType];
  const organization = (await query(
    'SELECT id,name,type,phone,email,address,credit_limit::float8 AS credit_limit FROM organizations WHERE id=$1',
    [organizationId]
  )).rows[0];
  if (!organization) throw Object.assign(new Error('PARTY_NOT_FOUND'), { status: 404 });

  const opening = (await query(
    `SELECT
       COALESCE((SELECT SUM(i.total) FROM invoices i
         WHERE i.organization_id=$1 AND i.type=$2 AND i.status<>'void'
           AND i.issued_at < $3::date),0)::float8
       -
       COALESCE((SELECT SUM(p.amount) FROM payments p JOIN invoices i ON i.id=p.invoice_id
         WHERE i.organization_id=$1 AND i.type=$2 AND i.status<>'void' AND p.status='approved'
           AND p.created_at < $3::date),0)::float8 AS opening`,
    [organizationId, invoiceType, from]
  )).rows[0].opening;

  const rows = (await query(
    `SELECT 'invoice' AS kind, i.issued_at AS doc_date, i.invoice_no AS doc_no,
       COALESCE(i.invoice_no,'') AS reference, i.total::float8 AS debit, 0::float8 AS credit,
       i.status
     FROM invoices i
     WHERE i.organization_id=$1 AND i.type=$2 AND i.status<>'void'
       AND i.issued_at >= $3::date AND i.issued_at < ($4::date + interval '1 day')
     UNION ALL
     SELECT 'payment' AS kind, p.created_at AS doc_date, COALESCE(p.reference,i.invoice_no) AS doc_no,
       i.invoice_no AS reference, 0::float8 AS debit, p.amount::float8 AS credit, p.status
     FROM payments p JOIN invoices i ON i.id=p.invoice_id
     WHERE i.organization_id=$1 AND i.type=$2 AND i.status<>'void' AND p.status='approved'
       AND p.created_at >= $3::date AND p.created_at < ($4::date + interval '1 day')
     ORDER BY doc_date,kind`,
    [organizationId, invoiceType, from, to]
  )).rows;

  let running = money(opening);
  const lines = rows.map(row => {
    const debit = money(row.debit);
    const credit = money(row.credit);
    running = money(running + debit - credit);
    return {
      kind: row.kind,
      date: isoDay(row.doc_date),
      doc_no: row.doc_no,
      reference: row.reference,
      description: row.kind === 'invoice'
        ? (partyType === 'customer' ? 'فاتورة مبيعات' : 'فاتورة مشتريات')
        : 'دفعة مسددة',
      debit, credit, balance: running,
    };
  });
  const totals = lines.reduce((acc, line) => ({
    debit: money(acc.debit + line.debit),
    credit: money(acc.credit + line.credit),
  }), { debit: 0, credit: 0 });

  return {
    party: { ...organization, credit_limit: money(organization.credit_limit) },
    party_type: partyType,
    from, to,
    opening: money(opening),
    lines,
    totals,
    closing: running,
  };
};

export function registerPartyRoutes({ app, auth, allow, query }) {
  const finance = [auth, allow('admin', 'accountant')];

  app.get('/api/db/finance/parties', ...finance, async (req, res) => {
    const partyType = readPartyType(req.query.type);
    if (!partyType) return res.status(400).json({ error: 'INVALID_PARTY_TYPE' });
    try {
      const items = await partyList(query, partyType, String(req.query.search || '').trim());
      res.json({ items, partyType });
    } catch (error) { fail(res, error, 'PARTIES_QUERY_FAILED'); }
  });

  app.get('/api/db/finance/parties/:id/statement', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_PARTY_ID' });
    const partyType = readPartyType(req.query.type);
    if (!partyType) return res.status(400).json({ error: 'INVALID_PARTY_TYPE' });
    const from = String(req.query.from || `${new Date().getFullYear()}-01-01`);
    const to = String(req.query.to || new Date().toISOString().slice(0, 10));
    if (!isoDate.safeParse(from).success || !isoDate.safeParse(to).success || from > to) {
      return res.status(400).json({ error: 'INVALID_DATE_RANGE' });
    }
    try {
      const statement = await partyStatement(query, {
        organizationId: String(req.params.id), partyType, from, to,
      });
      if (String(req.query.format) === 'csv') {
        return sendCsv(res, `statement-${statement.party.name.slice(0, 20).replace(/\s+/g, '-')}-${to}.csv`, [
          { key: 'date', label: 'التاريخ' },
          { key: 'doc_no', label: 'المستند' },
          { key: 'description', label: 'البيان' },
          { key: 'debit', label: 'مدين' },
          { key: 'credit', label: 'دائن' },
          { key: 'balance', label: 'الرصيد' },
        ], statement.lines);
      }
      res.json(statement);
    } catch (error) { fail(res, error, 'PARTY_STATEMENT_FAILED'); }
  });
}
