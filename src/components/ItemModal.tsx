import React, { useState, useEffect, useRef } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { LocationRecord, PantryItemRecord, getItemUpcs, normalizeUpc } from '../lib/pb';
import {
  X,
  Plus,
  Minus,
  MapPin,
  Package,
  Layers,
  FileText,
  Hash,
  ScanBarcode,
  Camera,
  CameraOff,
} from 'lucide-react';

interface ItemModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: {
    name: string;
    category: string;
    unit: string;
    target_amount: number;
    in_stock: number;
    location: string;
    notes: string;
    upcs: string[];
  }) => Promise<void>;
  onQuickCreateLocation: (name: string) => Promise<LocationRecord>;
  initialItem?: PantryItemRecord | null;
  initialUpc?: string | null;
  locations: LocationRecord[];
  defaultLocationId?: string;
}

const COMMON_UNITS = ['pcs', 'cans', 'boxes', 'bottles', 'jars', 'bags', 'lbs', 'oz', 'cartons'];
const COMMON_CATEGORIES = [
  'Canned & Jarred',
  'Grains & Pasta',
  'Dairy & Eggs',
  'Produce',
  'Meat & Seafood',
  'Snacks',
  'Spices & Oils',
  'Baking',
  'Beverages',
  'Household',
];

