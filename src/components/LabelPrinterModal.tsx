import React, { useState, useEffect, useCallback } from 'react';
import QRCode from 'qrcode';
import {
  pb,
  PantryItemRecord,
  ItemUnitRecord,
  STORAGE_PRESETS,
  todayIsoDate,
  addMonthsToDate,
  formatShortDate,
  guessStoragePresetId,
  generateShortCode,
  getItemUpcs,
} from '../lib/pb';
import {
  X,
  Printer,
  QrCode,
  Tag,
  Plus,
  Trash2,
  RotateCcw,
  CalendarClock,
  CheckCircle2,
  AlertCircle,
  Layers,
} from 'lucide-react';

interface LabelSize {
  id: string;
  label: string;
  widthIn: number;
  heightIn: number;
  qrPx: number;
}

const LABEL_SIZES: LabelSize[] = [
  { id: '2.4x1.1', label: '2.4" × 1.1" (Brother DK-1209 · Default)', widthIn: 2.4, heightIn: 1.1, qrPx: 76 },
  { id: '2.4x4', label: '2.4" × 4" (Wide Address / Freezer)', widthIn: 2.4, heightIn: 4.0, qrPx: 140 },
  { id: '4x6', label: '4" × 6" (Shipping Label)', widthIn: 4.0, heightIn: 6.0, qrPx: 220 },
];

