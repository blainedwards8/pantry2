import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  pb,
  PantryItemRecord,
  LocationRecord,
  ItemUnitRecord,
  StockEventRecord,
  getItemUpcs,
  formatShortDate,
} from '../lib/pb';
import {
  FileText,
  Download,
  ShoppingCart,
  CalendarClock,
  MapPin,
  Package,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Printer,
  TrendingDown,
} from 'lucide-react';

export type ReportType = 'low_stock' | 'usage' | 'expiring' | 'by_location' | 'full_inventory';
type UsagePeriod = '7' | '30' | '90' | '365' | 'all';

interface ReportsViewProps {
  items: PantryItemRecord[];
  locations: LocationRecord[];
}

function escapeHtml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function daysUntil(dateStr?: string): number | null {
  if (!dateStr) return null;
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return null;
  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const esc = (val: string | number) => {
    const str = String(val ?? '');
    if (/[",\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
  };
  const csv = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function openPrintablePdfReport(options: {
  title: string;
  subtitle: string;
  summary: { label: string; value: string | number }[];
  headers: string[];
  rows: string[][];
}) {
  const win = window.open('', '_blank', 'width=900,height=720');
  if (!win) {
    alert('Pop-up blocked! Please allow pop-ups for this site to download the PDF report.');
    return;
  }

  const generated = new Date().toLocaleString();
  const summaryHtml = options.summary
    .map(
      (s) => `
      <div class="stat">
        <div class="stat-label">${escapeHtml(s.label)}</div>
        <div class="stat-value">${escapeHtml(String(s.value))}</div>
      </div>`
    )
    .join('');

  const headHtml = options.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
  const bodyHtml =
    options.rows.length > 0
      ? options.rows
          .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`)
          .join('')
      : `<tr><td colspan="${options.headers.length}" class="empty">No matching records.</td></tr>`;

  win.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(options.title)}</title>
  <style>
    @page { size: letter; margin: 0.55in; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 0;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #059669;
      padding-bottom: 12px;
      margin-bottom: 16px;
    }
    h1 { font-size: 20pt; margin: 0 0 4px; color: #0f172a; }
    .sub { font-size: 10pt; color: #475569; margin: 0; }
    .meta { text-align: right; font-size: 9pt; color: #64748b; }
    .stats { display: flex; gap: 10px; margin-bottom: 16px; flex-wrap: wrap; }
    .stat {
      flex: 1;
      min-width: 110px;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 8px 12px;
      background: #f8fafc;
    }
    .stat-label { font-size: 8pt; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; font-weight: 700; }
    .stat-value { font-size: 16pt; font-weight: 800; color: #0f172a; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
    th {
      text-align: left;
      background: #0f172a;
      color: #fff;
      padding: 7px 9px;
      font-size: 8.5pt;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    td { padding: 6px 9px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    tr:nth-child(even) td { background: #f8fafc; }
    tr { page-break-inside: avoid; }
    .badge {
      display: inline-block;
      padding: 2px 6px;
      border-radius: 999px;
      font-size: 8pt;
      font-weight: 700;
    }
    .badge-red { background: #fee2e2; color: #991b1b; }
    .badge-amber { background: #fef3c7; color: #92400e; }
    .badge-green { background: #d1fae5; color: #065f46; }
    .checkbox {
      display: inline-block;
      width: 12px;
      height: 12px;
      border: 1.5px solid #475569;
      border-radius: 3px;
    }
    .empty { text-align: center; padding: 24px; color: #64748b; }
    .footer {
      margin-top: 18px;
      font-size: 8pt;
      color: #94a3b8;
      text-align: center;
    }
    @media screen {
      body { padding: 24px; max-width: 860px; margin: 0 auto; }
      .print-bar {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        margin-bottom: 16px;
      }
      .print-bar button {
        padding: 8px 14px;
        border: 0;
        border-radius: 8px;
        background: #059669;
        color: #fff;
        font-weight: 700;
        cursor: pointer;
      }
    }
    @media print { .print-bar { display: none; } }
  </style>
</head>
<body>
  <div class="print-bar">
    <button onclick="window.print()">Save as PDF / Print</button>
  </div>
  <div class="header">
    <div>
      <h1>${escapeHtml(options.title)}</h1>
      <p class="sub">${escapeHtml(options.subtitle)}</p>
    </div>
    <div class="meta">
      <div><strong>PantryKeeper</strong></div>
      <div>Generated: ${escapeHtml(generated)}</div>
    </div>
  </div>
  <div class="stats">${summaryHtml}</div>
  <table>
    <thead><tr>${headHtml}</tr></thead>
    <tbody>${bodyHtml}</tbody>
  </table>
  <div class="footer">Tip: Choose &ldquo;Save as PDF&rdquo; as the destination in the print dialog to download this report.</div>
  <script>
    window.addEventListener('load', function() {
      setTimeout(function() { window.print(); }, 250);
    });
  </script>
</body>
</html>`);
  win.document.close();
}

export const ReportsView: React.FC<ReportsViewProps> = ({ items, locations }) => {
  const [reportType, setReportType] = useState<ReportType>('low_stock');
  const [units, setUnits] = useState<ItemUnitRecord[]>([]);
  const [loadingUnits, setLoadingUnits] = useState(false);
  const [stockEvents, setStockEvents] = useState<StockEventRecord[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [usagePeriod, setUsagePeriod] = useState<UsagePeriod>('30');

  const locationMap = useMemo(() => {
    const map = new Map<string, string>();
    locations.forEach((l) => map.set(l.id, l.name));
    return map;
  }, [locations]);

  const itemMap = useMemo(() => {
    const map = new Map<string, PantryItemRecord>();
    items.forEach((i) => map.set(i.id, i));
    return map;
  }, [items]);

  const loadUnits = useCallback(async () => {
    setLoadingUnits(true);
    try {
      const records = await pb.collection('item_units').getFullList<ItemUnitRecord>({
        sort: 'expires_at',
      });
      setUnits(records);
    } catch {
      setUnits([]);
    } finally {
      setLoadingUnits(false);
    }
  }, []);

  const loadEvents = useCallback(async () => {
    setLoadingEvents(true);
    try {
      const records = await pb.collection('stock_events').getFullList<StockEventRecord>({
        sort: '-created',
      });
      setStockEvents(records);
    } catch {
      setStockEvents([]);
    } finally {
      setLoadingEvents(false);
    }
  }, []);

  useEffect(() => {
    loadUnits();
    loadEvents();
  }, [loadUnits, loadEvents]);

  const lowStockItems = useMemo(() => {
    return items
      .filter((i) => Number(i.in_stock ?? 0) < Math.max(1, Number(i.target_amount ?? 1)))
      .sort((a, b) => {
        const aOut = Number(a.in_stock ?? 0) <= 0 ? 0 : 1;
        const bOut = Number(b.in_stock ?? 0) <= 0 ? 0 : 1;
        if (aOut !== bOut) return aOut - bOut;
        return a.name.localeCompare(b.name);
      });
  }, [items]);

  const outOfStockCount = useMemo(
    () => lowStockItems.filter((i) => Number(i.in_stock ?? 0) <= 0).length,
    [lowStockItems]
  );

  const totalUnitsToBuy = useMemo(
    () =>
      lowStockItems.reduce((sum, i) => {
        const target = Math.max(1, Number(i.target_amount ?? 1));
        const stock = Number(i.in_stock ?? 0);
        return sum + Math.max(0, target - stock);
      }, 0),
    [lowStockItems]
  );

  const activeUnitsSorted = useMemo(() => {
    return units
      .filter((u) => u.status !== 'consumed')
      .sort((a, b) => {
        const aDate = a.expires_at || '9999-12-31';
        const bDate = b.expires_at || '9999-12-31';
        return aDate.localeCompare(bDate);
      });
  }, [units]);

  const expiredUnitsCount = useMemo(
    () => activeUnitsSorted.filter((u) => (daysUntil(u.expires_at) ?? 999) < 0).length,
    [activeUnitsSorted]
  );

  const expiringSoonCount = useMemo(
    () =>
      activeUnitsSorted.filter((u) => {
        const d = daysUntil(u.expires_at);
        return d !== null && d >= 0 && d <= 30;
      }).length,
    [activeUnitsSorted]
  );

  const locationSummary = useMemo(() => {
    const groups = new Map<
      string,
      { name: string; itemCount: number; totalStock: number; lowCount: number }
    >();
    locations.forEach((loc) => {
      groups.set(loc.id, { name: loc.name, itemCount: 0, totalStock: 0, lowCount: 0 });
    });
    const unassigned = { name: 'Unassigned', itemCount: 0, totalStock: 0, lowCount: 0 };

    items.forEach((item) => {
      const bucket = (item.location && groups.get(item.location)) || unassigned;
      bucket.itemCount += 1;
      bucket.totalStock += Number(item.in_stock ?? 0);
      if (Number(item.in_stock ?? 0) < Math.max(1, Number(item.target_amount ?? 1))) {
        bucket.lowCount += 1;
      }
    });

    const result = Array.from(groups.values());
    if (unassigned.itemCount > 0) result.push(unassigned);
    return result;
  }, [items, locations]);

  const sortedAllItems = useMemo(
    () => [...items].sort((a, b) => a.name.localeCompare(b.name)),
    [items]
  );

  // Usage analysis calculations for the selected time window
  const usageStats = useMemo(() => {
    const days = usagePeriod === 'all' ? null : Number(usagePeriod);
    const cutoffMs = days ? Date.now() - days * 24 * 60 * 60 * 1000 : 0;
    const filtered = stockEvents.filter((evt) => {
      if (!cutoffMs) return true;
      const ts = Date.parse(evt.created);
      return !Number.isNaN(ts) && ts >= cutoffMs;
    });

    // Effective span in days for rate calculations
    let spanDays = days || 30;
    if (!days && filtered.length > 0) {
      const oldest = filtered.reduce((min, e) => {
        const ts = Date.parse(e.created);
        return !Number.isNaN(ts) && ts < min ? ts : min;
      }, Date.now());
      spanDays = Math.max(1, (Date.now() - oldest) / (1000 * 60 * 60 * 24));
    }

    const byItem = new Map<
      string,
      {
        itemId: string;
        name: string;
        used: number;
        added: number;
        currentStock: number;
        unit: string;
      }
    >();

    let totalRemoved = 0;
    let totalAdded = 0;

    filtered.forEach((evt) => {
      // Inventory corrections (physical recounts) are excluded from usage analysis
      if (evt.source === 'adjustment') return;

      const current = itemMap.get(evt.item);
      const entry = byItem.get(evt.item) || {
        itemId: evt.item,
        name: current?.name || evt.item_name || 'Deleted Item',
        used: 0,
        added: 0,
        currentStock: current ? Number(current.in_stock ?? 0) : 0,
        unit: current?.unit || 'pcs',
      };
      if (evt.delta < 0) {
        const amt = Math.abs(evt.delta);
        entry.used += amt;
        totalRemoved += amt;
      } else if (evt.delta > 0) {
        entry.added += evt.delta;
        totalAdded += evt.delta;
      }
      byItem.set(evt.item, entry);
    });

    const rows = Array.from(byItem.values())
      .map((r) => {
        const perDay = r.used / spanDays;
        const perWeek = perDay * 7;
        const perMonth = perDay * 30;
        const daysLeft = perDay > 0 ? Math.floor(r.currentStock / perDay) : null;
        return { ...r, perWeek, perMonth, daysLeft };
      })
      .sort((a, b) => b.used - a.used || b.added - a.added);

    const topItem = rows.find((r) => r.used > 0) || null;
    return { filtered, rows, totalRemoved, totalAdded, topItem, spanDays };
  }, [stockEvents, usagePeriod, itemMap]);

  const usagePeriodLabel =
    usagePeriod === 'all' ? 'All Time' : `Last ${usagePeriod} Days`;

  const handleDownloadPdf = () => {
    if (reportType === 'low_stock') {
      openPrintablePdfReport({
        title: 'Low Stock & Shopping List',
        subtitle: 'Items currently below target quantity',
        summary: [
          { label: 'Low Stock Items', value: lowStockItems.length },
          { label: 'Out of Stock', value: outOfStockCount },
          { label: 'Total Qty to Buy', value: totalUnitsToBuy },
        ],
        headers: ['Done', 'Item', 'Location', 'In Stock', 'Target', 'Buy Qty', 'Status'],
        rows: lowStockItems.map((i) => {
          const stock = Number(i.in_stock ?? 0);
          const target = Math.max(1, Number(i.target_amount ?? 1));
          const buy = Math.max(0, target - stock);
          const unit = i.unit || 'pcs';
          const status =
            stock <= 0
              ? '<span class="badge badge-red">Out of Stock</span>'
              : '<span class="badge badge-amber">Low</span>';
          return [
            '<span class="checkbox"></span>',
            `<strong>${escapeHtml(i.name)}</strong>`,
            escapeHtml((i.location && locationMap.get(i.location)) || 'Unassigned'),
            `${stock} ${escapeHtml(unit)}`,
            `${target} ${escapeHtml(unit)}`,
            `<strong>${buy} ${escapeHtml(unit)}</strong>`,
            status,
          ];
        }),
      });
    } else if (reportType === 'usage') {
      openPrintablePdfReport({
        title: `Inventory Usage Analysis (${usagePeriodLabel})`,
        subtitle: 'Stock removed vs. added, consumption rate, and estimated days remaining',
        summary: [
          { label: 'Total Removed', value: usageStats.totalRemoved },
          { label: 'Total Added', value: usageStats.totalAdded },
          { label: 'Net Change', value: usageStats.totalAdded - usageStats.totalRemoved },
          { label: 'Most Used', value: usageStats.topItem ? usageStats.topItem.name : '—' },
        ],
        headers: ['Item', 'Used', 'Added', 'Avg / Week', 'Avg / Month', 'In Stock', 'Est. Days Left'],
        rows: usageStats.rows.map((r) => [
          `<strong>${escapeHtml(r.name)}</strong>`,
          `<strong>${r.used}</strong> ${escapeHtml(r.unit)}`,
          `${r.added} ${escapeHtml(r.unit)}`,
          r.perWeek.toFixed(1),
          r.perMonth.toFixed(1),
          `${r.currentStock} ${escapeHtml(r.unit)}`,
          r.daysLeft !== null
            ? r.daysLeft <= 14
              ? `<span class="badge badge-amber">${r.daysLeft}d</span>`
              : `${r.daysLeft}d`
            : '—',
        ]),
      });
    } else if (reportType === 'expiring') {
      openPrintablePdfReport({
        title: 'Freezer & Tagged Pack Expiration Report',
        subtitle: 'Unique QR-tagged packs sorted by soonest expiration date',
        summary: [
          { label: 'Tagged Packs', value: activeUnitsSorted.length },
          { label: 'Expired', value: expiredUnitsCount },
          { label: 'Expiring ≤ 30d', value: expiringSoonCount },
        ],
        headers: ['Item', 'Tag Code', 'Weight', 'Frozen Date', 'Expires', 'Status'],
        rows: activeUnitsSorted.map((u) => {
          const parent = itemMap.get(u.item);
          const d = daysUntil(u.expires_at);
          let badge = '<span class="badge badge-green">Good</span>';
          if (d !== null && d < 0) badge = '<span class="badge badge-red">Expired</span>';
          else if (d !== null && d <= 30)
            badge = `<span class="badge badge-amber">${d}d left</span>`;
          else if (d !== null) badge = `<span class="badge badge-green">${d}d left</span>`;

          return [
            `<strong>${escapeHtml(parent?.name || u.label || 'Unknown')}</strong>`,
            `<code>${escapeHtml(u.code)}</code>`,
            u.weight && u.weight > 0 ? `${u.weight} ${escapeHtml(u.weight_unit || 'lb')}` : '—',
            escapeHtml(formatShortDate(u.date_packed) || '—'),
            escapeHtml(formatShortDate(u.expires_at) || '—'),
            badge,
          ];
        }),
      });
    } else if (reportType === 'by_location') {
      openPrintablePdfReport({
        title: 'Inventory Summary by Location',
        subtitle: 'Stock counts and low-stock items across all storage locations',
        summary: [
          { label: 'Locations', value: locationSummary.length },
          { label: 'Total Products', value: items.length },
          {
            label: 'Total Units',
            value: items.reduce((s, i) => s + Number(i.in_stock ?? 0), 0),
          },
        ],
        headers: ['Location', 'Products', 'Total Stock Units', 'Low Stock Items'],
        rows: locationSummary.map((g) => [
          `<strong>${escapeHtml(g.name)}</strong>`,
          String(g.itemCount),
          String(g.totalStock),
          g.lowCount > 0
            ? `<span class="badge badge-amber">${g.lowCount} low</span>`
            : '<span class="badge badge-green">All OK</span>',
        ]),
      });
    } else {
      openPrintablePdfReport({
        title: 'Full Master Pantry Inventory',
        subtitle: 'Complete list of all tracked pantry and freezer products',
        summary: [
          { label: 'Total Products', value: sortedAllItems.length },
          {
            label: 'Total Stock Units',
            value: sortedAllItems.reduce((s, i) => s + Number(i.in_stock ?? 0), 0),
          },
          { label: 'Low / Out', value: lowStockItems.length },
        ],
        headers: ['Item', 'Location', 'In Stock', 'Target', 'UPC / QR Codes', 'Status'],
        rows: sortedAllItems.map((i) => {
          const stock = Number(i.in_stock ?? 0);
          const target = Math.max(1, Number(i.target_amount ?? 1));
          const unit = i.unit || 'pcs';
          const codes = getItemUpcs(i).join(', ') || '—';
          const status =
            stock <= 0
              ? '<span class="badge badge-red">Out</span>'
              : stock < target
              ? '<span class="badge badge-amber">Low</span>'
              : '<span class="badge badge-green">OK</span>';
          return [
            `<strong>${escapeHtml(i.name)}</strong>`,
            escapeHtml((i.location && locationMap.get(i.location)) || 'Unassigned'),
            `${stock} ${escapeHtml(unit)}`,
            `${target} ${escapeHtml(unit)}`,
            escapeHtml(codes),
            status,
          ];
        }),
      });
    }
  };

  const handleDownloadCsv = () => {
    const today = new Date().toISOString().slice(0, 10);
    if (reportType === 'low_stock') {
      downloadCsv(
        `pantry-low-stock-${today}.csv`,
        ['Item', 'Location', 'In Stock', 'Target', 'Buy Qty', 'Unit', 'Status'],
        lowStockItems.map((i) => {
          const stock = Number(i.in_stock ?? 0);
          const target = Math.max(1, Number(i.target_amount ?? 1));
          return [
            i.name,
            (i.location && locationMap.get(i.location)) || 'Unassigned',
            stock,
            target,
            Math.max(0, target - stock),
            i.unit || 'pcs',
            stock <= 0 ? 'Out of Stock' : 'Low',
          ];
        })
      );
    } else if (reportType === 'usage') {
      downloadCsv(
        `pantry-usage-${usagePeriod === 'all' ? 'all-time' : `${usagePeriod}d`}-${today}.csv`,
        ['Item', 'Used', 'Added', 'Unit', 'Avg / Week', 'Avg / Month', 'In Stock', 'Est. Days Left'],
        usageStats.rows.map((r) => [
          r.name,
          r.used,
          r.added,
          r.unit,
          r.perWeek.toFixed(2),
          r.perMonth.toFixed(2),
          r.currentStock,
          r.daysLeft !== null ? r.daysLeft : '',
        ])
      );
    } else if (reportType === 'expiring') {
      downloadCsv(
        `pantry-expiring-packs-${today}.csv`,
        ['Item', 'Tag Code', 'Weight', 'Weight Unit', 'Date Frozen', 'Expires At', 'Notes'],
        activeUnitsSorted.map((u) => [
          itemMap.get(u.item)?.name || u.label || 'Unknown',
          u.code,
          u.weight || '',
          u.weight_unit || 'lb',
          u.date_packed || '',
          u.expires_at || '',
          u.notes || '',
        ])
      );
    } else if (reportType === 'by_location') {
      downloadCsv(
        `pantry-by-location-${today}.csv`,
        ['Location', 'Products', 'Total Stock Units', 'Low Stock Items'],
        locationSummary.map((g) => [g.name, g.itemCount, g.totalStock, g.lowCount])
      );
    } else {
      downloadCsv(
        `pantry-full-inventory-${today}.csv`,
        ['Item', 'Category', 'Location', 'In Stock', 'Target', 'Unit', 'UPC / QR Codes'],
        sortedAllItems.map((i) => [
          i.name,
          i.category || '',
          (i.location && locationMap.get(i.location)) || 'Unassigned',
          Number(i.in_stock ?? 0),
          Math.max(1, Number(i.target_amount ?? 1)),
          i.unit || 'pcs',
          getItemUpcs(i).join(' | '),
        ])
      );
    }
  };

  const reportTabs: { id: ReportType; label: string; icon: React.ReactNode }[] = [
    { id: 'low_stock', label: 'Low Stock', icon: <ShoppingCart className="h-4 w-4" /> },
    { id: 'usage', label: 'Usage Analysis', icon: <TrendingDown className="h-4 w-4" /> },
    { id: 'expiring', label: 'Expiring Packs', icon: <CalendarClock className="h-4 w-4" /> },
    { id: 'by_location', label: 'By Location', icon: <MapPin className="h-4 w-4" /> },
    { id: 'full_inventory', label: 'Master Inventory', icon: <Package className="h-4 w-4" /> },
  ];

  return (
    <section className="space-y-5">
      {/* Header + Actions */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-slate-900 text-white flex items-center justify-center shrink-0">
            <FileText className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">Reports &amp; Exports</h2>
            <p className="text-xs text-slate-500">
              View live reports on screen and download as PDF or CSV
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition cursor-pointer"
          >
            <Download className="h-4 w-4" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleDownloadPdf}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-2xs transition cursor-pointer"
          >
            <Printer className="h-4 w-4" />
            Download PDF
          </button>
        </div>
      </div>

      {/* Report Selector Tabs */}
      <div className="flex flex-wrap gap-2">
        {reportTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setReportType(t.id)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl text-xs font-bold border transition cursor-pointer ${
              reportType === t.id
                ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {/* LOW STOCK REPORT */}
      {reportType === 'low_stock' && (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Low Stock
              </p>
              <p className="text-2xl font-extrabold text-amber-600 mt-1">{lowStockItems.length}</p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Out of Stock
              </p>
              <p className="text-2xl font-extrabold text-rose-600 mt-1">{outOfStockCount}</p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Total to Buy
              </p>
              <p className="text-2xl font-extrabold text-slate-900 mt-1">{totalUnitsToBuy}</p>
            </div>
          </div>

          <div className="bg-white rounded-3xl border border-slate-200/80 overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Item</th>
                    <th className="px-4 py-3">Location</th>
                    <th className="px-4 py-3">In Stock</th>
                    <th className="px-4 py-3">Target</th>
                    <th className="px-4 py-3">Buy Qty</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lowStockItems.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-400">
                        <CheckCircle2 className="h-6 w-6 text-emerald-500 mx-auto mb-2" />
                        Everything is stocked at or above target!
                      </td>
                    </tr>
                  ) : (
                    lowStockItems.map((i) => {
                      const stock = Number(i.in_stock ?? 0);
                      const target = Math.max(1, Number(i.target_amount ?? 1));
                      const buy = Math.max(0, target - stock);
                      const unit = i.unit || 'pcs';
                      return (
                        <tr key={i.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 font-semibold text-slate-900">{i.name}</td>
                          <td className="px-4 py-3 text-slate-600">
                            {(i.location && locationMap.get(i.location)) || 'Unassigned'}
                          </td>
                          <td className="px-4 py-3 text-slate-700">
                            {stock} {unit}
                          </td>
                          <td className="px-4 py-3 text-slate-700">
                            {target} {unit}
                          </td>
                          <td className="px-4 py-3 font-bold text-slate-900">
                            {buy} {unit}
                          </td>
                          <td className="px-4 py-3">
                            {stock <= 0 ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                <AlertTriangle className="h-3 w-3" /> Out
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                Low
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* USAGE ANALYSIS REPORT */}
      {reportType === 'usage' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex bg-slate-100 p-1 rounded-2xl border border-slate-200/80">
              {(
                [
                  { id: '7', label: '7d' },
                  { id: '30', label: '30d' },
                  { id: '90', label: '90d' },
                  { id: '365', label: '1 yr' },
                  { id: 'all', label: 'All' },
                ] as { id: UsagePeriod; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setUsagePeriod(opt.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                    usagePeriod === opt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={loadEvents}
              disabled={loadingEvents}
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingEvents ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Total Removed
              </p>
              <p className="text-2xl font-extrabold text-rose-600 mt-1">
                {usageStats.totalRemoved}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Total Added
              </p>
              <p className="text-2xl font-extrabold text-emerald-600 mt-1">
                {usageStats.totalAdded}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Net Change
              </p>
              <p className="text-2xl font-extrabold text-slate-900 mt-1">
                {usageStats.totalAdded - usageStats.totalRemoved > 0 ? '+' : ''}
                {usageStats.totalAdded - usageStats.totalRemoved}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Most Used ({usagePeriodLabel})
              </p>
              <p className="text-sm font-extrabold text-slate-900 mt-2 truncate">
                {usageStats.topItem
                  ? `${usageStats.topItem.name} (${usageStats.topItem.used})`
                  : '—'}
              </p>
            </div>
          </div>

          <div className="bg-white rounded-3xl border border-slate-200/80 overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Item</th>
                    <th className="px-4 py-3">Used</th>
                    <th className="px-4 py-3">Added</th>
                    <th className="px-4 py-3">Avg / Week</th>
                    <th className="px-4 py-3">Avg / Month</th>
                    <th className="px-4 py-3">In Stock</th>
                    <th className="px-4 py-3">Est. Days Left</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {usageStats.rows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-xs text-slate-400">
                        No stock movements recorded in this period yet. Remove or add items via
                        buttons, camera scan, or ESP32 scanner to start tracking usage!
                      </td>
                    </tr>
                  ) : (
                    usageStats.rows.map((r) => (
                      <tr key={r.itemId} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-semibold text-slate-900">{r.name}</td>
                        <td className="px-4 py-3 font-bold text-rose-600">
                          {r.used} {r.unit}
                        </td>
                        <td className="px-4 py-3 text-emerald-700 font-semibold">
                          {r.added} {r.unit}
                        </td>
                        <td className="px-4 py-3 text-slate-700">{r.perWeek.toFixed(1)}</td>
                        <td className="px-4 py-3 text-slate-700">{r.perMonth.toFixed(1)}</td>
                        <td className="px-4 py-3 text-slate-700">
                          {r.currentStock} {r.unit}
                        </td>
                        <td className="px-4 py-3">
                          {r.daysLeft === null ? (
                            <span className="text-slate-400">—</span>
                          ) : r.daysLeft <= 14 ? (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                              {r.daysLeft}d left
                            </span>
                          ) : (
                            <span className="text-slate-700 font-medium">{r.daysLeft}d</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {usageStats.filtered.length > 0 && (
            <div className="bg-white rounded-3xl border border-slate-200/80 p-4 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Recent Stock Activity
              </h4>
              <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                {usageStats.filtered.slice(0, 20).map((evt) => (
                  <div
                    key={evt.id}
                    className="py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`px-1.5 py-0.5 rounded font-bold shrink-0 ${
                          evt.source === 'adjustment'
                            ? 'bg-sky-50 text-sky-700'
                            : evt.delta > 0
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {evt.delta > 0 ? `+${evt.delta}` : evt.delta}
                      </span>
                      <span className="font-semibold text-slate-900 truncate">
                        {itemMap.get(evt.item)?.name || evt.item_name || 'Item'}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                          evt.source === 'adjustment'
                            ? 'bg-sky-100 text-sky-700'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {evt.source === 'adjustment' ? 'count fix' : evt.source || 'manual'}
                      </span>
                    </div>
                    <span className="text-slate-400 shrink-0">
                      {new Date(evt.created).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* EXPIRING PACKS REPORT */}
      {reportType === 'expiring' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="grid grid-cols-3 gap-3 flex-1">
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Tagged Packs
                </p>
                <p className="text-2xl font-extrabold text-slate-900 mt-1">
                  {activeUnitsSorted.length}
                </p>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Expired
                </p>
                <p className="text-2xl font-extrabold text-rose-600 mt-1">{expiredUnitsCount}</p>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Expiring ≤ 30d
                </p>
                <p className="text-2xl font-extrabold text-amber-600 mt-1">{expiringSoonCount}</p>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-3xl border border-slate-200/80 overflow-hidden shadow-2xs">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Freezer &amp; Unique Pack Tags
              </span>
              <button
                type="button"
                onClick={loadUnits}
                disabled={loadingUnits}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <RefreshCw className={`h-3 w-3 ${loadingUnits ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50/70 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Item</th>
                    <th className="px-4 py-3">Tag Code</th>
                    <th className="px-4 py-3">Weight</th>
                    <th className="px-4 py-3">Frozen</th>
                    <th className="px-4 py-3">Expires</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeUnitsSorted.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-400">
                        No unique pack tags in stock yet. Print butcher pack tags from any item card.
                      </td>
                    </tr>
                  ) : (
                    activeUnitsSorted.map((u) => {
                      const d = daysUntil(u.expires_at);
                      return (
                        <tr key={u.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 font-semibold text-slate-900">
                            {itemMap.get(u.item)?.name || u.label || 'Unknown'}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-600">{u.code}</td>
                          <td className="px-4 py-3 text-slate-600">
                            {u.weight && u.weight > 0 ? `${u.weight} ${u.weight_unit || 'lb'}` : '—'}
                          </td>
                          <td className="px-4 py-3 text-slate-600">
                            {formatShortDate(u.date_packed) || '—'}
                          </td>
                          <td className="px-4 py-3 text-slate-700 font-medium">
                            {formatShortDate(u.expires_at) || '—'}
                          </td>
                          <td className="px-4 py-3">
                            {d !== null && d < 0 ? (
                              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                Expired
                              </span>
                            ) : d !== null && d <= 30 ? (
                              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                {d}d left
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                {d !== null ? `${d}d left` : 'Good'}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* BY LOCATION REPORT */}
      {reportType === 'by_location' && (
        <div className="bg-white rounded-3xl border border-slate-200/80 overflow-hidden shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Products</th>
                  <th className="px-4 py-3">Total Stock Units</th>
                  <th className="px-4 py-3">Low Stock Items</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {locationSummary.map((g) => (
                  <tr key={g.name} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-semibold text-slate-900">{g.name}</td>
                    <td className="px-4 py-3 text-slate-700">{g.itemCount}</td>
                    <td className="px-4 py-3 text-slate-700">{g.totalStock}</td>
                    <td className="px-4 py-3">
                      {g.lowCount > 0 ? (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                          {g.lowCount} low
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          All OK
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* FULL MASTER INVENTORY */}
      {reportType === 'full_inventory' && (
        <div className="bg-white rounded-3xl border border-slate-200/80 overflow-hidden shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Item</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">In Stock</th>
                  <th className="px-4 py-3">Target</th>
                  <th className="px-4 py-3">UPC / QR Codes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedAllItems.map((i) => {
                  const unit = i.unit || 'pcs';
                  return (
                    <tr key={i.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-semibold text-slate-900">{i.name}</td>
                      <td className="px-4 py-3 text-slate-600">
                        {(i.location && locationMap.get(i.location)) || 'Unassigned'}
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {Number(i.in_stock ?? 0)} {unit}
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {Math.max(1, Number(i.target_amount ?? 1))} {unit}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-500">
                        {getItemUpcs(i).join(', ') || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};
