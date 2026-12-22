import PocketBase from 'pocketbase';

// When running in Vite dev server (port 5173), connect to PocketBase on port 8090.
// When served directly from PocketBase pb_public (any port: 8090, 8095, 443, etc.),
// always use window.location.origin.
const defaultPbUrl =
  typeof window !== 'undefined' && window.location.port !== '5173'
    ? window.location.origin
    : `http://${typeof window !== 'undefined' ? window.location.hostname : '127.0.0.1'}:8090`;

export const pb = new PocketBase(import.meta.env.VITE_PB_URL || defaultPbUrl);
pb.autoCancellation(false);

export interface LocationRecord {
  id: string;
  name: string;
  description?: string;
  color?: string;
  user: string;
  created: string;
  updated: string;
}

export interface PantryItemRecord {
  id: string;
  name: string;
  category?: string;
  unit?: string;
  target_amount: number;
  in_stock: number;
  location?: string;
  notes?: string;
  upcs?: string[] | null;
  user: string;
  created: string;
  updated: string;
  expand?: {
    location?: LocationRecord;
  };
}

export interface ScannerRecord {
  id: string;
  name: string;
  token: string;
  default_action?: 'remove' | 'add';
  bt_name?: string;
  last_seen?: string;
  last_upc?: string;
  last_item_name?: string;
  user: string;
  created: string;
  updated: string;
}

export interface ItemUnitRecord {
  id: string;
  item: string;
  code: string;
  label?: string;
  weight?: number;
  weight_unit?: string;
  date_packed?: string;
  expires_at?: string;
  status?: 'in_stock' | 'consumed';
  consumed_at?: string;
  notes?: string;
  user: string;
  created: string;
  updated: string;
  expand?: {
    item?: PantryItemRecord;
  };
}

export interface StockEventRecord {
  id: string;
  item: string;
  item_name?: string;
  action: 'add' | 'remove';
  amount: number;
  delta: number;
  previous_stock?: number;
  new_stock?: number;
  source?: string;
  unit_code?: string;
  user: string;
  created: string;
  updated: string;
}

export async function recordStockEvent(params: {
  item: PantryItemRecord;
  previousStock: number;
  newStock: number;
  source?: string;
  unitCode?: string;
}): Promise<void> {
  const userId = pb.authStore.record?.id;
  const delta = params.newStock - params.previousStock;
  if (!userId || delta === 0) return;

  try {
    await pb.collection('stock_events').create({
      item: params.item.id,
      item_name: params.item.name,
      action: delta > 0 ? 'add' : 'remove',
      amount: Math.abs(delta),
      delta,
      previous_stock: params.previousStock,
      new_stock: params.newStock,
      source: params.source || 'manual',
      unit_code: params.unitCode || '',
      user: userId,
    });
  } catch {
    // Non-fatal if stock_events migration hasn't been applied yet
  }
}

export interface StoragePreset {
  id: string;
  label: string;
  months: number;
  group: 'freezer' | 'pantry';
}

