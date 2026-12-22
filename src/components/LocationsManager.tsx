import React, { useState } from 'react';
import { LocationRecord, LOCATION_COLORS, PantryItemRecord } from '../lib/pb';
import { MapPin, Plus, Pencil, Trash2, Check, X, Sparkles, Package } from 'lucide-react';

interface LocationsManagerProps {
  locations: LocationRecord[];
  items: PantryItemRecord[];
  onCreateLocation: (data: { name: string; description: string; color: string }) => Promise<void>;
  onUpdateLocation: (id: string, data: { name: string; description: string; color: string }) => Promise<void>;
  onDeleteLocation: (id: string) => Promise<void>;
  onSeedDefaults: () => Promise<void>;
  onSelectLocationFilter: (locationId: string) => void;
}

export const LocationsManager: React.FC<LocationsManagerProps> = ({
  locations,
  items,
  onCreateLocation,
  onUpdateLocation,
  onDeleteLocation,
  onSeedDefaults,
  onSelectLocationFilter,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState('emerald');
  const [submitting, setSubmitting] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editColor, setEditColor] = useState('emerald');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      await onCreateLocation({
        name: name.trim(),
        description: description.trim(),
        color,
      });
      setName('');
      setDescription('');
      setColor('emerald');
    } finally {
      setSubmitting(false);
    }
  };

  const startEditing = (loc: LocationRecord) => {
    setEditingId(loc.id);
    setEditName(loc.name);
    setEditDesc(loc.description || '');
    setEditColor(loc.color || 'emerald');
  };

  const saveEdit = async (id: string) => {
    if (!editName.trim()) return;
    await onUpdateLocation(id, {
      name: editName.trim(),
      description: editDesc.trim(),
      color: editColor,
    });
    setEditingId(null);
  };

  return (
    <div className="space-y-6">
      {/* Add Location Card */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <MapPin className="h-5 w-5 text-emerald-600" />
              Storage Locations
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Locations are stored in their own PocketBase collection and linked to your pantry products.
            </p>
          </div>
          {locations.length === 0 && (
            <button
              type="button"
              onClick={onSeedDefaults}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-xs font-semibold transition cursor-pointer"
            >
              <Sparkles className="h-4 w-4" />
              Add Starter Locations
            </button>
          )}
        </div>

        <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-4">
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Location name (e.g., Top Pantry Shelf)"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
          <div className="sm:col-span-5">
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Description (optional, e.g., Canned goods & pasta)"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
          <div className="sm:col-span-3 flex gap-2">
            <select
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="flex-1 px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {Object.entries(LOCATION_COLORS).map(([key, val]) => (
                <option key={key} value={key}>
                  {val.label}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={submitting || !name.trim()}
              className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold flex items-center gap-1.5 shadow-sm transition cursor-pointer shrink-0"
            >
              <Plus className="h-4 w-4" />
              Add
            </button>
          </div>
        </form>
      </div>

      {/* Locations Grid */}
      {locations.length === 0 ? (
        <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-10 text-center">
          <MapPin className="h-10 w-10 text-slate-300 mx-auto mb-3" />
          <h3 className="text-base font-bold text-slate-800">No storage locations yet</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
            Create your first storage area above (like Pantry, Fridge, Freezer, or Basement Rack) or load the starter set.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {locations.map((loc) => {
            const colorStyle = LOCATION_COLORS[loc.color || 'emerald'] || LOCATION_COLORS.emerald;
            const locItems = items.filter((item) => item.location === loc.id);
            const totalUnits = locItems.reduce((acc, i) => acc + Number(i.in_stock || 0), 0);
            const isEditing = editingId === loc.id;

            return (
              <div
                key={loc.id}
                className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-2xs hover:shadow-md transition flex flex-col justify-between"
              >
                {isEditing ? (
                  <div className="space-y-3">
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-sm font-semibold"
                    />
                    <input
                      type="text"
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      placeholder="Description"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <select
                        value={editColor}
                        onChange={(e) => setEditColor(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
                      >
                        {Object.entries(LOCATION_COLORS).map(([key, val]) => (
                          <option key={key} value={key}>
                            {val.label}
                          </option>
                        ))}
                      </select>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => saveEdit(loc.id)}
                          className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 cursor-pointer"
                        >
                          <Check className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="p-1.5 rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 cursor-pointer"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ring-1 ring-inset ${colorStyle.badge}`}
                        >
                          <span className={`h-2 w-2 rounded-full ${colorStyle.dot}`} />
                          {loc.name}
                        </span>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => startEditing(loc)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                            title="Edit Location"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteLocation(loc.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                            title="Delete Location"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <p className="text-xs text-slate-500 mt-2.5 min-h-[2rem]">
                        {loc.description || 'No description added.'}
                      </p>
                    </div>

                    <div className="mt-4 pt-3.5 border-t border-slate-100 flex items-center justify-between">
                      <div className="flex items-center gap-3 text-xs text-slate-600">
                        <span className="flex items-center gap-1 font-medium">
                          <Package className="h-3.5 w-3.5 text-slate-400" />
                          {locItems.length} {locItems.length === 1 ? 'product' : 'products'}
                        </span>
                        <span className="text-slate-300">•</span>
                        <span>{totalUnits} in stock</span>
                      </div>

                      <button
                        type="button"
                        onClick={() => onSelectLocationFilter(loc.id)}
                        className="text-xs font-semibold text-emerald-600 hover:text-emerald-700 cursor-pointer"
                      >
                        View Items →
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
