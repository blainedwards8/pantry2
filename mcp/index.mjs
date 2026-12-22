import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import PocketBase from 'pocketbase';
import { z } from 'zod';

const PANTRY_URL = (process.env.PANTRY_URL || 'http://127.0.0.1:8090').replace(/\/+$/, '');
const PANTRY_EMAIL = process.env.PANTRY_EMAIL || '';
const PANTRY_PASSWORD = process.env.PANTRY_PASSWORD || '';

const pb = new PocketBase(PANTRY_URL);
pb.autoCancellation(false);

async function ensureAuth() {
  if (pb.authStore.isValid) return pb.authStore.record;
  if (!PANTRY_EMAIL || !PANTRY_PASSWORD) {
    throw new Error(
      'Missing PANTRY_EMAIL or PANTRY_PASSWORD environment variables for PantryKeeper MCP server.'
    );
  }
  const authData = await pb.collection('users').authWithPassword(PANTRY_EMAIL, PANTRY_PASSWORD);
  return authData.record;
}

function textResult(data) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
  };
}

function daysUntil(dateStr) {
  if (!dateStr) return null;
  const parts = String(dateStr).split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return null;
  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

async function getLocationMap() {
  const locs = await pb.collection('locations').getFullList({ sort: 'name' });
  const map = new Map();
  for (const l of locs) map.set(l.id, l.name);
  return { locs, map };
}

const server = new McpServer({
  name: 'pantrykeeper',
  version: '1.0.0',
});

// 1. list_locations
server.tool('list_locations', 'List all pantry/freezer storage locations.', {}, async () => {
  await ensureAuth();
  const locs = await pb.collection('locations').getFullList({ sort: 'name' });
  return textResult(
    locs.map((l) => ({
      id: l.id,
      name: l.name,
      description: l.description || '',
      color: l.color || '',
    }))
  );
});

// 2. list_items
server.tool(
  'list_items',
  'List pantry and freezer items with optional search, location, or low-stock filters.',
  {
    search: z.string().optional().describe('Case-insensitive substring filter on item name or notes'),
    location: z.string().optional().describe('Filter by location name or ID'),
    lowStockOnly: z.boolean().optional().describe('If true, return only items below target_amount'),
  },
  async ({ search, location, lowStockOnly }) => {
    await ensureAuth();
    const [{ map: locMap }, items] = await Promise.all([
      getLocationMap(),
      pb.collection('items').getFullList({ sort: 'name' }),
    ]);

    const q = (search || '').trim().toLowerCase();
    const locQ = (location || '').trim().toLowerCase();

    const filtered = items
      .map((i) => {
        const locName = (i.location && locMap.get(i.location)) || 'Unassigned';
        const stock = Number(i.in_stock ?? 0);
        const target = Math.max(1, Number(i.target_amount ?? 1));
        return {
          id: i.id,
          name: i.name,
          category: i.category || '',
          location: locName,
          locationId: i.location || null,
          inStock: stock,
          targetAmount: target,
          unit: i.unit || 'pcs',
          buyQty: Math.max(0, target - stock),
          isLowStock: stock < target,
          upcs: Array.isArray(i.upcs) ? i.upcs : [],
          notes: i.notes || '',
        };
      })
      .filter((i) => {
        if (q && !i.name.toLowerCase().includes(q) && !i.notes.toLowerCase().includes(q)) {
          return false;
        }
        if (locQ && i.location.toLowerCase() !== locQ && i.locationId !== location) {
          return false;
        }
        if (lowStockOnly && !i.isLowStock) return false;
        return true;
      });

    return textResult(filtered);
  }
);

// 3. get_low_stock_report
server.tool(
  'get_low_stock_report',
  'Get the low-stock shopping list report showing items below target amount and how many to buy.',
  {},
  async () => {
    await ensureAuth();
    const [{ map: locMap }, items] = await Promise.all([
      getLocationMap(),
      pb.collection('items').getFullList({ sort: 'name' }),
    ]);

    const low = items
      .filter((i) => Number(i.in_stock ?? 0) < Math.max(1, Number(i.target_amount ?? 1)))
      .map((i) => {
        const stock = Number(i.in_stock ?? 0);
        const target = Math.max(1, Number(i.target_amount ?? 1));
        return {
          id: i.id,
          name: i.name,
          location: (i.location && locMap.get(i.location)) || 'Unassigned',
          inStock: stock,
          targetAmount: target,
          buyQty: Math.max(0, target - stock),
          unit: i.unit || 'pcs',
          status: stock <= 0 ? 'out_of_stock' : 'low',
        };
      })
      .sort((a, b) => (a.status === 'out_of_stock' ? -1 : 1) - (b.status === 'out_of_stock' ? -1 : 1));

    return textResult({
      lowStockCount: low.length,
      outOfStockCount: low.filter((i) => i.status === 'out_of_stock').length,
      totalQtyToBuy: low.reduce((sum, i) => sum + i.buyQty, 0),
      items: low,
    });
  }
);

// 4. get_expiring_packs
server.tool(
  'get_expiring_packs',
  'List unique QR-tagged freezer/butcher packs sorted by soonest expiration date.',
  {
    withinDays: z
      .number()
      .optional()
      .describe('Optional filter to return only packs expiring within this many days (includes expired)'),
  },
  async ({ withinDays }) => {
    await ensureAuth();
    const [items, units] = await Promise.all([
      pb.collection('items').getFullList(),
      pb.collection('item_units').getFullList({ sort: 'expires_at' }),
    ]);
    const itemMap = new Map(items.map((i) => [i.id, i.name]));

    const active = units
      .filter((u) => u.status !== 'consumed')
      .map((u) => {
        const d = daysUntil(u.expires_at);
        return {
          id: u.id,
          code: u.code,
          item: itemMap.get(u.item) || u.label || 'Unknown',
          weight: u.weight || null,
          weightUnit: u.weight_unit || 'lb',
          datePacked: u.date_packed || '',
          expiresAt: u.expires_at || '',
          daysLeft: d,
          status: d !== null && d < 0 ? 'expired' : d !== null && d <= 30 ? 'expiring_soon' : 'good',
          notes: u.notes || '',
        };
      })
      .filter((u) => (withinDays !== undefined ? u.daysLeft !== null && u.daysLeft <= withinDays : true))
      .sort((a, b) => (a.expiresAt || '9999-12-31').localeCompare(b.expiresAt || '9999-12-31'));

    return textResult(active);
  }
);

// 5. get_usage_analysis
server.tool(
  'get_usage_analysis',
  'Analyze stock usage (removed vs. added), weekly/monthly consumption rate, and estimated days remaining. Excludes physical count corrections (source: "adjustment").',
  {
    days: z.number().min(1).max(3650).default(30).describe('Lookback window in days (default: 30)'),
  },
  async ({ days }) => {
    await ensureAuth();
    const [items, events] = await Promise.all([
      pb.collection('items').getFullList(),
      pb.collection('stock_events').getFullList({ sort: '-created' }),
    ]);
    const itemMap = new Map(items.map((i) => [i.id, i]));
    const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;

    const byItem = new Map();
    let totalRemoved = 0;
    let totalAdded = 0;

    for (const evt of events) {
      if (evt.source === 'adjustment') continue;
      const ts = Date.parse(evt.created);
      if (Number.isNaN(ts) || ts < cutoffMs) continue;

      const item = itemMap.get(evt.item);
      const entry = byItem.get(evt.item) || {
        itemId: evt.item,
        name: item?.name || evt.item_name || 'Deleted Item',
        used: 0,
        added: 0,
        inStock: item ? Number(item.in_stock ?? 0) : 0,
        unit: item?.unit || 'pcs',
      };
      if (evt.delta < 0) {
        entry.used += Math.abs(evt.delta);
        totalRemoved += Math.abs(evt.delta);
      } else if (evt.delta > 0) {
        entry.added += evt.delta;
        totalAdded += evt.delta;
      }
      byItem.set(evt.item, entry);
    }

    const rows = Array.from(byItem.values())
      .map((r) => {
        const perDay = r.used / days;
        return {
          ...r,
          avgPerWeek: Number((perDay * 7).toFixed(2)),
          avgPerMonth: Number((perDay * 30).toFixed(2)),
          estDaysLeft: perDay > 0 ? Math.floor(r.inStock / perDay) : null,
        };
      })
      .sort((a, b) => b.used - a.used);

    return textResult({
      windowDays: days,
      totalRemoved,
      totalAdded,
      netChange: totalAdded - totalRemoved,
      items: rows,
    });
  }
);

// 6. adjust_stock
server.tool(
  'adjust_stock',
  'Update an item stock level by delta (e.g. -1 or +2) or set an exact newStock. Set isCorrection=true to fix a count without skewing Usage Analysis.',
  {
    itemId: z.string().describe('PocketBase item ID'),
    delta: z.number().optional().describe('Relative change, e.g. -1 or +2'),
    newStock: z.number().min(0).optional().describe('Absolute stock count to set'),
    isCorrection: z
      .boolean()
      .default(false)
      .describe('If true, records as source="adjustment" so it is excluded from Usage Analysis'),
  },
  async ({ itemId, delta, newStock, isCorrection }) => {
    const user = await ensureAuth();
    const item = await pb.collection('items').getOne(itemId);
    const prev = Number(item.in_stock ?? 0);
    const next =
      newStock !== undefined
        ? Math.max(0, newStock)
        : Math.max(0, prev + (delta ?? 0));

    await pb.collection('items').update(itemId, { in_stock: next });

    const actualDelta = next - prev;
    if (actualDelta !== 0) {
      await pb.collection('stock_events').create({
        item: item.id,
        item_name: item.name,
        action: actualDelta > 0 ? 'add' : 'remove',
        amount: Math.abs(actualDelta),
        delta: actualDelta,
        previous_stock: prev,
        new_stock: next,
        source: isCorrection ? 'adjustment' : 'ai_agent',
        unit_code: '',
        user: user.id,
      });
    }

    return textResult({
      ok: true,
      id: item.id,
      name: item.name,
      previousStock: prev,
      newStock: next,
      source: isCorrection ? 'adjustment' : 'ai_agent',
    });
  }
);

// 7. create_item
server.tool(
  'create_item',
  'Create a new item in the user pantry.',
  {
    name: z.string().min(1),
    inStock: z.number().min(0).default(1),
    targetAmount: z.number().min(0).default(1),
    unit: z.string().default('pcs'),
    category: z.string().default(''),
    locationId: z.string().optional(),
    notes: z.string().default(''),
  },
  async ({ name, inStock, targetAmount, unit, category, locationId, notes }) => {
    const user = await ensureAuth();
    const created = await pb.collection('items').create({
      name,
      in_stock: inStock,
      target_amount: targetAmount,
      unit,
      category,
      location: locationId || null,
      notes,
      user: user.id,
    });
    return textResult(created);
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
