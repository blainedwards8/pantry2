import PocketBase from 'pocketbase';

// When running in Vite dev server (port 5173), connect to PocketBase on 127.0.0.1:8090.
// When served directly from PocketBase pb_public (port 8090), use window.location.origin.
const defaultPbUrl =
  typeof window !== 'undefined' && window.location.port === '8090'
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