export const STORAGE_PRESETS: StoragePreset[] = [
  { id: 'beef_steaks', label: 'Beef steaks / roasts (Freezer · 12 mo)', months: 12, group: 'freezer' },
  { id: 'beef_ground', label: 'Ground beef (Freezer · 4 mo)', months: 4, group: 'freezer' },
  { id: 'pork_cuts', label: 'Pork chops / roasts (Freezer · 6 mo)', months: 6, group: 'freezer' },
  { id: 'pork_bacon', label: 'Bacon / sausage (Freezer · 2 mo)', months: 2, group: 'freezer' },
  { id: 'poultry_whole', label: 'Chicken / turkey whole (Freezer · 12 mo)', months: 12, group: 'freezer' },
  { id: 'poultry_pieces', label: 'Chicken pieces (Freezer · 9 mo)', months: 9, group: 'freezer' },
  { id: 'seafood', label: 'Fish / seafood (Freezer · 6 mo)', months: 6, group: 'freezer' },
  { id: 'veggies_fruit', label: 'Frozen fruit / veggies (Freezer · 10 mo)', months: 10, group: 'freezer' },
  { id: 'canned_home', label: 'Home-canned jars (Pantry · 12 mo)', months: 12, group: 'pantry' },
  { id: 'canned_acid', label: 'Canned tomatoes / peaches (Pantry · 18 mo)', months: 18, group: 'pantry' },
  { id: 'freezer_short', label: 'General freezer short (3 mo)', months: 3, group: 'freezer' },
  { id: 'freezer_long', label: 'General freezer long (12 mo)', months: 12, group: 'freezer' },
];

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addMonthsToDate(dateStr: string, months: number): string {
  if (!dateStr) return '';
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return '';
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  dt.setMonth(dt.getMonth() + months);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatShortDate(dateStr?: string): string {
  if (!dateStr) return '';
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return dateStr;
  return `${parts[1]}/${parts[2]}/${String(parts[0]).slice(-2)}`;
}

export function guessStoragePresetId(itemName?: string): string {
  const lower = (itemName || '').toLowerCase();
  if (/steak|ribeye|sirloin|roast|brisket|beef/.test(lower)) {
    return /ground|hamburger|burger/.test(lower) ? 'beef_ground' : 'beef_steaks';
  }
  if (/bacon|sausage/.test(lower)) return 'pork_bacon';
  if (/pork|chop|ham|tenderloin/.test(lower)) return 'pork_cuts';
  if (/chicken|turkey|poultry/.test(lower)) {
    return /whole/.test(lower) ? 'poultry_whole' : 'poultry_pieces';
  }
  if (/fish|salmon|shrimp|cod|trout/.test(lower)) return 'seafood';
  if (/peach|tomato|jar|can|jam|sauce|salsa|pickle/.test(lower)) return 'canned_acid';
  return 'beef_steaks';
}

export function generateShortCode(prefix: 'UNIT' | 'PANTRY'): string {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let suffix = '';
  const bytes = new Uint8Array(6);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < bytes.length; i++) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  return `${prefix}:${suffix}`;
}

export function normalizeUpc(raw: string): string {
  return raw.trim().replace(/\s+/g, '');
}

export function getItemUpcs(item?: PantryItemRecord | null): string[] {
  if (!item || !item.upcs) return [];
  if (Array.isArray(item.upcs)) {
    return item.upcs.map((u) => String(u).trim()).filter(Boolean);
  }
  return [];
}

export function findItemByUpc(
  items: PantryItemRecord[],
  scannedCode: string
): PantryItemRecord | undefined {
  const clean = normalizeUpc(scannedCode);
  if (!clean) return undefined;

  // Match exact or leading-zero normalized (UPC-A 12 digits vs EAN-13 with leading 0)
  const cleanNoLeadingZero = clean.replace(/^0+/, '');

  return items.find((item) => {
    const upcs = getItemUpcs(item);
    return upcs.some((u) => {
      const normU = normalizeUpc(u);
      const normUNoLeadingZero = normU.replace(/^0+/, '');
      return (
        normU === clean ||
        (cleanNoLeadingZero.length >= 8 && normUNoLeadingZero === cleanNoLeadingZero)
      );
    });
  });
}

export const LOCATION_COLORS: Record<string, { badge: string; dot: string; label: string }> = {
  emerald: {
    badge: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
    dot: 'bg-emerald-500',
    label: 'Emerald',
  },
  amber: {
    badge: 'bg-amber-50 text-amber-700 ring-amber-600/20',
    dot: 'bg-amber-500',
    label: 'Amber',
  },
  sky: {
    badge: 'bg-sky-50 text-sky-700 ring-sky-600/20',
    dot: 'bg-sky-500',
    label: 'Sky Blue',
  },
  violet: {
    badge: 'bg-violet-50 text-violet-700 ring-violet-600/20',
    dot: 'bg-violet-500',
    label: 'Violet',
  },
  rose: {
    badge: 'bg-rose-50 text-rose-700 ring-rose-600/20',
    dot: 'bg-rose-500',
    label: 'Rose',
  },
  slate: {
    badge: 'bg-slate-100 text-slate-700 ring-slate-600/20',
    dot: 'bg-slate-500',
    label: 'Slate',
  },
};

export const DEFAULT_STARTER_LOCATIONS = [
  { name: 'Main Pantry Shelf', description: 'Dry goods, grains, pasta & canned items', color: 'amber' },
  { name: 'Refrigerator', description: 'Dairy, fresh produce & condiments', color: 'sky' },
  { name: 'Freezer', description: 'Frozen meats, vegetables & prepared meals', color: 'violet' },
  { name: 'Spice Cabinet', description: 'Herbs, spices, oils & baking essentials', color: 'emerald' },
];