interface PrintableLabelData {
  title: string;
  code: string;
  metaLine: string;
  dateLine: string;
  qrDataUrl: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function openThermalPrintWindow(labels: PrintableLabelData[], size: LabelSize) {
  const win = window.open('', '_blank', 'width=520,height=640');
  if (!win) {
    alert('Pop-up blocked! Please allow pop-ups for this site to print thermal labels.');
    return;
  }

  const isHorizontal = size.widthIn > size.heightIn;
  const pageHtml = labels
    .map(
      (lbl) => `
      <div class="label ${isHorizontal ? 'row' : 'col'}">
        <img class="qr" src="${lbl.qrDataUrl}" alt="${escapeHtml(lbl.code)}" />
        <div class="info">
          <div class="title">${escapeHtml(lbl.title)}</div>
          ${lbl.metaLine ? `<div class="meta">${escapeHtml(lbl.metaLine)}</div>` : ''}
          ${lbl.dateLine ? `<div class="dates">${escapeHtml(lbl.dateLine)}</div>` : ''}
          <div class="code">${escapeHtml(lbl.code)}</div>
        </div>
      </div>`
    )
    .join('\n');

  win.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Print Pantry Labels (${size.widthIn}x${size.heightIn})</title>
  <style>
    @page {
      size: ${size.widthIn}in ${size.heightIn}in;
      margin: 0;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #fff;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
      color: #000;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .label {
      width: ${size.widthIn}in;
      height: ${size.heightIn}in;
      padding: ${isHorizontal ? '0.07in 0.09in' : '0.16in'};
      display: flex;
      align-items: center;
      gap: ${isHorizontal ? '0.08in' : '0.14in'};
      page-break-after: always;
      overflow: hidden;
    }
    .label:last-child { page-break-after: auto; }
    .label.row { flex-direction: row; }
    .label.col { flex-direction: column; justify-content: center; text-align: center; }
    .qr {
      width: ${isHorizontal ? '0.92in' : `${Math.min(size.widthIn * 0.72, 2.2)}in`};
      height: ${isHorizontal ? '0.92in' : `${Math.min(size.widthIn * 0.72, 2.2)}in`};
      flex-shrink: 0;
      image-rendering: pixelated;
    }
    .info {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 2px;
      line-height: 1.15;
    }
    .title {
      font-size: ${isHorizontal ? '10.5pt' : '15pt'};
      font-weight: 800;
      overflow: hidden;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
    }
    .meta {
      font-size: ${isHorizontal ? '7.5pt' : '11pt'};
      font-weight: 700;
    }
    .dates {
      font-size: ${isHorizontal ? '6.8pt' : '9.5pt'};
      font-weight: 600;
    }
    .code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: ${isHorizontal ? '6pt' : '8.5pt'};
      color: #222;
      margin-top: 1px;
    }
    @media screen {
      body { background: #e2e8f0; padding: 16px; display: flex; flex-direction: column; align-items: center; gap: 12px; }
      .label { background: #fff; box-shadow: 0 2px 10px rgba(0,0,0,0.15); border: 1px dashed #94a3b8; }
    }
  </style>
</head>
<body>
  ${pageHtml}
  <script>
    window.addEventListener('load', function() {
      setTimeout(function() { window.print(); }, 250);
    });
  </script>
</body>
</html>`);
  win.document.close();
}

interface LabelPrinterModalProps {
  isOpen: boolean;
  item: PantryItemRecord | null;
  onClose: () => void;
  onAttachCodeToItem: (item: PantryItemRecord, newCode: string) => Promise<PantryItemRecord>;
  onStockChanged: (item: PantryItemRecord, newStock: number) => Promise<void>;
}

export const LabelPrinterModal: React.FC<LabelPrinterModalProps> = ({
  isOpen,
  item,
  onClose,
  onAttachCodeToItem,
  onStockChanged,
}) => {
  const [tab, setTab] = useState<'shared' | 'unique'>('shared');
  const [labelSizeId, setLabelSizeId] = useState<string>('2.4x1.1');

  // Shared label state (e.g. jars of peaches / bottled tomatoes)
  const [sharedCopies, setSharedCopies] = useState(4);
  const [sharedDatePacked, setSharedDatePacked] = useState(todayIsoDate);
  const [sharedPresetId, setSharedPresetId] = useState('canned_acid');
  const [sharedExpiresAt, setSharedExpiresAt] = useState(() =>
    addMonthsToDate(todayIsoDate(), 18)
  );
  const [sharedNote, setSharedNote] = useState('');
  const [sharedPreviewQr, setSharedPreviewQr] = useState('');

  // Unique pack tags state (e.g. butcher roasts / packs of steaks)
  const [units, setUnits] = useState<ItemUnitRecord[]>([]);
  const [loadingUnits, setLoadingUnits] = useState(false);
  const [unitWeight, setUnitWeight] = useState('');
  const [unitWeightUnit, setUnitWeightUnit] = useState<'lb' | 'oz' | 'kg'>('lb');
  const [unitQtyToCreate, setUnitQtyToCreate] = useState(1);
  const [unitDatePacked, setUnitDatePacked] = useState(todayIsoDate);
  const [unitPresetId, setUnitPresetId] = useState('beef_steaks');
  const [unitExpiresAt, setUnitExpiresAt] = useState(() =>
    addMonthsToDate(todayIsoDate(), 12)
  );
  const [unitNotes, setUnitNotes] = useState('');
  const [creatingUnits, setCreatingUnits] = useState(false);
  const [syncStockOnCreate, setSyncStockOnCreate] = useState(true);

  const [status, setStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [working, setWorking] = useState(false);

  const currentSize = LABEL_SIZES.find((s) => s.id === labelSizeId) || LABEL_SIZES[0];

  const loadUnits = useCallback(async (itemId: string) => {
    setLoadingUnits(true);
    try {
      const records = await pb.collection('item_units').getFullList<ItemUnitRecord>({
        filter: `item = "${itemId}"`,
        sort: '-created',
      });
      setUnits(records);
    } catch {
      setUnits([]);
    } finally {
      setLoadingUnits(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen || !item) return;
    setStatus(null);
    const guessed = guessStoragePresetId(item.name);
    const preset = STORAGE_PRESETS.find((p) => p.id === guessed) || STORAGE_PRESETS[0];
    const today = todayIsoDate();

    setSharedPresetId(preset.id);
    setSharedDatePacked(today);
    setSharedExpiresAt(addMonthsToDate(today, preset.months));
    setSharedNote('');

    setUnitPresetId(preset.id);
    setUnitDatePacked(today);
    setUnitExpiresAt(addMonthsToDate(today, preset.months));
    setUnitWeight('');
    setUnitNotes('');
    setUnitQtyToCreate(1);

    // Default to "Unique Pack Tags" tab for meats/roasts/steaks
    const lower = item.name.toLowerCase();
    setTab(/steak|roast|beef|pork|chicken|turkey|meat|ribeye|sirloin|brisket|fish/.test(lower) ? 'unique' : 'shared');

    loadUnits(item.id);
  }, [isOpen, item, loadUnits]);

  // Update preview QR for shared item label
  useEffect(() => {
    if (!isOpen || !item) return;
    const existingCode = getItemUpcs(item)[0] || `PANTRY:${item.id.slice(0, 6).toUpperCase()}`;
    QRCode.toDataURL(existingCode, { margin: 1, width: 160, errorCorrectionLevel: 'M' })
      .then(setSharedPreviewQr)
      .catch(() => {});
  }, [isOpen, item]);

  if (!isOpen || !item) return null;

  const existingSharedCode = getItemUpcs(item)[0] || '';

  const applyPresetToShared = (presetId: string, baseDate = sharedDatePacked) => {
    setSharedPresetId(presetId);
    const preset = STORAGE_PRESETS.find((p) => p.id === presetId);
    if (preset && baseDate) {
      setSharedExpiresAt(addMonthsToDate(baseDate, preset.months));
    }
  };

  const applyPresetToUnit = (presetId: string, baseDate = unitDatePacked) => {
    setUnitPresetId(presetId);
    const preset = STORAGE_PRESETS.find((p) => p.id === presetId);
    if (preset && baseDate) {
      setUnitExpiresAt(addMonthsToDate(baseDate, preset.months));
    }
  };

  const handlePrintSharedLabels = async () => {
    setWorking(true);
    setStatus(null);
    try {
      let code = existingSharedCode;
      if (!code) {
        code = generateShortCode('PANTRY');
        await onAttachCodeToItem(item, code);
      }

      const qrDataUrl = await QRCode.toDataURL(code, {
        margin: 1,
        width: 240,
        errorCorrectionLevel: 'M',
      });

      const dateParts: string[] = [];
      if (sharedDatePacked) dateParts.push(`Pkg ${formatShortDate(sharedDatePacked)}`);
      if (sharedExpiresAt) dateParts.push(`Exp ${formatShortDate(sharedExpiresAt)}`);

      const count = Math.max(1, Math.min(48, Number(sharedCopies) || 1));
      const labels: PrintableLabelData[] = Array.from({ length: count }, () => ({
        title: item.name,
        code,
        metaLine: sharedNote.trim(),
        dateLine: dateParts.join(' · '),
        qrDataUrl,
      }));

      openThermalPrintWindow(labels, currentSize);
      setStatus({ type: 'success', text: `Opened print dialog for ${count} label(s) (${code}).` });
    } catch (err: any) {
      setStatus({ type: 'error', text: err?.message || 'Failed to generate shared labels.' });
    } finally {
      setWorking(false);
    }
  };

  const printUnitRecords = async (records: ItemUnitRecord[]) => {
    const labels: PrintableLabelData[] = [];
    for (const u of records) {
      const qrDataUrl = await QRCode.toDataURL(u.code, {
        margin: 1,
        width: 240,
        errorCorrectionLevel: 'M',
      });
      const metaParts: string[] = [];
      if (u.weight && u.weight > 0) metaParts.push(`${u.weight} ${u.weight_unit || 'lb'}`);
      if (u.notes) metaParts.push(u.notes);

      const dateParts: string[] = [];
      if (u.date_packed) dateParts.push(`Frz ${formatShortDate(u.date_packed)}`);
      if (u.expires_at) dateParts.push(`Exp ${formatShortDate(u.expires_at)}`);

      labels.push({
        title: item.name,
        code: u.code,
        metaLine: metaParts.join(' · '),
        dateLine: dateParts.join(' · '),
        qrDataUrl,
      });
    }
    openThermalPrintWindow(labels, currentSize);
  };

  const handleCreateAndPrintUnits = async (e: React.FormEvent) => {
    e.preventDefault();
    const userId = pb.authStore.record?.id;
    if (!userId) return;

    setCreatingUnits(true);
    setStatus(null);
    try {
      const qty = Math.max(1, Math.min(30, Number(unitQtyToCreate) || 1));
      const parsedWeight = unitWeight.trim() ? Number(unitWeight) : 0;
      const created: ItemUnitRecord[] = [];

      for (let i = 0; i < qty; i++) {
        const record = await pb.collection('item_units').create<ItemUnitRecord>({
          item: item.id,
          code: generateShortCode('UNIT'),
          label: item.name,
          weight: Number.isFinite(parsedWeight) && parsedWeight > 0 ? parsedWeight : 0,
          weight_unit: unitWeightUnit,
          date_packed: unitDatePacked,
          expires_at: unitExpiresAt,
          status: 'in_stock',
          consumed_at: '',
          notes: unitNotes.trim(),
          user: userId,
        });
        created.push(record);
      }

      setUnits((prev) => [...created, ...prev]);

      if (syncStockOnCreate) {
        const nextStock = Number(item.in_stock ?? 0) + created.length;
        await onStockChanged(item, nextStock);
      }

      await printUnitRecords(created);
      setStatus({
        type: 'success',
        text: `Created ${created.length} unique pack tag(s) and opened print dialog.`,
      });
    } catch (err: any) {
      setStatus({
        type: 'error',
        text: err?.message || 'Failed to create unique pack tags. Make sure PocketBase was restarted for the item_units migration.',
      });
    } finally {
      setCreatingUnits(false);
    }
  };

  const handleToggleUnitStatus = async (unit: ItemUnitRecord) => {
    const nextStatus = unit.status === 'consumed' ? 'in_stock' : 'consumed';
    try {
      const updated = await pb.collection('item_units').update<ItemUnitRecord>(unit.id, {
        status: nextStatus,
        consumed_at: nextStatus === 'consumed' ? new Date().toISOString() : '',
      });
      setUnits((prev) => prev.map((u) => (u.id === unit.id ? updated : u)));
      const delta = nextStatus === 'consumed' ? -1 : 1;
      await onStockChanged(item, Math.max(0, Number(item.in_stock ?? 0) + delta));
    } catch (err: any) {
      setStatus({ type: 'error', text: err?.message || 'Could not update pack status.' });
    }
  };

  const handleDeleteUnit = async (unit: ItemUnitRecord) => {
    if (!window.confirm(`Delete pack tag ${unit.code}?`)) return;
    try {
      await pb.collection('item_units').delete(unit.id);
      setUnits((prev) => prev.filter((u) => u.id !== unit.id));
    } catch (err: any) {
      setStatus({ type: 'error', text: err?.message || 'Could not delete pack tag.' });
    }
  };

  const inStockUnits = units.filter((u) => u.status !== 'consumed');

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Printer className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-bold text-slate-900 truncate">Print Labels: {item.name}</h2>
              <p className="text-xs text-slate-500">Brother QL-1110NWBC thermal QR labels</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* Label Size & Mode Switcher */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="inline-flex bg-slate-100 p-1 rounded-2xl border border-slate-200/80">
              <button
                type="button"
                onClick={() => setTab('shared')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition ${
                  tab === 'shared' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                Shared Item (Jars)
              </button>
              <button
                type="button"
                onClick={() => setTab('unique')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition ${
                  tab === 'unique' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <Tag className="h-3.5 w-3.5" />
                Unique Packs (Meat)
              </button>
            </div>

            <select
              value={labelSizeId}
              onChange={(e) => setLabelSizeId(e.target.value)}
              className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {LABEL_SIZES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          {status && (
            <div
              className={`p-3 rounded-2xl text-xs flex items-start gap-2 border ${
                status.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {status.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              )}
              <span>{status.text}</span>
            </div>
          )}

