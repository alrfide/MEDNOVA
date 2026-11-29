import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Play, Upload } from 'lucide-react';
import { apiDownload, apiRequest } from '../api/client.mjs';
import './productImport.css';

type Notify = (message: string) => void;
type Preview = {
  dryRun: boolean;
  writes: number;
  totalRows: number;
  accepted: number;
  rejected: number;
  recognizedColumns: string[];
  columns: { key: string; label: string; required: boolean }[];
  acceptedRows: { row: number; sku: string; action: 'create' | 'update'; fields: string[] }[];
  rejectedRows: { row: number; sku: string; errors: string[] }[];
};

const newBatchId = () => globalThis.crypto?.randomUUID?.() || `batch-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export default function ProductBatchImportWorkspace({ notify }: { notify: Notify }) {
  const [text, setText] = useState('');
  const [previewText, setPreviewText] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [fileName, setFileName] = useState('');
  const [batchId, setBatchId] = useState(newBatchId);
  const [busy, setBusy] = useState(false);

  const changeText = (value: string) => {
    setText(value);
    setPreview(null);
    setPreviewText('');
    setBatchId(newBatchId());
  };

  const downloadTemplate = async () => {
    try {
      const blob = await apiDownload('/api/db/product-import/template');
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'mednova-product-batch-template.csv';
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error: any) {
      notify(`تعذر تنزيل القالب: ${error.message}`);
    }
  };

  const readFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 2_000_000) { notify('الملف كبير جداً؛ الحد الأقصى 2 ميغابايت.'); return; }
    try {
      setFileName(file.name);
      changeText(await file.text());
    } catch {
      notify('تعذر قراءة الملف.');
    }
  };

  const runPreview = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      const result: Preview = await apiRequest('/api/db/product-import/preview', { method: 'POST', body: { text } });
      setPreview(result);
      setPreviewText(text);
      notify(result.rejected
        ? `الفحص أكمل: ${result.accepted} صف صالح و${result.rejected} صف يحتاج تصحيحاً.`
        : `الفحص أكمل: ${result.accepted} صف صالح. لم تتم أي كتابة بعد.`);
    } catch (error: any) {
      setPreview(null);
      notify(`تعذر فحص الملف: ${error.message}`);
    } finally {
      setBusy(false);
    }
  };

  const commitBatch = async () => {
    if (!preview || preview.rejected || !preview.accepted) return;
    setBusy(true);
    try {
      const result: any = await apiRequest('/api/db/product-import/commit', {
        method: 'POST',
        body: { text: previewText, batchId, fileName: fileName || undefined },
      });
      notify(`تم استيراد ${result.accepted} صنفاً (جديد: ${result.created}، محدَّث: ${result.updated}).`);
      setText('');
      setPreviewText('');
      setPreview(null);
      setFileName('');
      setBatchId(newBatchId());
    } catch (error: any) {
      notify(`تعذر اعتماد الاستيراد: ${error.message}`);
    } finally {
      setBusy(false);
    }
  };

  return <div className="pi-panel">
    <div className="ac-panel-head">
      <div><h3>استيراد دفعات المنتجات</h3>
        <p className="muted">معاينة قبل التنفيذ، تحقق من الأعمدة والقيم، ثم استيراد دفعي موثّق في سجل التدقيق. لا تُنشأ مجموعات أو وحدات أو قيم سمات تلقائياً، ولا تُغيَّر حالة النشر أو الامتثال عبر الملف.</p>
      </div>
      <button className="ghost" onClick={() => void downloadTemplate()}><Download size={13} /> تحميل القالب</button>
    </div>

    <div className="pi-actions">
      <label className="pi-file"><Upload size={14} /> اختيار ملف CSV
        <input type="file" accept=".csv,text/csv" onChange={(event) => void readFile(event)} />
      </label>
      <span className="muted">{fileName || 'لم يُختر ملف بعد'} — حتى 500 صف و2 ميغابايت</span>
      <button className="primary" disabled={!text.trim() || busy} onClick={() => void runPreview()}><Play size={13} /> فحص ومعاينة</button>
      <button className="add" disabled={!preview || preview.rejected > 0 || preview.accepted === 0 || busy}
        onClick={() => void commitBatch()}><CheckCircle2 size={13} /> اعتماد الاستيراد</button>
    </div>

    <textarea className="pi-textarea" dir="ltr" value={text} onChange={(event) => changeText(event.target.value)}
      placeholder="SKU,اسم الصنف,سعر البيع,المجموعة ..." aria-label="محتوى ملف CSV" rows={9} />

    {preview && <div className="pi-report">
      <div className="pi-summary">
        <div className="pi-stat"><span>صفوف الملف</span><b>{preview.totalRows}</b></div>
        <div className="pi-stat"><span>صالحة للاستيراد</span><b>{preview.accepted}</b></div>
        <div className="pi-stat"><span>تحتاج تصحيحاً</span><b className={preview.rejected ? 'pi-bad' : ''}>{preview.rejected}</b></div>
        <div className="pi-stat"><span>كتابة أثناء المعاينة</span><b>{preview.writes}</b></div>
      </div>
      <p className="pi-note"><FileSpreadsheet size={13} /> الأعمدة المعترف بها: {preview.recognizedColumns.join('، ') || '—'}</p>

      {preview.acceptedRows.length > 0 && <div className="pi-table-wrap"><table className="ac-table"><thead><tr>
        <th>الصف</th><th>SKU</th><th>الإجراء</th><th>الحقول</th>
      </tr></thead><tbody>
        {preview.acceptedRows.map((row) => <tr key={row.row}>
          <td>{row.row}</td><td dir="ltr">{row.sku}</td>
          <td><span className="pi-badge">{row.action === 'create' ? 'صنف جديد' : 'تحديث صنف'}</span></td>
          <td>{row.fields.join('، ')}</td>
        </tr>)}
      </tbody></table></div>}

      {preview.rejectedRows.length > 0 && <div className="pi-errors"><h4><AlertTriangle size={13} /> صفوف تحتاج تصحيحاً</h4>
        {preview.rejectedRows.map((row) => <p key={row.row}><b>صف {row.row}</b> <span dir="ltr">{row.sku || '—'}</span>: {row.errors.join('؛ ')}</p>)}
      </div>}
    </div>}
  </div>;
}
