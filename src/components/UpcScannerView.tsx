import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import {
  pb,
  PantryItemRecord,
  ItemUnitRecord,
  LocationRecord,
  findItemByUpc,
  getItemUpcs,
  normalizeUpc,
  LOCATION_COLORS,
} from '../lib/pb';
import { Esp32PairingPanel } from './Esp32PairingPanel';
import {
  ScanBarcode,
  Camera,
  CameraOff,
  Plus,
  Minus,
  SlidersHorizontal,
  Zap,
  CheckCircle2,
  AlertCircle,
  Undo2,
  Link2,
  PackagePlus,
  Keyboard,
  ImageUp,
  Layers,
  MapPin,
  Pencil,
  X,
  Check,
  Sparkles,
} from 'lucide-react';

export type ScannerMode = 'single' | 'manual';
export type SingleScanAction = 'remove' | 'add';

interface ScanLogEntry {
  id: string;
  timestamp: string;
  upc: string;
  itemId: string;
  itemName: string;
  unit: string;
  previousStock: number;
  newStock: number;
  delta: number;
  undone?: boolean;
}

interface UpcScannerViewProps {
  items: PantryItemRecord[];
  locations: LocationRecord[];
  onUpdateItemStock: (item: PantryItemRecord, newStock: number) => Promise<void>;
  onUpdateItemManual: (
    itemId: string,
    data: {
      in_stock: number;
      target_amount: number;
      location: string;
      upcs: string[];
    }
  ) => Promise<void>;
  onAttachUpcToItem: (item: PantryItemRecord, newUpc: string) => Promise<PantryItemRecord>;
  onOpenFullEditModal: (item: PantryItemRecord) => void;
  onCreateNewItemWithUpc: (upc: string) => void;
}

const SUPPORTED_BARCODE_FORMATS = [
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.QR_CODE,
];

function playBeep(type: 'success' | 'warning' = 'success') {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(type === 'success' ? 880 : 340, ctx.currentTime);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
  } catch {
    // Ignore audio context restrictions
  }
}

