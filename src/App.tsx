import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  pb,
  LocationRecord,
  PantryItemRecord,
  LOCATION_COLORS,
  DEFAULT_STARTER_LOCATIONS,
  getItemUpcs,
  normalizeUpc,
  recordStockEvent,
} from './lib/pb';
import { AuthView } from './components/AuthView';
import { ItemModal } from './components/ItemModal';
import { LabelPrinterModal } from './components/LabelPrinterModal';
import { LocationsManager } from './components/LocationsManager';
import { UpcScannerView } from './components/UpcScannerView';
import { ReportsView } from './components/ReportsView';
import { AiChatDrawer } from './components/AiChatDrawer';
import {
  Package,
  MapPin,
  ShoppingCart,
  Plus,
  Minus,
  Search,
  LogOut,
  Pencil,
  Trash2,
  Printer,
  FileText,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Sparkles,
  RefreshCw,
  Filter,
  Layers,
  CheckCheck,
  ScanBarcode,
} from 'lucide-react';

type ActiveTab = 'inventory' | 'scanner' | 'restock' | 'locations' | 'reports';
type StockFilter = 'all' | 'low' | 'out' | 'stocked';

export default function App() {
  const [user, setUser] = useState<any>(pb.authStore.record);
  const [activeTab, setActiveTab] = useState<ActiveTab>('inventory');

  const [locations, setLocations] = useState<LocationRecord[]>([]);
  const [items, setItems] = useState<PantryItemRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLocationId, setSelectedLocationId] = useState<string>('all');
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');

  // Modal state
  const [isItemModalOpen, setIsItemModalOpen] = useState(false);
  const [labelModalItem, setLabelModalItem] = useState<PantryItemRecord | null>(null);
  const [editingItem, setEditingItem] = useState<PantryItemRecord | null>(null);
  const [prefilledUpc, setPrefilledUpc] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = pb.authStore.onChange((_token, record) => {
      setUser(record);
    });
    return () => {
      unsubscribe();
    };
  }, []);

  const fetchPantryData = useCallback(async () => {
    if (!pb.authStore.isValid || !pb.authStore.record) return;
    setLoading(true);
    setErrorBanner(null);
    try {
      const [locs, prods] = await Promise.all([
        pb.collection('locations').getFullList<LocationRecord>({
          sort: 'name',
        }),
        pb.collection('items').getFullList<PantryItemRecord>({
          sort: '-updated',
          expand: 'location',
        }),
      ]);
      setLocations(locs);
      setItems(prods);
    } catch (err: any) {
      setErrorBanner(
        err?.message ||
          'Unable to connect to PocketBase on port 8090. Ensure PocketBase is running.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) {
      fetchPantryData();
    } else {
      setLocations([]);
      setItems([]);
    }
  }, [user, fetchPantryData]);

  // Real-time PocketBase subscriptions so ESP32 / other-device scans update the UI live
  useEffect(() => {
    if (!user) return;
    let isCancelled = false;

    const subscribe = async () => {
      try {
        await pb.collection('items').subscribe<PantryItemRecord>(
          '*',
          (evt) => {
            if (isCancelled) return;
            const rec = evt.record;
            if (evt.action === 'create') {
              setItems((prev) =>
                prev.some((i) => i.id === rec.id)
                  ? prev.map((i) => (i.id === rec.id ? { ...i, ...rec } : i))
                  : [rec, ...prev]
              );
            } else if (evt.action === 'update') {
              setItems((prev) =>
                prev.map((i) =>
                  i.id === rec.id
                    ? { ...rec, expand: rec.expand || i.expand }
                    : i
                )
              );
            } else if (evt.action === 'delete') {
              setItems((prev) => prev.filter((i) => i.id !== rec.id));
            }
          },
          { expand: 'location' }
        );

        await pb.collection('locations').subscribe<LocationRecord>('*', (evt) => {
          if (isCancelled) return;
          const rec = evt.record;
          if (evt.action === 'create') {
            setLocations((prev) =>
              prev.some((l) => l.id === rec.id)
                ? prev
                : [...prev, rec].sort((a, b) => a.name.localeCompare(b.name))
            );
          } else if (evt.action === 'update') {
            setLocations((prev) =>
              prev
                .map((l) => (l.id === rec.id ? rec : l))
                .sort((a, b) => a.name.localeCompare(b.name))
            );
          } else if (evt.action === 'delete') {
            setLocations((prev) => prev.filter((l) => l.id !== rec.id));
          }
        });
      } catch {
        // Non-fatal: manual refresh / CRUD still works if realtime SSE is unavailable
      }
    };

    subscribe();

    return () => {
      isCancelled = true;
      pb.collection('items').unsubscribe('*').catch(() => {});
      pb.collection('locations').unsubscribe('*').catch(() => {});
    };
  }, [user]);

  const handleLogout = () => {
    pb.authStore.clear();
    setUser(null);
  };

  // Location CRUD
  const handleCreateLocation = async (data: {
    name: string;
    description: string;
    color: string;
  }) => {
    if (!user) return;
    const created = await pb.collection('locations').create<LocationRecord>({
      ...data,
      user: user.id,
    });
    setLocations((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
  };

  const handleQuickCreateLocation = async (name: string): Promise<LocationRecord> => {
    const created = await pb.collection('locations').create<LocationRecord>({
      name,
      description: '',
      color: 'emerald',
      user: user.id,
    });
    setLocations((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
    return created;
  };

  const handleUpdateLocation = async (
    id: string,
    data: { name: string; description: string; color: string }
  ) => {
    const updated = await pb.collection('locations').update<LocationRecord>(id, data);
    setLocations((prev) =>
      prev.map((l) => (l.id === id ? updated : l)).sort((a, b) => a.name.localeCompare(b.name))
    );
    fetchPantryData();
  };

  const handleDeleteLocation = async (id: string) => {
    await pb.collection('locations').delete(id);
    setLocations((prev) => prev.filter((l) => l.id !== id));
    if (selectedLocationId === id) {
      setSelectedLocationId('all');
    }
    fetchPantryData();
  };

  const handleSeedDefaultLocations = async () => {
    if (!user) return;
    for (const loc of DEFAULT_STARTER_LOCATIONS) {
      await pb.collection('locations').create({
        ...loc,
        user: user.id,
      });
    }
    await fetchPantryData();
  };

  // Item CRUD
  const handleSaveItem = async (data: {
    name: string;
    category: string;
    unit: string;
    target_amount: number;
    in_stock: number;
    location: string;
    notes: string;
    upcs: string[];
  }) => {
    if (!user) return;
    if (editingItem) {
      const previousStock = Number(editingItem.in_stock ?? 0);
      await pb.collection('items').update(editingItem.id, {
        ...data,
        location: data.location || null,
      });
      if (Number(data.in_stock) !== previousStock) {
        await recordStockEvent({
          item: editingItem,
          previousStock,
          newStock: Number(data.in_stock),
          source: 'adjustment',
        });
      }
    } else {
      await pb.collection('items').create({
        ...data,
        location: data.location || null,
        user: user.id,
      });
    }
    await fetchPantryData();
  };

  const handleUpdateItemStock = async (
    item: PantryItemRecord,
    nextStock: number,
    source: string = 'manual',
    unitCode?: string
  ) => {
    const previousStock = Number(item.in_stock ?? 0);
    const clamped = Math.max(0, Number(nextStock) || 0);
    setItems((prev) =>
      prev.map((i) => (i.id === item.id ? { ...i, in_stock: clamped } : i))
    );
    try {
      await pb.collection('items').update(item.id, {
        in_stock: clamped,
      });
      await recordStockEvent({
        item,
        previousStock,
        newStock: clamped,
        source,
        unitCode,
      });
    } catch {
      fetchPantryData();
    }
  };

  const handleAdjustStock = async (item: PantryItemRecord, delta: number) => {
    const nextStock = Math.max(0, Number(item.in_stock || 0) + delta);
    await handleUpdateItemStock(item, nextStock);
  };

  const handleUpdateItemManualFromScanner = async (
    itemId: string,
    data: {
      in_stock: number;
      target_amount: number;
      location: string;
      upcs: string[];
    }
  ) => {
    const existing = items.find((i) => i.id === itemId);
    const previousStock = existing ? Number(existing.in_stock ?? 0) : data.in_stock;
    await pb.collection('items').update(itemId, {
      in_stock: data.in_stock,
      target_amount: data.target_amount,
      location: data.location || null,
      upcs: data.upcs,
    });
    if (existing && data.in_stock !== previousStock) {
      await recordStockEvent({
        item: existing,
        previousStock,
        newStock: data.in_stock,
        source: 'scanner_manual',
      });
    }
    await fetchPantryData();
  };

  const handleAttachUpcToItem = async (
    item: PantryItemRecord,
    newUpc: string
  ): Promise<PantryItemRecord> => {
    const clean = normalizeUpc(newUpc);
    const existing = getItemUpcs(item);
    const nextUpcs = existing.includes(clean) ? existing : [...existing, clean];

    const updated = await pb.collection('items').update<PantryItemRecord>(item.id, {
      upcs: nextUpcs,
    });
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, upcs: nextUpcs } : i)));
    return { ...updated, upcs: nextUpcs };
  };

  const handleRestockToTarget = async (item: PantryItemRecord) => {
    const target = Math.max(1, Number(item.target_amount || 1));
    await handleUpdateItemStock(item, target, 'restock');
  };

  const handleDeleteItem = async (id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
    try {
      await pb.collection('items').delete(id);
    } catch {
      fetchPantryData();
    }
  };

  const handleSeedSampleProducts = async () => {
    if (!user) return;
    setLoading(true);
    try {
      let currentLocs = locations;
      if (currentLocs.length === 0) {
        for (const loc of DEFAULT_STARTER_LOCATIONS) {
          await pb.collection('locations').create({
            ...loc,
            user: user.id,
          });
        }
        currentLocs = await pb.collection('locations').getFullList<LocationRecord>({
          sort: 'name',
        });
      }

      const findLocId = (keyword: string) =>
        currentLocs.find((l) => l.name.toLowerCase().includes(keyword.toLowerCase()))?.id ||
        currentLocs[0]?.id ||
        null;

      const sampleProducts = [
        {
          name: 'Extra Virgin Olive Oil',
          category: 'Spices & Oils',
          unit: 'bottles',
          target_amount: 2,
          in_stock: 1,
          location: findLocId('Spice') || findLocId('Pantry'),
          notes: 'Cold-pressed 750ml bottle',
          upcs: ['041383090729', '076808280098'],
        },
        {
          name: 'San Marzano Crushed Tomatoes',
          category: 'Canned & Jarred',
          unit: 'cans',
          target_amount: 6,
          in_stock: 4,
          location: findLocId('Pantry'),
          notes: '28 oz whole peeled or crushed (Cento & Muir Glen UPCs)',
          upcs: ['070796400079', '735343001122'],
        },
        {
          name: 'Organic Pasture-Raised Eggs',
          category: 'Dairy & Eggs',
          unit: 'cartons',
          target_amount: 2,
          in_stock: 2,
          location: findLocId('Refrigerator'),
          notes: 'Large brown eggs (12 count)',
          upcs: ['858585003017'],
        },
        {
          name: 'Arborio Risotto Rice',
          category: 'Grains & Pasta',
          unit: 'bags',
          target_amount: 2,
          in_stock: 0,
          location: findLocId('Pantry'),
          notes: 'Out of stock — pick up on next grocery run',
          upcs: ['073416001301'],
        },
        {
          name: 'Frozen Wild Blueberries',
          category: 'Produce',
          unit: 'bags',
          target_amount: 3,
          in_stock: 3,
          location: findLocId('Freezer'),
          notes: 'For morning smoothies & oatmeal',
          upcs: ['071190001015'],
        },
      ];

      for (const prod of sampleProducts) {
        await pb.collection('items').create({
          ...prod,
          user: user.id,
        });
      }

      await fetchPantryData();
    } finally {
      setLoading(false);
    }
  };

  // Computed metrics
  const stats = useMemo(() => {
    const totalProducts = items.length;
    const totalUnitsInStock = items.reduce((sum, i) => sum + Number(i.in_stock || 0), 0);
    const outOfStockCount = items.filter((i) => Number(i.in_stock || 0) === 0).length;
    const belowTargetCount = items.filter(
      (i) =>
        Number(i.in_stock || 0) > 0 &&
        Number(i.target_amount || 0) > 0 &&
        Number(i.in_stock || 0) < Number(i.target_amount || 0)
    ).length;
    const restockNeededItems = items.filter(
      (i) =>
        Number(i.in_stock || 0) === 0 ||
        (Number(i.target_amount || 0) > 0 &&
          Number(i.in_stock || 0) < Number(i.target_amount || 0))
    );
    return {
      totalProducts,
      totalUnitsInStock,
      outOfStockCount,
      belowTargetCount,
      restockNeededCount: restockNeededItems.length,
      restockNeededItems,
    };
  }, [items]);

  // Filtered items
  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const locName =
          locations.find((l) => l.id === item.location)?.name?.toLowerCase() || '';
        const upcMatch = getItemUpcs(item).some((u) => u.toLowerCase().includes(q));
        const matches =
          item.name.toLowerCase().includes(q) ||
          (item.category || '').toLowerCase().includes(q) ||
          (item.notes || '').toLowerCase().includes(q) ||
          locName.includes(q) ||
          upcMatch;
        if (!matches) return false;
      }

      if (selectedLocationId === 'unassigned') {
        if (item.location) return false;
      } else if (selectedLocationId !== 'all') {
        if (item.location !== selectedLocationId) return false;
      }

      const stock = Number(item.in_stock || 0);
      const target = Number(item.target_amount || 0);
      if (stockFilter === 'out' && stock !== 0) return false;
      if (stockFilter === 'low' && !(stock < target || stock === 0)) return false;
      if (stockFilter === 'stocked' && !(stock > 0 && stock >= target)) return false;

      return true;
    });
  }, [items, locations, searchQuery, selectedLocationId, stockFilter]);

  if (!user) {
    return <AuthView onAuthenticated={() => setUser(pb.authStore.record)} />;
  }

  const getLocationById = (id?: string) => locations.find((l) => l.id === id);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-24 md:pb-12">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-2xl bg-emerald-600 flex items-center justify-center shadow-sm shadow-emerald-600/20">
              <Package className="h-5 w-5 text-white" />
            </div>
            <div>
              <span className="text-lg font-bold tracking-tight text-slate-900">PantryKeeper</span>
              <span className="hidden lg:inline-block ml-2.5 px-2 py-0.5 text-[11px] font-semibold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                Private Vault
              </span>
            </div>
          </div>

          {/* Desktop Navigation Tabs */}
          <nav className="hidden md:flex items-center gap-1 bg-slate-100 p-1 rounded-2xl">
            <button
              type="button"
              onClick={() => setActiveTab('inventory')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-semibold transition cursor-pointer ${
                activeTab === 'inventory'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Package className="h-4 w-4 text-emerald-600" />
              Inventory
              <span className="px-2 py-0.5 text-xs rounded-full bg-slate-100 text-slate-700">
                {items.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('scanner')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-semibold transition cursor-pointer ${
                activeTab === 'scanner'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ScanBarcode className="h-4 w-4 text-emerald-600" />
              UPC Scanner
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('restock')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-semibold transition cursor-pointer ${
                activeTab === 'restock'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShoppingCart className="h-4 w-4 text-amber-600" />
              Restock
              {stats.restockNeededCount > 0 && (
                <span className="px-2 py-0.5 text-xs rounded-full bg-amber-100 text-amber-800 font-bold">
                  {stats.restockNeededCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('locations')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-semibold transition cursor-pointer ${
                activeTab === 'locations'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MapPin className="h-4 w-4 text-sky-600" />
              Locations
              <span className="px-2 py-0.5 text-xs rounded-full bg-slate-100 text-slate-700">
                {locations.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('reports')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-semibold transition cursor-pointer ${
                activeTab === 'reports'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText className="h-4 w-4 text-slate-600" />
              Reports
            </button>
          </nav>

          {/* Right User Actions */}
          <div className="flex items-center gap-2 sm:gap-2.5">
            <button
              type="button"
              onClick={() => setActiveTab('scanner')}
              className="md:hidden inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold cursor-pointer"
            >
              <ScanBarcode className="h-4 w-4 text-emerald-400" />
              Scan
            </button>

            <button
              type="button"
              onClick={() => {
                setEditingItem(null);
                setPrefilledUpc(null);
                setIsItemModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold shadow-sm shadow-emerald-600/20 transition cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Add Product</span>
            </button>

            <button
              type="button"
              onClick={fetchPantryData}
              title="Refresh Inventory"
              className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-emerald-600' : ''}`} />
            </button>

            <div className="h-6 w-px bg-slate-200 hidden sm:block" />

            <div className="hidden sm:flex flex-col items-end">
              <span className="text-xs font-semibold text-slate-800 leading-tight">
                {user.name || user.email}
              </span>
              <span className="text-[11px] text-slate-400 leading-tight">{user.email}</span>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              title="Sign Out"
              className="p-2 rounded-xl text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 space-y-6">
        {errorBanner && (
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-sm text-rose-700 flex items-center justify-between">
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={fetchPantryData}
              className="px-3 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-xs font-semibold"
            >
              Retry
            </button>
          </div>
        )}

        {/* Summary Metric Cards */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div
            onClick={() => {
              setActiveTab('inventory');
              setStockFilter('all');
            }}
            className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-2xs hover:border-emerald-300 transition cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Products Tracked
              </span>
              <div className="h-8 w-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <Package className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl sm:text-3xl font-bold text-slate-900">
                {stats.totalProducts}
              </span>
              <span className="text-xs text-slate-500">
                ({stats.totalUnitsInStock} total in stock)
              </span>
            </div>
          </div>

          <div
            onClick={() => {
              setActiveTab('inventory');
              setStockFilter('low');
            }}
            className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-2xs hover:border-amber-300 transition cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Below Target
              </span>
              <div className="h-8 w-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                <AlertTriangle className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl sm:text-3xl font-bold text-amber-600">
                {stats.belowTargetCount}
              </span>
              <span className="text-xs text-slate-500">running low</span>
            </div>
          </div>

          <div
            onClick={() => {
              setActiveTab('inventory');
              setStockFilter('out');
            }}
            className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-2xs hover:border-rose-300 transition cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Out of Stock
              </span>
              <div className="h-8 w-8 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
                <XCircle className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl sm:text-3xl font-bold text-rose-600">
                {stats.outOfStockCount}
              </span>
              <span className="text-xs text-slate-500">depleted</span>
            </div>
          </div>

          <div
            onClick={() => setActiveTab('locations')}
            className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-2xs hover:border-sky-300 transition cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Locations
              </span>
              <div className="h-8 w-8 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center">
                <MapPin className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl sm:text-3xl font-bold text-slate-900">
                {locations.length}
              </span>
              <span className="text-xs text-slate-500">storage areas</span>
            </div>
          </div>
        </section>

        {/* TAB 1: INVENTORY */}
        {activeTab === 'inventory' && (
          <section className="space-y-5">
            {/* Search & Filter Controls */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-2xs space-y-4">
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search products by name, UPC barcode, category, or location..."
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500 transition"
                  />
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                  {(
                    [
                      { id: 'all', label: 'All Items' },
                      { id: 'low', label: 'Below Target' },
                      { id: 'out', label: 'Out of Stock' },
                      { id: 'stocked', label: 'Fully Stocked' },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setStockFilter(st.id)}
                      className={`px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                        stockFilter === st.id
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Location Filter Pills */}
              <div className="flex items-center gap-2 overflow-x-auto pt-1">
                <span className="text-xs font-semibold text-slate-400 flex items-center gap-1 shrink-0">
                  <Filter className="h-3.5 w-3.5" />
                  Location:
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedLocationId('all')}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                    selectedLocationId === 'all'
                      ? 'bg-emerald-600 text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                  }`}
                >
                  All Locations ({items.length})
                </button>
                {locations.map((loc) => {
                  const count = items.filter((i) => i.location === loc.id).length;
                  const colorCfg =
                    LOCATION_COLORS[loc.color || 'emerald'] || LOCATION_COLORS.emerald;
                  const active = selectedLocationId === loc.id;
                  return (
                    <button
                      key={loc.id}
                      type="button"
                      onClick={() => setSelectedLocationId(loc.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                        active
                          ? 'bg-slate-900 text-white shadow-2xs'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                      }`}
                    >
                      <span className={`h-2 w-2 rounded-full ${colorCfg.dot}`} />
                      {loc.name}
                      <span className="opacity-70">({count})</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Product Cards Grid */}
            {filteredItems.length === 0 ? (
              <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-10 sm:p-14 text-center">
                <div className="h-14 w-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-4">
                  <Package className="h-7 w-7" />
                </div>
                <h3 className="text-lg font-bold text-slate-900">
                  {items.length === 0
                    ? 'Your Pantry is Ready for Products'
                    : 'No matching pantry products'}
                </h3>
                <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto mt-1.5">
                  {items.length === 0
                    ? 'Add your first product to track how many are in stock, its target inventory amount, storage location, and UPC barcodes.'
                    : 'Try clearing your search query or switching location and stock filters.'}
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingItem(null);
                      setPrefilledUpc(null);
                      setIsItemModalOpen(true);
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold shadow-sm transition cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    Add First Product
                  </button>
                  {items.length === 0 && (
                    <button
                      type="button"
                      onClick={handleSeedSampleProducts}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-semibold transition cursor-pointer"
                    >
                      <Sparkles className="h-4 w-4 text-emerald-600" />
                      Load Sample Pantry Items (with UPCs)
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredItems.map((item) => {
                  const loc = getLocationById(item.location) || item.expand?.location;
                  const colorCfg =
                    LOCATION_COLORS[loc?.color || 'emerald'] || LOCATION_COLORS.emerald;
                  const inStock = Number(item.in_stock || 0);
                  const target = Number(item.target_amount || 0);
                  const unit = item.unit || 'pcs';
                  const itemUpcs = getItemUpcs(item);

                  const ratio =
                    target > 0 ? Math.min(100, Math.round((inStock / target) * 100)) : 100;

                  const isOut = inStock === 0;
                  const isLow = !isOut && target > 0 && inStock < target;

                  return (
                    <div
                      key={item.id}
                      className="bg-white rounded-3xl border border-slate-200/80 p-5 shadow-2xs hover:shadow-md transition flex flex-col justify-between"
                    >
                      <div>
                        {/* Top Badges: Location & Stock Status */}
                        <div className="flex items-center justify-between gap-2 mb-3">
                          {loc ? (
                            <button
                              type="button"
                              onClick={() => setSelectedLocationId(loc.id)}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ring-1 ring-inset cursor-pointer ${colorCfg.badge}`}
                            >
                              <MapPin className="h-3 w-3" />
                              {loc.name}
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-500">
                              Unassigned Location
                            </span>
                          )}

                          {isOut ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700">
                              <XCircle className="h-3 w-3" />
                              Out of Stock
                            </span>
                          ) : isLow ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">
                              <AlertTriangle className="h-3 w-3" />
                              Below Target
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">
                              <CheckCircle2 className="h-3 w-3" />
                              Stocked
                            </span>
                          )}
                        </div>

                        {/* Title & Category */}
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h3 className="text-base font-bold text-slate-900 leading-snug">
                              {item.name}
                            </h3>
                            {item.category && (
                              <span className="text-xs font-medium text-slate-400">
                                {item.category}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => setLabelModalItem(item)}
                              className="p-1.5 rounded-xl text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 transition cursor-pointer"
                              title="Print QR Labels / Meat Pack Tags"
                            >
                              <Printer className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingItem(item);
                                setPrefilledUpc(null);
                                setIsItemModalOpen(true);
                              }}
                              className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                              title="Edit Product & UPCs"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteItem(item.id)}
                              className="p-1.5 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                              title="Delete Product"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>

                        {/* Associated UPC Badges */}
                        {itemUpcs.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap gap-1">
                            {itemUpcs.map((code) => (
                              <span
                                key={code}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-mono"
                                title="Associated UPC Barcode"
                              >
                                <ScanBarcode className="h-3 w-3 text-emerald-600" />
                                {code}
                              </span>
                            ))}
                          </div>
                        )}

                        {item.notes && (
                          <p className="text-xs text-slate-500 mt-2 line-clamp-2 bg-slate-50 px-3 py-2 rounded-xl border border-slate-100">
                            {item.notes}
                          </p>
                        )}
                      </div>

                      {/* Inventory Progress & Quick Steppers */}
                      <div className="mt-5 pt-4 border-t border-slate-100 space-y-3">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-600 flex items-center gap-1">
                            <Layers className="h-3.5 w-3.5 text-slate-400" />
                            Target Inventory:{' '}
                            <strong className="text-slate-900">
                              {target} {unit}
                            </strong>
                          </span>
                          <span className="font-bold text-slate-900">
                            {inStock} / {target} {unit}
                          </span>
                        </div>

                        {/* Progress Bar */}
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              isOut
                                ? 'bg-rose-500'
                                : isLow
                                ? 'bg-amber-500'
                                : 'bg-emerald-500'
                            }`}
                            style={{ width: `${isOut ? 4 : ratio}%` }}
                          />
                        </div>

                        {/* Interactive In-Stock Controls */}
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="text-xs font-semibold text-slate-500">
                            In Stock Now:
                          </span>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleAdjustStock(item, -1)}
                              disabled={inStock <= 0}
                              className="h-9 w-9 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 flex items-center justify-center text-slate-700 active:scale-95 transition cursor-pointer"
                              title="Decrease In-Stock"
                            >
                              <Minus className="h-4 w-4" />
                            </button>

                            <span className="min-w-[3.5rem] text-center font-bold text-base text-slate-900">
                              {inStock}{' '}
                              <span className="text-xs font-normal text-slate-500">{unit}</span>
                            </span>

                            <button
                              type="button"
                              onClick={() => handleAdjustStock(item, 1)}
                              className="h-9 w-9 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white flex items-center justify-center shadow-2xs active:scale-95 transition cursor-pointer"
                              title="Increase In-Stock"
                            >
                              <Plus className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* TAB 2: UPC BARCODE SCANNER (Single Scan Mode + Manual Edit Mode) */}
        {activeTab === 'scanner' && (
          <UpcScannerView
            items={items}
            locations={locations}
            onUpdateItemStock={(item, nextStock) =>
              handleUpdateItemStock(item, nextStock, 'camera')
            }
            onUpdateItemManual={handleUpdateItemManualFromScanner}
            onAttachUpcToItem={handleAttachUpcToItem}
            onOpenFullEditModal={(item) => {
              setEditingItem(item);
              setPrefilledUpc(null);
              setIsItemModalOpen(true);
            }}
            onCreateNewItemWithUpc={(upc) => {
              setEditingItem(null);
              setPrefilledUpc(upc);
              setIsItemModalOpen(true);
            }}
          />
        )}

        {/* TAB 3: RESTOCK / SHOPPING LIST */}
        {activeTab === 'restock' && (
          <section className="space-y-4">
            <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-6 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <ShoppingCart className="h-5 w-5 text-amber-600" />
                  Restock & Shopping List
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Products where current in-stock count is below your target inventory amount.
                </p>
              </div>
            </div>

            {stats.restockNeededItems.length === 0 ? (
              <div className="bg-white rounded-3xl border border-slate-200/80 p-12 text-center">
                <CheckCircle2 className="h-12 w-12 text-emerald-500 mx-auto mb-3" />
                <h3 className="text-base font-bold text-slate-900">
                  Every Pantry Item is Fully Stocked!
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  All products meet or exceed their target inventory amount.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {stats.restockNeededItems.map((item) => {
                  const loc = getLocationById(item.location) || item.expand?.location;
                  const needed = Math.max(
                    1,
                    Number(item.target_amount || 1) - Number(item.in_stock || 0)
                  );
                  return (
                    <div
                      key={item.id}
                      className="bg-white rounded-2xl border border-slate-200/80 p-5 flex items-center justify-between gap-4 shadow-2xs"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <h3 className="font-bold text-slate-900">{item.name}</h3>
                          {loc && (
                            <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
                              {loc.name}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500">
                          In Stock: <strong className="text-rose-600">{item.in_stock}</strong> •
                          Target Inventory: <strong>{item.target_amount}</strong>{' '}
                          {item.unit || 'pcs'}
                        </p>
                        <p className="text-xs font-semibold text-amber-700">
                          Need to buy: +{needed} {item.unit || 'pcs'}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRestockToTarget(item)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-2xs transition cursor-pointer shrink-0"
                      >
                        <CheckCheck className="h-4 w-4" />
                        Restock to {Math.max(1, item.target_amount)}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* TAB 4: LOCATIONS MANAGER */}
        {activeTab === 'locations' && (
          <LocationsManager
            locations={locations}
            items={items}
            onCreateLocation={handleCreateLocation}
            onUpdateLocation={handleUpdateLocation}
            onDeleteLocation={handleDeleteLocation}
            onSeedDefaults={handleSeedDefaultLocations}
            onSelectLocationFilter={(locId) => {
              setSelectedLocationId(locId);
              setActiveTab('inventory');
            }}
          />
        )}

        {/* TAB 5: REPORTS & EXPORTS (PDF / CSV) */}
        {activeTab === 'reports' && <ReportsView items={items} locations={locations} />}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 px-2 py-2 flex items-center justify-around">
        <button
          type="button"
          onClick={() => setActiveTab('inventory')}
          className={`flex flex-col items-center gap-1 py-1 px-3 rounded-xl text-xs font-semibold cursor-pointer ${
            activeTab === 'inventory' ? 'text-emerald-600' : 'text-slate-500'
          }`}
        >
          <Package className="h-5 w-5" />
          <span>Inventory ({items.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('scanner')}
          className={`flex flex-col items-center gap-1 py-1 px-3 rounded-xl text-xs font-semibold cursor-pointer ${
            activeTab === 'scanner' ? 'text-emerald-600' : 'text-slate-500'
          }`}
        >
          <ScanBarcode className="h-5 w-5" />
          <span>UPC Scan</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('restock')}
          className={`relative flex flex-col items-center gap-1 py-1 px-3 rounded-xl text-xs font-semibold cursor-pointer ${
            activeTab === 'restock' ? 'text-amber-600' : 'text-slate-500'
          }`}
        >
          <ShoppingCart className="h-5 w-5" />
          <span>Restock ({stats.restockNeededCount})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('locations')}
          className={`flex flex-col items-center gap-1 py-1 px-3 rounded-xl text-xs font-semibold cursor-pointer ${
            activeTab === 'locations' ? 'text-sky-600' : 'text-slate-500'
          }`}
        >
          <MapPin className="h-5 w-5" />
          <span>Locations ({locations.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('reports')}
          className={`flex flex-col items-center gap-1 py-1 px-3 rounded-xl text-xs font-semibold cursor-pointer ${
            activeTab === 'reports' ? 'text-slate-900' : 'text-slate-500'
          }`}
        >
          <FileText className="h-5 w-5" />
          <span>Reports</span>
        </button>
      </nav>

      {/* Add / Edit Product Modal */}
      <ItemModal
        isOpen={isItemModalOpen}
        onClose={() => {
          setIsItemModalOpen(false);
          setEditingItem(null);
          setPrefilledUpc(null);
        }}
        onSave={handleSaveItem}
        onQuickCreateLocation={handleQuickCreateLocation}
        initialItem={editingItem}
        initialUpc={prefilledUpc}
        locations={locations}
        defaultLocationId={
          selectedLocationId !== 'all' && selectedLocationId !== 'unassigned'
            ? selectedLocationId
            : locations[0]?.id
        }
      />

      {/* Brother QL-1110NWBC Thermal QR Label & Meat Pack Tag Printer */}
      <LabelPrinterModal
        isOpen={!!labelModalItem}
        item={labelModalItem}
        onClose={() => setLabelModalItem(null)}
        onAttachCodeToItem={handleAttachUpcToItem}
        onStockChanged={handleUpdateItemStock}
      />

      {/* Floating AI Chat Assistant (connects to llama.cpp / Open WebUI at chat.a13.in) */}
      <AiChatDrawer items={items} locations={locations} />
    </div>
  );
}
