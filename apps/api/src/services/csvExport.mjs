// Shared CSV writer for finance exports. Excel on Windows needs a UTF-8 BOM to
// read Arabic text correctly, and every cell is quoted so commas and newlines
// inside names stay intact.
const BOM = '\uFEFF';

const cell = value => {
  if (value === null || value === undefined) return '';
  const text = String(value).replace(/"/g, '""');
  return `"${text}"`;
};

export const toCsv = (columns, rows) => {
  const header = columns.map(column => cell(column.label)).join(',');
  const body = rows.map(row => columns.map(column => cell(row[column.key])).join(','));
  return `${BOM}${[header, ...body].join('\r\n')}\r\n`;
};

export const sendCsv = (res, filename, columns, rows) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(toCsv(columns, rows));
};