export const UpcScannerView: React.FC<UpcScannerViewProps> = ({
  items,
  locations,
  onUpdateItemStock,
  onUpdateItemManual,
  onAttachUpcToItem,
  onOpenFullEditModal,
  onCreateNewItemWithUpc,
}) => {
  // Two primary modes requested by user: 'single' vs 'manual'
  const [scannerMode, setScannerMode] = useState<ScannerMode>('single');
  const [singleAction, setSingleAction] = useState<SingleScanAction>('remove');

  // Camera state
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameras, setCameras] = useState<{ id: string; label: string }[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>(() => {
    try {
      return localStorage.getItem('pantry_selected_camera_id') || '';
    } catch {
      return '';
    }
  });
  const [manualUpcInput, setManualUpcInput] = useState('');
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'warning' | 'info';
    text: string;
  } | null>(null);

  // Manual Edit Mode state (when an item is scanned in 'manual' mode)
  const [manualEditTarget, setManualEditTarget] = useState<{
    item: PantryItemRecord;
    scannedUpc: string;
  } | null>(null);
  const [editInStock, setEditInStock] = useState<number>(0);
  const [editTargetAmount, setEditTargetAmount] = useState<number>(1);
  const [editLocationId, setEditLocationId] = useState<string>('');
  const [editUpcs, setEditUpcs] = useState<string[]>([]);
  const [newUpcForManual, setNewUpcForManual] = useState('');
  const [savingManual, setSavingManual] = useState(false);

  // Unrecognized UPC prompt state
  const [unrecognizedUpc, setUnrecognizedUpc] = useState<string | null>(null);
  const [selectedExistingItemId, setSelectedExistingItemId] = useState<string>('');
  const [linkingUpc, setLinkingUpc] = useState(false);

  // Activity Log for Single Scan Mode
  const [scanLogs, setScanLogs] = useState<ScanLogEntry[]>([]);

  // Refs for camera and debounce
  const html5QrCodeRef = useRef<Html5Qrcode | null>(null);
  const lastScanRef = useRef<{ code: string; time: number }>({ code: '', time: 0 });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Keep fresh reference to handler for Html5Qrcode callback
  const processScannedUpcRef = useRef<(rawCode: string) => Promise<void>>(async () => {});

  const openManualEditorForItem = useCallback((item: PantryItemRecord, scannedUpc: string) => {
    setManualEditTarget({ item, scannedUpc });
    setEditInStock(Number(item.in_stock ?? 0));
    setEditTargetAmount(Number(item.target_amount ?? 1));
    setEditLocationId(item.location || '');
    setEditUpcs(getItemUpcs(item));
    setNewUpcForManual('');
  }, []);

  const executeSingleScanAdjustment = useCallback(
    async (item: PantryItemRecord, scannedUpc: string) => {
      const currentStock = Number(item.in_stock ?? 0);
      const delta = singleAction === 'add' ? 1 : -1;
      const nextStock = Math.max(0, currentStock + delta);

      await onUpdateItemStock(item, nextStock);

      const entry: ScanLogEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        upc: scannedUpc,
        itemId: item.id,
        itemName: item.name,
        unit: item.unit || 'pcs',
        previousStock: currentStock,
        newStock: nextStock,
        delta: nextStock - currentStock,
      };

      setScanLogs((prev) => [entry, ...prev.slice(0, 19)]);
      setStatusMessage({
        type: 'success',
        text: `${singleAction === 'add' ? 'Added +1' : 'Removed -1'} "${item.name}" (${currentStock} → ${nextStock} ${item.unit || 'pcs'})`,
      });
    },
    [onUpdateItemStock, singleAction]
  );

  const handleBarcodeDetected = useCallback(
    async (rawCode: string) => {
      const code = normalizeUpc(rawCode);
      if (!code) return;

      // Debounce identical scans within 1.8 seconds
      const now = Date.now();
      if (lastScanRef.current.code === code && now - lastScanRef.current.time < 1800) {
        return;
      }
      lastScanRef.current = { code, time: now };

      // Check for unique individualized pack QR code (e.g. "UNIT:AB12CD")
      if (code.toUpperCase().startsWith('UNIT:')) {
        try {
          const unitRecord = await pb
            .collection('item_units')
            .getFirstListItem<ItemUnitRecord>(`code = "${code.replace(/"/g, '')}"`);
          const parentItem = items.find((i) => i.id === unitRecord.item);
          if (!parentItem) {
            playBeep('warning');
            setStatusMessage({
              type: 'warning',
              text: `Pack tag "${code}" references an item that wasn't found.`,
            });
            return;
          }

          setUnrecognizedUpc(null);
          if (scannerMode === 'manual') {
            playBeep('success');
            openManualEditorForItem(parentItem, code);
            setStatusMessage({
              type: 'info',
              text: `Scanned pack "${code}" (${parentItem.name}) — ready for manual edit.`,
            });
            return;
          }

          const currentStock = Number(parentItem.in_stock ?? 0);
          const alreadyConsumed = unitRecord.status === 'consumed';

          if (singleAction === 'remove' && alreadyConsumed) {
            playBeep('warning');
            setStatusMessage({
              type: 'warning',
              text: `Pack "${code}" (${parentItem.name}) was already marked as consumed.`,
            });
            return;
          }

          const nextStatus = singleAction === 'add' ? 'in_stock' : 'consumed';
          await pb.collection('item_units').update(unitRecord.id, {
            status: nextStatus,
            consumed_at: nextStatus === 'consumed' ? new Date().toISOString() : '',
          });

          const shouldChangeStock =
            (singleAction === 'remove' && !alreadyConsumed) ||
            (singleAction === 'add' && alreadyConsumed);
          const nextStock = shouldChangeStock
            ? Math.max(0, currentStock + (singleAction === 'add' ? 1 : -1))
            : currentStock;

          if (shouldChangeStock) {
            await onUpdateItemStock(parentItem, nextStock);
          }

          playBeep('success');
          if (navigator.vibrate) navigator.vibrate(60);

          const weightTag =
            unitRecord.weight && unitRecord.weight > 0
              ? ` (${unitRecord.weight} ${unitRecord.weight_unit || 'lb'})`
              : '';
          const entry: ScanLogEntry = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            timestamp: new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }),
            upc: code,
            itemId: parentItem.id,
            itemName: `${parentItem.name}${weightTag}`,
            unit: parentItem.unit || 'pcs',
            previousStock: currentStock,
            newStock: nextStock,
            delta: nextStock - currentStock,
          };
          setScanLogs((prev) => [entry, ...prev.slice(0, 19)]);
          setStatusMessage({
            type: 'success',
            text: `${singleAction === 'add' ? 'Restored' : 'Removed'} pack ${code} — "${parentItem.name}"${weightTag} (${currentStock} → ${nextStock})`,
          });
        } catch {
          playBeep('warning');
          setStatusMessage({
            type: 'warning',
            text: `Unique pack QR code "${code}" was not found in your freezer/pantry tags.`,
          });
        }
        return;
      }

      const matchedItem = findItemByUpc(items, code);

      if (!matchedItem) {
        playBeep('warning');
        if (navigator.vibrate) navigator.vibrate([80, 50, 80]);
        setUnrecognizedUpc(code);
        setSelectedExistingItemId(items[0]?.id || '');
        setStatusMessage({
          type: 'warning',
          text: `UPC "${code}" is not associated with any pantry item yet.`,
        });
        return;
      }

      // Matched an item!
      setUnrecognizedUpc(null);
      playBeep('success');
      if (navigator.vibrate) navigator.vibrate(60);

      if (scannerMode === 'single') {
        await executeSingleScanAdjustment(matchedItem, code);
      } else {
        openManualEditorForItem(matchedItem, code);
        setStatusMessage({
          type: 'info',
          text: `Scanned "${matchedItem.name}" (UPC: ${code}) — ready for manual edit below.`,
        });
      }
    },
    [items, scannerMode, executeSingleScanAdjustment, openManualEditorForItem]
  );

  useEffect(() => {
    processScannedUpcRef.current = handleBarcodeDetected;
  }, [handleBarcodeDetected]);

  const stopCamera = useCallback(async () => {
    if (html5QrCodeRef.current) {
      try {
        if (html5QrCodeRef.current.isScanning) {
          await html5QrCodeRef.current.stop();
        }
        html5QrCodeRef.current.clear();
      } catch {
        // Ignore stop errors
      }
      html5QrCodeRef.current = null;
    }
    setIsCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const pickPreferredCamera = useCallback(
    (devices: { id: string; label: string }[], preferredId?: string) => {
      if (devices.length === 0) return '';
      if (preferredId && devices.some((d) => d.id === preferredId)) return preferredId;
      const rear = devices.find((d) => /back|rear|environment/i.test(d.label));
      return (rear || devices[0]).id;
    },
    []
  );

  const refreshCameras = useCallback(
    async (preferredId?: string) => {
      try {
        const devices = await Html5Qrcode.getCameras();
        if (devices && devices.length > 0) {
          const normalized = devices.map((d, idx) => ({
            id: d.id,
            label: d.label || `Camera ${idx + 1}`,
          }));
          setCameras(normalized);
          setSelectedCameraId((prev) => {
            const next = pickPreferredCamera(normalized, preferredId || prev);
            try {
              if (next) localStorage.setItem('pantry_selected_camera_id', next);
            } catch {
              // Ignore storage errors
            }
            return next;
          });
          return normalized;
        }
      } catch {
        // Ignore enumeration errors (e.g. permissions not granted yet)
      }
      return [] as { id: string; label: string }[];
    },
    [pickPreferredCamera]
  );

  useEffect(() => {
    refreshCameras();
  }, [refreshCameras]);

  const startCamera = async (cameraIdOverride?: string) => {
    setCameraError(null);
    try {
      await stopCamera();
      const scanner = new Html5Qrcode('upc-camera-reader', {
        formatsToSupport: SUPPORTED_BARCODE_FORMATS,
        verbose: false,
      });
      html5QrCodeRef.current = scanner;

      let cameraConfig: string | MediaTrackConstraints =
        cameraIdOverride || selectedCameraId || '';

      if (!cameraConfig) {
        const discovered = await refreshCameras();
        if (discovered.length > 0) {
          cameraConfig = pickPreferredCamera(discovered);
        } else {
          cameraConfig = { facingMode: 'environment' };
        }
      }

      const scanConfig = {
        fps: 10,
        qrbox: { width: 260, height: 140 },
        aspectRatio: 1.5,
      };

      try {
        await scanner.start(
          cameraConfig,
          scanConfig,
          (decodedText) => {
            processScannedUpcRef.current(decodedText);
          },
          () => {
            // Frame without barcode
          }
        );
      } catch (primaryErr) {
        // Fallback: if a specific/rear camera failed on desktop, try any available camera
        if (typeof cameraConfig !== 'string') {
          const fallbackDevices = await refreshCameras();
          if (fallbackDevices.length === 0) throw primaryErr;
          await scanner.start(
            fallbackDevices[0].id,
            scanConfig,
            (decodedText) => {
              processScannedUpcRef.current(decodedText);
            },
            () => {}
          );
          setSelectedCameraId(fallbackDevices[0].id);
        } else {
          throw primaryErr;
        }
      }

      setIsCameraActive(true);
      // Re-enumerate so browser populates full camera labels after permission is granted
      refreshCameras(typeof cameraConfig === 'string' ? cameraConfig : undefined);
    } catch (err: any) {
      setIsCameraActive(false);
      const isInsecureContext =
        typeof window !== 'undefined' &&
        !window.isSecureContext &&
        window.location.hostname !== 'localhost' &&
        window.location.hostname !== '127.0.0.1';

      setCameraError(
        isInsecureContext
          ? 'Live camera streaming requires HTTPS or localhost on mobile browsers. Use the "Snap Barcode Photo" button below to scan directly with your phone camera!'
          : err?.message ||
              'Could not access camera. Check camera permissions or use "Snap Barcode Photo" / manual entry.'
      );
    }
  };

  const handleCameraChange = async (newCameraId: string) => {
    setSelectedCameraId(newCameraId);
    try {
      localStorage.setItem('pantry_selected_camera_id', newCameraId);
    } catch {
      // Ignore storage errors
    }
    if (isCameraActive) {
      await startCamera(newCameraId);
    }
  };

  const handlePhotoFileScan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCameraError(null);
    try {
      const tempScanner = new Html5Qrcode('upc-photo-reader-hidden', {
        formatsToSupport: SUPPORTED_BARCODE_FORMATS,
        verbose: false,
      });
      const decodedText = await tempScanner.scanFile(file, false);
      tempScanner.clear();
      await processScannedUpcRef.current(decodedText);
    } catch {
      setStatusMessage({
        type: 'warning',
        text: 'No clear UPC barcode detected in photo. Try moving closer to the barcode with good lighting.',
      });
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleManualUpcSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualUpcInput.trim()) return;
    const code = manualUpcInput.trim();
    setManualUpcInput('');
    await handleBarcodeDetected(code);
  };

  const handleUndoScanLog = async (entry: ScanLogEntry) => {
    if (entry.undone) return;
    const targetItem = items.find((i) => i.id === entry.itemId);
    if (!targetItem) return;

    await onUpdateItemStock(targetItem, entry.previousStock);
    setScanLogs((prev) =>
      prev.map((l) => (l.id === entry.id ? { ...l, undone: true } : l))
    );
    setStatusMessage({
      type: 'info',
      text: `Reverted "${entry.itemName}" stock back to ${entry.previousStock} ${entry.unit}.`,
    });
  };

  const handleSaveManualEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualEditTarget) return;
    setSavingManual(true);
    try {
      await onUpdateItemManual(manualEditTarget.item.id, {
        in_stock: Math.max(0, Number(editInStock) || 0),
        target_amount: Math.max(0, Number(editTargetAmount) || 0),
        location: editLocationId,
        upcs: editUpcs,
      });
      setStatusMessage({
        type: 'success',
        text: `Updated "${manualEditTarget.item.name}" (${editInStock} in stock, target ${editTargetAmount}).`,
      });
      setManualEditTarget(null);
    } finally {
      setSavingManual(false);
    }
  };

  const handleLinkUnrecognizedToExisting = async () => {
    if (!unrecognizedUpc || !selectedExistingItemId) return;
    const item = items.find((i) => i.id === selectedExistingItemId);
    if (!item) return;

    setLinkingUpc(true);
    try {
      const updated = await onAttachUpcToItem(item, unrecognizedUpc);
      const linkedCode = unrecognizedUpc;
      setUnrecognizedUpc(null);

      if (scannerMode === 'single') {
        await executeSingleScanAdjustment(updated, linkedCode);
      } else {
        openManualEditorForItem(updated, linkedCode);
      }
    } finally {
      setLinkingUpc(false);
    }
  };

  // Collect items that already have UPCs for quick-testing or reference
  const itemsWithUpcs = items.filter((i) => getItemUpcs(i).length > 0);

  return (
    <div className="space-y-6">
      {/* Hidden reader container for photo file scanning */}
      <div id="upc-photo-reader-hidden" className="hidden" />

      {/* Top Mode Selector Card */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-6 shadow-2xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <ScanBarcode className="h-5 w-5 text-emerald-600" />
              Mobile UPC Barcode Scanner
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Scan any UPC label associated with your pantry items. Multiple UPCs per product are supported.
            </p>
          </div>

          {/* 2 Primary Modes Switcher: Single Scan vs Manual Edit */}
          <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-2xl sm:w-80 shrink-0">
            <button
              type="button"
              onClick={() => {
                setScannerMode('single');
                setManualEditTarget(null);
              }}
              className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-bold transition cursor-pointer ${
                scannerMode === 'single'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Zap className="h-3.5 w-3.5 text-emerald-600" />
              Single Scan (±1)
            </button>

            <button
              type="button"
              onClick={() => setScannerMode('manual')}
              className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-bold transition cursor-pointer ${
                scannerMode === 'manual'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-sky-600" />
              Manual Edit
            </button>
          </div>
        </div>

        {/* Mode Configuration Banner */}
        {scannerMode === 'single' ? (
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              <span className="font-bold text-slate-900 block sm:inline">
                Single Scan Mode Active:
              </span>{' '}
              Each barcode scan immediately adjusts the matched product&apos;s stock count by 1.
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSingleAction('remove')}
                className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                  singleAction === 'remove'
                    ? 'bg-rose-600 text-white shadow-sm shadow-rose-600/25'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Minus className="h-3.5 w-3.5" />
                Remove 1 (-1 Stock)
              </button>

              <button
                type="button"
                onClick={() => setSingleAction('add')}
                className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                  singleAction === 'add'
                    ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/25'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Plus className="h-3.5 w-3.5" />
                Add 1 (+1 Stock)
              </button>
            </div>
          </div>
        ) : (
          <div className="p-4 rounded-2xl bg-sky-50/70 border border-sky-200/80 text-xs text-sky-900 flex items-center gap-2.5">
            <SlidersHorizontal className="h-4 w-4 text-sky-600 shrink-0" />
            <span>
              <strong>Manual Edit Mode Active:</strong> Scanning a barcode opens that product&apos;s
              stock count, target inventory amount, storage location, and UPC list for immediate
              editing.
            </span>
          </div>
        )}

        {/* Status Toast Banner */}
        {statusMessage && (
          <div
            className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-center justify-between gap-2 ${
              statusMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : statusMessage.type === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-sky-50 border-sky-200 text-sky-800'
            }`}
          >
            <div className="flex items-center gap-2">
              {statusMessage.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
              )}
              <span>{statusMessage.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Main Scanner Grid: Camera / Input on Left, Active Editor or Activity Log on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Camera Viewfinder + Photo Snap + Manual UPC Entry */}
        <div className="lg:col-span-6 space-y-4">
          <div className="bg-white rounded-3xl border border-slate-200/80 p-5 shadow-2xs space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Camera Barcode Scanner
              </span>

              <div className="flex items-center gap-2">
                {!isCameraActive ? (
                  <button
                    type="button"
                    onClick={() => startCamera()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-2xs transition cursor-pointer"
                  >
                    <Camera className="h-4 w-4" />
                    Start Live Camera
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold shadow-2xs transition cursor-pointer"
                  >
                    <CameraOff className="h-4 w-4" />
                    Stop Camera
                  </button>
                )}

                {/* Mobile Camera Snap Fallback (works on plain HTTP too!) */}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handlePhotoFileScan}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition cursor-pointer"
                  title="Take a photo of a barcode with your phone camera"
                >
                  <ImageUp className="h-4 w-4 text-slate-600" />
                  Snap Photo
                </button>
              </div>
            </div>

            {cameras.length > 0 && (
              <div className="flex items-center gap-2">
                <label
                  htmlFor="upc-camera-select"
                  className="text-[11px] font-semibold text-slate-500 shrink-0"
                >
                  Camera:
                </label>
                <select
                  id="upc-camera-select"
                  value={selectedCameraId}
                  onChange={(e) => handleCameraChange(e.target.value)}
                  className="flex-1 min-w-0 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  {cameras.map((cam) => (
                    <option key={cam.id} value={cam.id}>
                      {cam.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => refreshCameras()}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11px] font-semibold cursor-pointer shrink-0"
                  title="Refresh available cameras"
                >
                  Refresh
                </button>
              </div>
            )}

            {cameraError && (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-800 space-y-2">
                <p className="font-medium">{cameraError}</p>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-500 cursor-pointer"
                >
                  <Camera className="h-3.5 w-3.5" />
                  Open Phone Camera to Snap Barcode
                </button>
              </div>
            )}

            {/*Html5Qrcode Viewfinder Mount */}
            <div className="relative rounded-2xl overflow-hidden bg-slate-900 min-h-[220px] flex items-center justify-center border border-slate-800">
              <div id="upc-camera-reader" className="w-full" />
              {!isCameraActive && (
                <div className="text-center p-6 space-y-3">
                  <div className="h-12 w-12 rounded-2xl bg-slate-800 text-emerald-400 flex items-center justify-center mx-auto">
                    <ScanBarcode className="h-6 w-6" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-white">Camera is Standby</p>
                    <p className="text-xs text-slate-400 max-w-xs mx-auto mt-1">
                      Tap &ldquo;Start Live Camera&rdquo; to point your phone at a UPC barcode, or
                      use &ldquo;Snap Photo&rdquo; / manual entry below.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Manual / Hardware Scanner UPC Input */}
            <form onSubmit={handleManualUpcSubmit} className="pt-2">
              <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                <Keyboard className="h-3.5 w-3.5" />
                Type or Scan with Handheld/Bluetooth Scanner
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={manualUpcInput}
                  onChange={(e) => setManualUpcInput(e.target.value)}
                  placeholder="Enter UPC barcode (e.g., 041331024167)..."
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-mono focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <button
                  type="submit"
                  disabled={!manualUpcInput.trim()}
                  className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold transition cursor-pointer shrink-0"
                >
                  Submit UPC
                </button>
              </div>
            </form>

            {/* Quick Tap Associated UPC Chips for Fast Testing */}
            {itemsWithUpcs.length > 0 && (
              <div className="pt-3 border-t border-slate-100">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-2">
                  Tap an Existing Product UPC to Simulate Scan:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {itemsWithUpcs.map((item) =>
                    getItemUpcs(item).map((u) => (
                      <button
                        key={`${item.id}-${u}`}
                        type="button"
                        onClick={() => handleBarcodeDetected(u)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 text-slate-700 text-xs font-medium transition cursor-pointer border border-slate-200/60"
                      >
                        <ScanBarcode className="h-3 w-3 text-emerald-600" />
                        <span className="font-mono text-[11px]">{u}</span>
                        <span className="text-slate-400">({item.name})</span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Unrecognized UPC Handler, Manual Edit Panel, or Single Scan Log */}
        <div className="lg:col-span-6 space-y-4">
          {/* 1. Unrecognized UPC Card (Associate with existing item or create new) */}
          {unrecognizedUpc && (
            <div className="bg-white rounded-3xl border-2 border-amber-300 p-5 sm:p-6 shadow-md space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="h-10 w-10 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                    <Link2 className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Unrecognized UPC: <span className="font-mono text-amber-700">{unrecognizedUpc}</span>
                    </h3>
                    <p className="text-xs text-slate-500">
                      Associate this barcode with an existing pantry product (supports multiple UPCs per item) or add it as a new product.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setUnrecognizedUpc(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {items.length > 0 && (
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                    Link UPC to Existing Pantry Item
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={selectedExistingItemId}
                      onChange={(e) => setSelectedExistingItemId(e.target.value)}
                      className="flex-1 px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    >
                      {items.map((item) => {
                        const existingUpcs = getItemUpcs(item);
                        return (
                          <option key={item.id} value={item.id}>
                            {item.name} ({item.in_stock} in stock
                            {existingUpcs.length > 0 ? ` • ${existingUpcs.length} UPCs` : ''})
                          </option>
                        );
                      })}
                    </select>
                    <button
                      type="button"
                      disabled={linkingUpc || !selectedExistingItemId}
                      onClick={handleLinkUnrecognizedToExisting}
                      className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer shrink-0"
                    >
                      {linkingUpc
                        ? 'Linking...'
                        : scannerMode === 'single'
                        ? `Link & ${singleAction === 'add' ? '+1' : '-1'} Stock`
                        : 'Link & Edit Item'}
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between pt-1">
                <span className="text-xs text-slate-500">Is this a brand new item?</span>
                <button
                  type="button"
                  onClick={() => {
                    const code = unrecognizedUpc;
                    setUnrecognizedUpc(null);
                    onCreateNewItemWithUpc(code);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition cursor-pointer"
                >
                  <PackagePlus className="h-4 w-4" />
                  Create New Item with UPC
                </button>
              </div>
            </div>
          )}

          {/* 2. Manual Edit Mode Editor Panel */}
          {scannerMode === 'manual' && (
            <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-6 shadow-2xs">
              {!manualEditTarget ? (
                <div className="py-10 text-center space-y-2">
                  <div className="h-12 w-12 rounded-2xl bg-sky-50 text-sky-600 flex items-center justify-center mx-auto">
                    <SlidersHorizontal className="h-6 w-6" />
                  </div>
                  <h3 className="text-base font-bold text-slate-900">
                    Scan a UPC to Manually Edit Product
                  </h3>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    In Manual Edit mode, scanning a barcode loads the item here so you can set exact stock counts, target inventory amount, location, or UPCs.
                  </p>
                </div>
              ) : (
                <form onSubmit={handleSaveManualEdit} className="space-y-5">
                  <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
                    <div>
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-sky-50 text-sky-700 border border-sky-200">
                        Scanned UPC: {manualEditTarget.scannedUpc}
                      </span>
                      <h3 className="text-lg font-bold text-slate-900 mt-1">
                        {manualEditTarget.item.name}
                      </h3>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenFullEditModal(manualEditTarget.item)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Full Details
                    </button>
                  </div>

                  {/* Stock & Target Stepper Controls */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200">
                      <label className="block text-xs font-bold uppercase tracking-wider text-emerald-900 mb-2">
                        Currently In Stock ({manualEditTarget.item.unit || 'pcs'})
                      </label>
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setEditInStock((v) => Math.max(0, v - 1))}
                          className="h-10 w-10 rounded-xl bg-white border border-emerald-200 flex items-center justify-center text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                        >
                          <Minus className="h-4 w-4" />
                        </button>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={editInStock}
                          onChange={(e) => setEditInStock(Math.max(0, Number(e.target.value)))}
                          className="w-20 text-center font-bold text-lg bg-white border border-emerald-200 rounded-xl py-1.5"
                        />
                        <button
                          type="button"
                          onClick={() => setEditInStock((v) => v + 1)}
                          className="h-10 w-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center hover:bg-emerald-500 cursor-pointer"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-slate-100 border border-slate-200">
                      <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
                        Target Inventory Amount
                      </label>
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setEditTargetAmount((v) => Math.max(0, v - 1))}
                          className="h-10 w-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-200 cursor-pointer"
                        >
                          <Minus className="h-4 w-4" />
                        </button>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={editTargetAmount}
                          onChange={(e) => setEditTargetAmount(Math.max(0, Number(e.target.value)))}
                          className="w-20 text-center font-bold text-lg bg-white border border-slate-200 rounded-xl py-1.5"
                        />
                        <button
                          type="button"
                          onClick={() => setEditTargetAmount((v) => v + 1)}
                          className="h-10 w-10 rounded-xl bg-slate-800 text-white flex items-center justify-center hover:bg-slate-700 cursor-pointer"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Storage Location */}
                  <div>
                    <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                      <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                      Storage Location
                    </label>
                    <select
                      value={editLocationId}
                      onChange={(e) => setEditLocationId(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    >
                      <option value="">— Unassigned Location —</option>
                      {locations.map((loc) => (
                        <option key={loc.id} value={loc.id}>
                          {loc.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Associated UPCs list */}
                  <div>
                    <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                      <ScanBarcode className="h-3.5 w-3.5 text-emerald-600" />
                      Associated UPC Labels ({editUpcs.length})
                    </label>
                    <div className="flex flex-wrap gap-1.5 mb-2">
                      {editUpcs.map((u) => (
                        <span
                          key={u}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 text-xs font-mono"
                        >
                          {u}
                          <button
                            type="button"
                            onClick={() =>
                              setEditUpcs((prev) => prev.filter((code) => code !== u))
                            }
                            className="text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newUpcForManual}
                        onChange={(e) => setNewUpcForManual(e.target.value)}
                        placeholder="Add another UPC barcode for this item..."
                        className="flex-1 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const c = normalizeUpc(newUpcForManual);
                          if (c && !editUpcs.includes(c)) {
                            setEditUpcs((prev) => [...prev, c]);
                            setNewUpcForManual('');
                          }
                        }}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        + Add UPC
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setManualEditTarget(null)}
                      className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingManual}
                      className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-sm cursor-pointer"
                    >
                      <Check className="h-4 w-4" />
                      {savingManual ? 'Saving...' : 'Save Item Changes'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* 3. Single Scan Activity Feed */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-6 shadow-2xs space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Zap className="h-4 w-4 text-emerald-600" />
                Recent Single-Scan Activity
              </h3>
              {scanLogs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setScanLogs([])}
                  className="text-xs text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  Clear Log
                </button>
              )}
            </div>

            {scanLogs.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                No scans recorded in this session yet. Scan a UPC barcode to see instant stock updates here.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                {scanLogs.map((log) => (
                  <div
                    key={log.id}
                    className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                      log.undone
                        ? 'bg-slate-50 border-slate-200 opacity-60'
                        : 'bg-white border-slate-200/80'
                    }`}
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                            log.delta > 0
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {log.delta > 0 ? `+${log.delta}` : log.delta}
                        </span>
                        <span className="font-bold text-sm text-slate-900">{log.itemName}</span>
                        <span className="text-[11px] font-mono text-slate-400">({log.upc})</span>
                      </div>
                      <p className="text-xs text-slate-500">
                        Stock: {log.previousStock} →{' '}
                        <strong className="text-slate-900">
                          {log.newStock} {log.unit}
                        </strong>{' '}
                        • {log.timestamp}
                      </p>
                    </div>

                    {!log.undone ? (
                      <button
                        type="button"
                        onClick={() => handleUndoScanLog(log)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition cursor-pointer shrink-0"
                      >
                        <Undo2 className="h-3.5 w-3.5" />
                        Undo
                      </button>
                    ) : (
                      <span className="text-[11px] italic text-slate-400">Undone</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Hardware ESP32 + Inateck BCST-72 Pairing Panel */}
      <Esp32PairingPanel />
    </div>
  );
};
