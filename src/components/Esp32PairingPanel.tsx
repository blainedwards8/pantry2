import React, { useState, useEffect, useCallback } from 'react';
import { pb, ScannerRecord } from '../lib/pb';
import {
  Cpu,
  Plus,
  Copy,
  Check,
  Trash2,
  Wifi,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Radio,
  Minus,
  ExternalLink,
  AlertCircle,
} from 'lucide-react';

function generateScannerToken(): string {
  const bytes = new Uint8Array(16);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `ps_${hex}`;
}

function formatRelativeTime(iso?: string): string {
  if (!iso) return 'Never connected';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 'Never connected';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleDateString();
}

function isRecentlySeen(iso?: string): boolean {
  if (!iso) return false;
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts < 10 * 60 * 1000;
}

export const Esp32PairingPanel: React.FC = () => {
  const [expanded, setExpanded] = useState(false);
  const [scanners, setScanners] = useState<ScannerRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // New scanner form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newName, setNewName] = useState('Kitchen ESP32');
  const [newBtName, setNewBtName] = useState('BCST-72');
  const [newDefaultAction, setNewDefaultAction] = useState<'remove' | 'add'>('remove');
  const [creating, setCreating] = useState(false);

  // Editable server URL (shown to copy into the ESP32 portal)
  const [serverUrl, setServerUrl] = useState(() => pb.baseUrl.replace(/\/+$/, ''));

  // Feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [activeSetupId, setActiveSetupId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  const loadScanners = useCallback(async () => {
    const userId = pb.authStore.record?.id;
    if (!userId) return;
    setLoading(true);
    setError(null);
    try {
      const records = await pb.collection('scanners').getFullList<ScannerRecord>({
        sort: '-created',
      });
      setScanners(records);
    } catch (err: any) {
      setError(
        err?.message ||
          'Could not load hardware scanners. Make sure PocketBase was restarted to apply the scanners migration.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!expanded) return;
    loadScanners();

    let isCancelled = false;
    pb.collection('scanners')
      .subscribe<ScannerRecord>('*', (evt) => {
        if (isCancelled) return;
        const rec = evt.record;
        if (evt.action === 'create') {
          setScanners((prev) =>
            prev.some((s) => s.id === rec.id) ? prev : [rec, ...prev]
          );
        } else if (evt.action === 'update') {
          setScanners((prev) => prev.map((s) => (s.id === rec.id ? rec : s)));
        } else if (evt.action === 'delete') {
          setScanners((prev) => prev.filter((s) => s.id !== rec.id));
        }
      })
      .catch(() => {});

    return () => {
      isCancelled = true;
      pb.collection('scanners').unsubscribe('*').catch(() => {});
    };
  }, [expanded, loadScanners]);

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      // Fallback for insecure HTTP contexts on mobile Safari/Chrome
      const el = document.createElement('textarea');
      el.value = value;
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      try {
        document.execCommand('copy');
        setCopiedKey(key);
        setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
      } finally {
        document.body.removeChild(el);
      }
    }
  };

  const buildPairingPayload = (scanner: ScannerRecord): string => {
    const cleanUrl = serverUrl.trim().replace(/\/+$/, '');
    return JSON.stringify({
      url: `${cleanUrl}/api/pantry/scan`,
      token: scanner.token,
      bt: scanner.bt_name || 'BCST-72',
    });
  };

  const handleCreateScanner = async (e: React.FormEvent) => {
    e.preventDefault();
    const userId = pb.authStore.record?.id;
    if (!userId || !newName.trim()) return;

    setCreating(true);
    setError(null);
    try {
      const created = await pb.collection('scanners').create<ScannerRecord>({
        name: newName.trim(),
        token: generateScannerToken(),
        bt_name: newBtName.trim() || 'BCST-72',
        default_action: newDefaultAction,
        user: userId,
      });
      setScanners((prev) => [created, ...prev]);
      setActiveSetupId(created.id);
      setShowCreateForm(false);
      setNewName('Kitchen ESP32');
    } catch (err: any) {
      setError(err?.message || 'Failed to create scanner pairing token.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleDefaultAction = async (scanner: ScannerRecord) => {
    const nextAction = scanner.default_action === 'add' ? 'remove' : 'add';
    try {
      const updated = await pb.collection('scanners').update<ScannerRecord>(scanner.id, {
        default_action: nextAction,
      });
      setScanners((prev) => prev.map((s) => (s.id === scanner.id ? updated : s)));
    } catch (err: any) {
      setError(err?.message || 'Could not update default action.');
    }
  };

  const handleDeleteScanner = async (scanner: ScannerRecord) => {
    if (!window.confirm(`Unpair "${scanner.name}"? Its ESP32 token will stop working immediately.`)) {
      return;
    }
    try {
      await pb.collection('scanners').delete(scanner.id);
      setScanners((prev) => prev.filter((s) => s.id !== scanner.id));
      if (activeSetupId === scanner.id) setActiveSetupId(null);
    } catch (err: any) {
      setError(err?.message || 'Could not remove scanner.');
    }
  };

  const handleTestPing = async (scanner: ScannerRecord) => {
    setTestingId(scanner.id);
    setError(null);
    try {
      const cleanUrl = serverUrl.trim().replace(/\/+$/, '');
      const res = await fetch(`${cleanUrl}/api/pantry/scanner-ping`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Scanner-Token': scanner.token,
        },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `HTTP ${res.status}`);
      }
      await loadScanners();
    } catch (err: any) {
      setError(`Test ping failed: ${err?.message || 'Network error'}`);
    } finally {
      setTestingId(null);
    }
  };

  const isLocalhostUrl =
    serverUrl.includes('localhost') || serverUrl.includes('127.0.0.1');

  return (
    <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Cpu className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-slate-900 text-sm sm:text-base">
                ESP32 Hardware Scanners
              </h3>
              {scanners.length > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  {scanners.length} paired
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 truncate">
              Pair an ESP-WROOM-32 + Inateck BCST-72 from your phone
            </p>
          </div>
        </div>
        {expanded ? (
          <ChevronUp className="h-5 w-5 text-slate-400 shrink-0" />
        ) : (
          <ChevronDown className="h-5 w-5 text-slate-400 shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="px-5 pb-5 pt-2 border-t border-slate-100 space-y-4">
          {error && (
            <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Server URL setting */}
          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700">
                PocketBase LAN URL (for the ESP32)
              </label>
              <button
                type="button"
                onClick={loadScanners}
                disabled={loading}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
            <input
              type="text"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="http://192.168.1.42:8090"
              className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            {isLocalhostUrl && (
              <p className="text-[11px] text-amber-700">
                Tip: Replace <code>127.0.0.1</code> / <code>localhost</code> with your PC&apos;s LAN IP
                (e.g. <code>http://192.168.1.42:8090</code>) so the ESP32 can reach it over Wi-Fi.
              </p>
            )}
          </div>

          {/* Add / Pair button */}
          {!showCreateForm ? (
            <button
              type="button"
              onClick={() => setShowCreateForm(true)}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Pair New ESP32 Scanner
            </button>
          ) : (
            <form
              onSubmit={handleCreateScanner}
              className="p-4 rounded-2xl bg-emerald-50/50 border border-emerald-200 space-y-3"
            >
              <h4 className="text-sm font-bold text-slate-900">New ESP32 Pairing</h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Scanner Name
                  </label>
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Kitchen ESP32"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Bluetooth Scanner Name
                  </label>
                  <input
                    type="text"
                    value={newBtName}
                    onChange={(e) => setNewBtName(e.target.value)}
                    placeholder="BCST-72"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Default Scan Action
                  </label>
                  <select
                    value={newDefaultAction}
                    onChange={(e) => setNewDefaultAction(e.target.value as 'remove' | 'add')}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="remove">Remove (-1)</option>
                    <option value="add">Add (+1)</option>
                  </select>
                </div>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  {creating ? 'Creating...' : 'Create Pairing Token'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="px-3 py-2 rounded-xl text-slate-600 hover:bg-slate-100 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Paired scanners list */}
          {loading && scanners.length === 0 ? (
            <p className="text-xs text-slate-400 py-4 text-center">Loading scanners...</p>
          ) : scanners.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">
              No ESP32 scanners paired yet. Tap <strong>Pair New ESP32 Scanner</strong> to generate a setup code.
            </div>
          ) : (
            <div className="space-y-3">
              {scanners.map((scanner) => {
                const online = isRecentlySeen(scanner.last_seen);
                const setupOpen = activeSetupId === scanner.id;
                const payload = buildPairingPayload(scanner);

                return (
                  <div
                    key={scanner.id}
                    className="p-4 rounded-2xl border border-slate-200/90 bg-white space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2.5 h-2.5 rounded-full ${
                              online ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'
                            }`}
                          />
                          <h4 className="font-bold text-sm text-slate-900">{scanner.name}</h4>
                          <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                            {scanner.bt_name || 'BCST-72'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500">
                          {online ? 'Online' : 'Offline'} • Last seen:{' '}
                          <span className="font-medium text-slate-700">
                            {formatRelativeTime(scanner.last_seen)}
                          </span>
                          {scanner.last_upc && (
                            <>
                              {' '}
                              • Last scan:{' '}
                              <span className="font-medium text-slate-700">
                                {scanner.last_item_name || scanner.last_upc}
                              </span>
                            </>
                          )}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleDefaultAction(scanner)}
                          title="Toggle default scan action"
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition ${
                            scanner.default_action === 'add'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {scanner.default_action === 'add' ? (
                            <>
                              <Plus className="h-3 w-3" /> Add (+1)
                            </>
                          ) : (
                            <>
                              <Minus className="h-3 w-3" /> Remove (-1)
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTestPing(scanner)}
                          disabled={testingId === scanner.id}
                          title="Test PocketBase ping endpoint"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          <Radio className="h-3.5 w-3.5" />
                          {testingId === scanner.id ? '...' : 'Ping'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveSetupId(setupOpen ? null : scanner.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                        >
                          <Wifi className="h-3.5 w-3.5" />
                          {setupOpen ? 'Hide Setup' : 'Phone Setup'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteScanner(scanner)}
                          title="Unpair scanner"
                          className="p-1.5 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {setupOpen && (
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3 text-xs text-slate-700">
                        <p className="font-bold text-slate-900">
                          Pair this ESP32 from your phone (iPhone or Android):
                        </p>
                        <ol className="list-decimal list-inside space-y-1.5 text-slate-600">
                          <li>
                            Tap <strong>Copy Pairing Code</strong> below.
                          </li>
                          <li>
                            Open your phone&apos;s Wi-Fi settings and connect to{' '}
                            <code className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-slate-900">
                              PantryScanner-XXXX
                            </code>
                            .
                          </li>
                          <li>
                            A setup page will pop up (or open{' '}
                            <a
                              href="http://192.168.4.1"
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-0.5 font-semibold text-emerald-700 underline"
                            >
                              http://192.168.4.1
                              <ExternalLink className="h-3 w-3" />
                            </a>
                            ).
                          </li>
                          <li>
                            Paste the pairing code, enter your home 2.4 GHz Wi-Fi name/password, and tap{' '}
                            <strong>Save &amp; Connect</strong>.
                          </li>
                        </ol>

                        <div className="space-y-2 pt-1">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => copyText(`payload-${scanner.id}`, payload)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                            >
                              {copiedKey === `payload-${scanner.id}` ? (
                                <>
                                  <Check className="h-3.5 w-3.5" /> Copied Pairing Code!
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" /> Copy Pairing Code
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => copyText(`token-${scanner.id}`, scanner.token)}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                            >
                              {copiedKey === `token-${scanner.id}` ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-emerald-600" /> Token Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" /> Copy Token Only
                                </>
                              )}
                            </button>
                          </div>
                          <pre className="p-2.5 rounded-xl bg-white border border-slate-200 text-[11px] font-mono text-slate-600 overflow-x-auto select-all">
                            {payload}
                          </pre>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