export const ItemModal: React.FC<ItemModalProps> = ({
  isOpen,
  onClose,
  onSave,
  onQuickCreateLocation,
  initialItem,
  initialUpc,
  locations,
  defaultLocationId,
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [unit, setUnit] = useState('pcs');
  const [targetAmount, setTargetAmount] = useState<number>(2);
  const [inStock, setInStock] = useState<number>(1);
  const [locationId, setLocationId] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [upcs, setUpcs] = useState<string[]>([]);
  const [upcInput, setUpcInput] = useState('');

  // Inline camera scanner inside modal to scan UPC onto item
  const [modalScannerActive, setModalScannerActive] = useState(false);
  const modalQrRef = useRef<Html5Qrcode | null>(null);

  const [showNewLocationInput, setShowNewLocationInput] = useState(false);
  const [newLocationName, setNewLocationName] = useState('');
  const [creatingLocation, setCreatingLocation] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stopModalScanner = async () => {
    if (modalQrRef.current) {
      try {
        if (modalQrRef.current.isScanning) {
          await modalQrRef.current.stop();
        }
        modalQrRef.current.clear();
      } catch {
        // Ignore
      }
      modalQrRef.current = null;
    }
    setModalScannerActive(false);
  };

  useEffect(() => {
    if (!isOpen) {
      stopModalScanner();
      return;
    }
    setError(null);
    setShowNewLocationInput(false);
    setNewLocationName('');
    setUpcInput('');
    if (initialItem) {
      setName(initialItem.name || '');
      setCategory(initialItem.category || '');
      setUnit(initialItem.unit || 'pcs');
      setTargetAmount(Number(initialItem.target_amount ?? 1));
      setInStock(Number(initialItem.in_stock ?? 0));
      setLocationId(initialItem.location || '');
      setNotes(initialItem.notes || '');
      setUpcs(getItemUpcs(initialItem));
    } else {
      setName('');
      setCategory('');
      setUnit('pcs');
      setTargetAmount(2);
      setInStock(1);
      setLocationId(defaultLocationId || locations[0]?.id || '');
      setNotes('');
      setUpcs(initialUpc ? [normalizeUpc(initialUpc)] : []);
    }
  }, [isOpen, initialItem, initialUpc, defaultLocationId, locations]);

  if (!isOpen) return null;

  const handleAddUpc = () => {
    const clean = normalizeUpc(upcInput);
    if (!clean) return;
    if (!upcs.includes(clean)) {
      setUpcs((prev) => [...prev, clean]);
    }
    setUpcInput('');
  };

  const handleToggleModalCamera = async () => {
    if (modalScannerActive) {
      await stopModalScanner();
      return;
    }
    try {
      setModalScannerActive(true);
      setTimeout(async () => {
        try {
          const scanner = new Html5Qrcode('modal-upc-reader', {
            formatsToSupport: [
              Html5QrcodeSupportedFormats.UPC_A,
              Html5QrcodeSupportedFormats.UPC_E,
              Html5QrcodeSupportedFormats.EAN_13,
              Html5QrcodeSupportedFormats.EAN_8,
              Html5QrcodeSupportedFormats.CODE_128,
            ],
            verbose: false,
          });
          modalQrRef.current = scanner;
          await scanner.start(
            { facingMode: 'environment' },
            { fps: 10, qrbox: { width: 220, height: 110 } },
            (decodedText) => {
              const clean = normalizeUpc(decodedText);
              if (clean) {
                setUpcs((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
                stopModalScanner();
              }
            },
            () => {}
          );
        } catch {
          setModalScannerActive(false);
        }
      }, 100);
    } catch {
      setModalScannerActive(false);
    }
  };

  const handleCreateQuickLocation = async () => {
    if (!newLocationName.trim()) return;
    setCreatingLocation(true);
    try {
      const created = await onQuickCreateLocation(newLocationName.trim());
      setLocationId(created.id);
      setNewLocationName('');
      setShowNewLocationInput(false);
    } catch (err: any) {
      setError(err?.message || 'Failed to create location');
    } finally {
      setCreatingLocation(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Product name is required.');
      return;
    }
    // Also include any pending typed UPC
    const finalUpcs = [...upcs];
    const pendingUpc = normalizeUpc(upcInput);
    if (pendingUpc && !finalUpcs.includes(pendingUpc)) {
      finalUpcs.push(pendingUpc);
    }

    setSaving(true);
    setError(null);
    try {
      await stopModalScanner();
      await onSave({
        name: name.trim(),
        category: category.trim(),
        unit: unit.trim() || 'pcs',
        target_amount: Math.max(0, Number(targetAmount) || 0),
        in_stock: Math.max(0, Number(inStock) || 0),
        location: locationId,
        notes: notes.trim(),
        upcs: finalUpcs,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not save product.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-100 max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/60">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <Package className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {initialItem ? 'Edit Pantry Product' : 'Add Product to Pantry'}
              </h2>
              <p className="text-xs text-slate-500">
                Set stock count, target inventory, location & UPC barcodes
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopModalScanner();
              onClose();
            }}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-5">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          {/* Product Name */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
              Product Name *
            </label>
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., San Marzano Crushed Tomatoes"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 transition"
            />
          </div>

          {/* Quantities: In Stock & Target Inventory Amount */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-3.5 rounded-2xl bg-emerald-50/60 border border-emerald-200/70">
              <label className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-900 mb-2">
                <Hash className="h-3.5 w-3.5 text-emerald-600" />
                Currently In Stock
              </label>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setInStock((prev) => Math.max(0, prev - 1))}
                  className="h-10 w-10 rounded-xl bg-white border border-emerald-200 flex items-center justify-center text-emerald-800 hover:bg-emerald-100 active:scale-95 transition cursor-pointer shadow-2xs"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={inStock}
                  onChange={(e) => setInStock(Math.max(0, Number(e.target.value)))}
                  className="w-20 text-center font-bold text-lg text-slate-900 bg-white border border-emerald-200 rounded-xl py-1.5 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => setInStock((prev) => prev + 1)}
                  className="h-10 w-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center hover:bg-emerald-500 active:scale-95 transition cursor-pointer shadow-2xs"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
              <p className="text-[11px] text-emerald-800/80 mt-2">
                {initialItem
                  ? 'Count correction — excluded from Usage Analysis'
                  : 'Number of items currently on hand'}
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-100/80 border border-slate-200">
              <label className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
                <Layers className="h-3.5 w-3.5 text-slate-600" />
                Target Inventory Amount
              </label>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setTargetAmount((prev) => Math.max(0, prev - 1))}
                  className="h-10 w-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-200/60 active:scale-95 transition cursor-pointer shadow-2xs"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={targetAmount}
                  onChange={(e) => setTargetAmount(Math.max(0, Number(e.target.value)))}
                  className="w-20 text-center font-bold text-lg text-slate-900 bg-white border border-slate-200 rounded-xl py-1.5 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => setTargetAmount((prev) => prev + 1)}
                  className="h-10 w-10 rounded-xl bg-slate-800 text-white flex items-center justify-center hover:bg-slate-700 active:scale-95 transition cursor-pointer shadow-2xs"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
              <p className="text-[11px] text-slate-500 mt-2">
                Desired par level to keep stocked
              </p>
            </div>
          </div>

          {/* Associated UPC Labels (Multiple UPCs per item) */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/90 space-y-3">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700">
                <ScanBarcode className="h-4 w-4 text-emerald-600" />
                Associated UPC Labels ({upcs.length})
              </label>
              <button
                type="button"
                onClick={handleToggleModalCamera}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 hover:bg-emerald-200 text-xs font-semibold transition cursor-pointer"
              >
                {modalScannerActive ? (
                  <>
                    <CameraOff className="h-3.5 w-3.5" />
                    Close Scanner
                  </>
                ) : (
                  <>
                    <Camera className="h-3.5 w-3.5" />
                    Scan UPC with Camera
                  </>
                )}
              </button>
            </div>

            {modalScannerActive && (
              <div className="rounded-xl overflow-hidden bg-slate-900 border border-slate-800">
                <div id="modal-upc-reader" className="w-full" />
              </div>
            )}

            {upcs.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {upcs.map((code) => (
                  <span
                    key={code}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-800 text-xs font-mono shadow-2xs"
                  >
                    <ScanBarcode className="h-3 w-3 text-emerald-600" />
                    {code}
                    <button
                      type="button"
                      onClick={() => setUpcs((prev) => prev.filter((u) => u !== code))}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                      title="Remove UPC"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="flex gap-2">
              <input
                type="text"
                value={upcInput}
                onChange={(e) => setUpcInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddUpc();
                  }
                }}
                placeholder="Type or scan UPC barcode (e.g., 041331024167)..."
                className="flex-1 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <button
                type="button"
                onClick={handleAddUpc}
                disabled={!upcInput.trim()}
                className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer shrink-0"
              >
                + Add UPC
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              You can link multiple UPC barcodes (different brands or package sizes) to the same pantry item.
            </p>
          </div>

          {/* Location Selector */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-600">
                <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                Storage Location
              </label>
              <button
                type="button"
                onClick={() => setShowNewLocationInput((v) => !v)}
                className="text-xs font-semibold text-emerald-600 hover:text-emerald-700 flex items-center gap-1 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                {showNewLocationInput ? 'Cancel' : 'New Location'}
              </button>
            </div>

            {showNewLocationInput ? (
              <div className="flex gap-2 mb-2">
                <input
                  type="text"
                  value={newLocationName}
                  onChange={(e) => setNewLocationName(e.target.value)}
                  placeholder="e.g., Garage Deep Freezer"
                  className="flex-1 px-3 py-2 text-sm border border-emerald-300 rounded-xl bg-emerald-50/30 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <button
                  type="button"
                  disabled={creatingLocation || !newLocationName.trim()}
                  onClick={handleCreateQuickLocation}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
                >
                  {creatingLocation ? 'Adding...' : 'Add'}
                </button>
              </div>
            ) : null}

            <select
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 transition"
            >
              <option value="">— Unassigned Location —</option>
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name} {loc.description ? `(${loc.description})` : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Unit & Category */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                Unit
              </label>
              <input
                type="text"
                list="unit-options"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="pcs, cans, boxes..."
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <datalist id="unit-options">
                {COMMON_UNITS.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                Category
              </label>
              <input
                type="text"
                list="category-options"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="e.g., Canned & Jarred"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <datalist id="category-options">
                {COMMON_CATEGORIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
              <FileText className="h-3.5 w-3.5 text-slate-400" />
              Notes (Optional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Brand preference, expiration notes, or store aisle..."
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          {/* Footer Buttons */}
          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => {
                stopModalScanner();
                onClose();
              }}
              className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-semibold shadow-md shadow-emerald-600/20 transition cursor-pointer"
            >
              {saving ? 'Saving...' : initialItem ? 'Save Changes' : 'Add to Pantry'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