          {/* TAB 1: SHARED ITEM LABELS */}
          {tab === 'shared' && (
            <div className="space-y-4">
              {/* Live Label Preview */}
              <div className="p-4 rounded-2xl bg-slate-100 flex flex-col items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Preview ({currentSize.widthIn}&quot; × {currentSize.heightIn}&quot;)
                </span>
                <div className="bg-white border border-dashed border-slate-400 rounded-lg px-3 py-2 w-[260px] h-[118px] flex items-center gap-2.5 shadow-sm">
                  {sharedPreviewQr ? (
                    <img src={sharedPreviewQr} alt="QR preview" className="w-[88px] h-[88px] shrink-0" />
                  ) : (
                    <div className="w-[88px] h-[88px] bg-slate-100 rounded flex items-center justify-center shrink-0">
                      <QrCode className="h-8 w-8 text-slate-400" />
                    </div>
                  )}
                  <div className="min-w-0 leading-tight space-y-0.5">
                    <div className="font-extrabold text-sm text-slate-900 line-clamp-2">
                      {item.name}
                    </div>
                    {sharedNote && (
                      <div className="text-[11px] font-semibold text-slate-700 truncate">
                        {sharedNote}
                      </div>
                    )}
                    <div className="text-[10px] font-semibold text-slate-600">
                      Pkg {formatShortDate(sharedDatePacked)} · Exp {formatShortDate(sharedExpiresAt)}
                    </div>
                    <div className="text-[9px] font-mono text-slate-500 truncate">
                      {existingSharedCode || 'Auto-assigned on print'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Storage / Expiration Preset
                  </label>
                  <select
                    value={sharedPresetId}
                    onChange={(e) => applyPresetToShared(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {STORAGE_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Copies to Print
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={48}
                    value={sharedCopies}
                    onChange={(e) => setSharedCopies(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Date Canned / Packed
                  </label>
                  <input
                    type="date"
                    value={sharedDatePacked}
                    onChange={(e) => {
                      setSharedDatePacked(e.target.value);
                      applyPresetToShared(sharedPresetId, e.target.value);
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                    <CalendarClock className="h-3.5 w-3.5 text-emerald-600" />
                    Expiration / Best By
                  </label>
                  <input
                    type="date"
                    value={sharedExpiresAt}
                    onChange={(e) => setSharedExpiresAt(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Optional Batch Note (shown on label)
                </label>
                <input
                  type="text"
                  value={sharedNote}
                  onChange={(e) => setSharedNote(e.target.value)}
                  placeholder="e.g. Quart · Garden 2026"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <button
                type="button"
                onClick={handlePrintSharedLabels}
                disabled={working}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold text-sm transition cursor-pointer"
              >
                <Printer className="h-4 w-4" />
                {working ? 'Preparing Labels...' : `Print ${Math.max(1, sharedCopies)} Shared Label(s)`}
              </button>
            </div>
          )}

          {/* TAB 2: UNIQUE PACK TAGS */}
          {tab === 'unique' && (
            <div className="space-y-4">
              <form
                onSubmit={handleCreateAndPrintUnits}
                className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3"
              >
                <h3 className="text-sm font-bold text-slate-900">
                  Create &amp; Print Unique Pack Tag(s)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Freezer Storage Preset
                    </label>
                    <select
                      value={unitPresetId}
                      onChange={(e) => applyPresetToUnit(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    >
                      {STORAGE_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Weight (optional)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={unitWeight}
                        onChange={(e) => setUnitWeight(e.target.value)}
                        placeholder="e.g. 2.4"
                        className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Unit</label>
                      <select
                        value={unitWeightUnit}
                        onChange={(e) => setUnitWeightUnit(e.target.value as 'lb' | 'oz' | 'kg')}
                        className="w-full px-2 py-2 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      >
                        <option value="lb">lb</option>
                        <option value="oz">oz</option>
                        <option value="kg">kg</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Date Frozen / Packed
                    </label>
                    <input
                      type="date"
                      value={unitDatePacked}
                      onChange={(e) => {
                        setUnitDatePacked(e.target.value);
                        applyPresetToUnit(unitPresetId, e.target.value);
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                      <CalendarClock className="h-3.5 w-3.5 text-emerald-600" />
                      Freezer Expiration Date
                    </label>
                    <input
                      type="date"
                      value={unitExpiresAt}
                      onChange={(e) => setUnitExpiresAt(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Pack Note (optional)
                    </label>
                    <input
                      type="text"
                      value={unitNotes}
                      onChange={(e) => setUnitNotes(e.target.value)}
                      placeholder="e.g. Butcher 2-pack · Thick cut"
                      className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      # of Unique Tags
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={unitQtyToCreate}
                      onChange={(e) => setUnitQtyToCreate(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncStockOnCreate}
                    onChange={(e) => setSyncStockOnCreate(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  Automatically add created pack(s) to <strong>In Stock</strong> count
                </label>

                <button
                  type="submit"
                  disabled={creatingUnits}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold text-sm transition cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  {creatingUnits
                    ? 'Creating & Preparing Labels...'
                    : `Create & Print ${Math.max(1, unitQtyToCreate)} Unique Tag(s)`}
                </button>
              </form>

              {/* Existing packs list */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Tagged Packs ({inStockUnits.length} in freezer / {units.length} total)
                  </h4>
                  {inStockUnits.length > 0 && (
                    <button
                      type="button"
                      onClick={() => printUnitRecords(inStockUnits)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      Reprint In-Stock
                    </button>
                  )}
                </div>

                {loadingUnits ? (
                  <p className="text-xs text-slate-400 py-4 text-center">Loading packs...</p>
                ) : units.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">
                    No unique pack tags yet. Create your first butcher tag above.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {units.map((u) => {
                      const consumed = u.status === 'consumed';
                      return (
                        <div
                          key={u.id}
                          className={`p-3 rounded-2xl border flex items-center justify-between gap-2 ${
                            consumed
                              ? 'bg-slate-50 border-slate-200 opacity-60'
                              : 'bg-white border-slate-200/90'
                          }`}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-xs font-bold text-slate-900">
                                {u.code}
                              </span>
                              {u.weight ? (
                                <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                  {u.weight} {u.weight_unit || 'lb'}
                                </span>
                              ) : null}
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                  consumed
                                    ? 'bg-slate-200 text-slate-600'
                                    : 'bg-emerald-50 text-emerald-700'
                                }`}
                              >
                                {consumed ? 'Consumed' : 'In Freezer'}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 truncate">
                              {u.date_packed ? `Frozen ${formatShortDate(u.date_packed)}` : ''}
                              {u.expires_at ? ` · Exp ${formatShortDate(u.expires_at)}` : ''}
                              {u.notes ? ` · ${u.notes}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => printUnitRecords([u])}
                              title="Reprint label"
                              className="p-1.5 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                            >
                              <Printer className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleUnitStatus(u)}
                              title={consumed ? 'Restore to freezer' : 'Mark consumed'}
                              className="p-1.5 rounded-xl text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                            >
                              {consumed ? (
                                <RotateCcw className="h-3.5 w-3.5" />
                              ) : (
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteUnit(u)}
                              title="Delete tag"
                              className="p-1.5 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
