/// <reference path="../pb_data/types.d.ts" />

// Custom endpoints for paired hardware barcode scanners (e.g. ESP32 + Inateck BCST-72).
// NOTE: In PocketBase v0.25 (Goja), each routerAdd handler runs in its own isolated
// scope, so helper functions MUST be defined inside each handler.
//
// 1. POST /api/pantry/scanner-ping
//    Updates last_seen on the paired scanner record so the web app shows "Online".
//    Header: X-Scanner-Token: <scanner token>
//
// 2. POST /api/pantry/scan
//    Headers:
//      Content-Type: application/json
//      X-Scanner-Token: <scanner token from the "scanners" collection OR SCANNER_API_TOKEN env var>
//      (or standard Authorization: Bearer <user-jwt>)
//    Body:
//      { "upc": "012345678905", "action": "remove" | "add", "amount": 1 }

routerAdd("POST", "/api/pantry/scanner-ping", (e) => {
  function extractScannerToken(headers, body) {
    return String(
      (headers && (headers["x_scanner_token"] || headers["x-scanner-token"])) ||
        (body && body.token) ||
        ""
    ).trim();
  }

  function findScannerByToken(app, token) {
    if (!token) return null;
    try {
      return app.findFirstRecordByData("scanners", "token", token);
    } catch (_) {
      return null;
    }
  }

  const info = e.requestInfo();
  const body = info.body || {};
  const headers = info.headers || {};
  const token = extractScannerToken(headers, body);

  if (!token) {
    return e.json(401, { ok: false, error: "Missing X-Scanner-Token." });
  }

  const scanner = findScannerByToken(e.app, token);
  if (!scanner) {
    return e.json(401, { ok: false, error: "Unknown scanner token." });
  }

  const nowIso = new Date().toISOString();
  scanner.set("last_seen", nowIso);
  e.app.save(scanner);

  return e.json(200, {
    ok: true,
    scannerId: scanner.id,
    name: scanner.getString("name"),
    defaultAction: scanner.getString("default_action") || "remove",
    lastSeen: nowIso,
  });
});

routerAdd("POST", "/api/pantry/scan", (e) => {
  function extractScannerToken(headers, body) {
    return String(
      (headers && (headers["x_scanner_token"] || headers["x-scanner-token"])) ||
        (body && body.token) ||
        ""
    ).trim();
  }

  function findScannerByToken(app, token) {
    if (!token) return null;
    try {
      return app.findFirstRecordByData("scanners", "token", token);
    } catch (_) {
      return null;
    }
  }

  function logStockEvent(app, itemRecord, previousStock, newStock, source, unitCode) {
    const delta = newStock - previousStock;
    if (delta === 0) return;
    try {
      const col = app.findCollectionByNameOrId("stock_events");
      const evt = new Record(col);
      evt.set("item", itemRecord.id);
      evt.set("item_name", itemRecord.getString("name"));
      evt.set("action", delta > 0 ? "add" : "remove");
      evt.set("amount", Math.abs(delta));
      evt.set("delta", delta);
      evt.set("previous_stock", previousStock);
      evt.set("new_stock", newStock);
      evt.set("source", source || "esp32");
      if (unitCode) evt.set("unit_code", unitCode);
      evt.set("user", itemRecord.getString("user"));
      app.save(evt);
    } catch (_) {
      // Non-fatal if stock_events migration hasn't been applied yet
    }
  }

  function normalizeUpc(raw) {
    return String(raw || "").trim().replace(/\s+/g, "");
  }

  function extractUpcs(record) {
    const raw = record.get("upcs");
    if (!raw) return [];
    if (Array.isArray(raw)) {
      return raw.map((u) => String(u).trim()).filter(Boolean);
    }
    try {
      const parsed = JSON.parse(String(raw));
      if (Array.isArray(parsed)) {
        return parsed.map((u) => String(u).trim()).filter(Boolean);
      }
    } catch (_) {
      // Ignore invalid JSON
    }
    return [];
  }

  const info = e.requestInfo();
  const body = info.body || {};
  const headers = info.headers || {};

  // 1. Authenticate via:
  //    a) Logged-in PocketBase user JWT,
  //    b) Paired scanner token from the `scanners` collection (recommended), or
  //    c) Static SCANNER_API_TOKEN environment variable (legacy fallback).
  const providedToken = extractScannerToken(headers, body);
  const scannerRecord = findScannerByToken(e.app, providedToken);
  const envToken = ($os.getenv("SCANNER_API_TOKEN") || "").trim();
  const hasEnvToken = envToken.length > 0 && providedToken === envToken;
  const hasUserAuth = !!e.auth;

  if (!hasUserAuth && !scannerRecord && !hasEnvToken) {
    return e.json(401, {
      ok: false,
      error: "Unauthorized. Provide a valid paired scanner token (X-Scanner-Token) or user session.",
    });
  }

  // 2. Validate input payload
  const upc = normalizeUpc(body.upc);
  if (!upc) {
    return e.json(400, { ok: false, error: "Missing 'upc' field." });
  }

  const defaultAction =
    (scannerRecord && (scannerRecord.getString("default_action") || "remove")) || "remove";
  const action = String(body.action || defaultAction).toLowerCase().trim();
  if (action !== "add" && action !== "remove") {
    return e.json(400, { ok: false, error: "Invalid 'action'. Use 'add' or 'remove'." });
  }

  const rawAmount = Number(body.amount);
  const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? rawAmount : 1;

  // 3. Determine which user's pantry to search
  let targetUserId = "";
  if (scannerRecord) {
    targetUserId = scannerRecord.getString("user");
  } else if (hasUserAuth) {
    targetUserId = e.auth.id;
  } else {
    const envUserId = ($os.getenv("SCANNER_USER_ID") || "").trim();
    const envUserEmail = ($os.getenv("SCANNER_USER_EMAIL") || "").trim();

    if (envUserId) {
      targetUserId = envUserId;
    } else if (envUserEmail) {
      try {
        const userRecord = e.app.findAuthRecordByEmail("users", envUserEmail);
        targetUserId = userRecord.id;
      } catch (_) {
        return e.json(404, { ok: false, error: "Configured SCANNER_USER_EMAIL not found." });
      }
    }
  }

  // 4. First check if this is a unique individualized pack QR code (e.g. "UNIT:AB12CD")
  let unitRecord = null;
  if (upc.toUpperCase().startsWith("UNIT:")) {
    try {
      const candidate = e.app.findFirstRecordByData("item_units", "code", upc);
      if (candidate && (!targetUserId || candidate.getString("user") === targetUserId)) {
        unitRecord = candidate;
      }
    } catch (_) {
      // Not found in item_units
    }

    if (!unitRecord) {
      if (scannerRecord) {
        scannerRecord.set("last_seen", new Date().toISOString());
        scannerRecord.set("last_upc", upc);
        scannerRecord.set("last_item_name", "Unknown Pack Tag");
        e.app.save(scannerRecord);
      }
      return e.json(404, {
        ok: false,
        error: "Unique pack QR code not found.",
        upc: upc,
      });
    }

    const parentItem = e.app.findRecordById("items", unitRecord.getString("item"));
    const previousStock = Number(parentItem.get("in_stock") || 0);
    const currentStatus = unitRecord.getString("status") || "in_stock";
    let newStock = previousStock;

    if (action === "remove") {
      if (currentStatus === "consumed") {
        return e.json(409, {
          ok: false,
          alreadyConsumed: true,
          error: "This pack was already marked as consumed.",
          upc: upc,
          name: parentItem.getString("name"),
          consumedAt: unitRecord.getString("consumed_at"),
        });
      }
      unitRecord.set("status", "consumed");
      unitRecord.set("consumed_at", new Date().toISOString());
      e.app.save(unitRecord);
      newStock = Math.max(0, previousStock - 1);
    } else {
      unitRecord.set("status", "in_stock");
      unitRecord.set("consumed_at", "");
      e.app.save(unitRecord);
      if (currentStatus === "consumed") {
        newStock = previousStock + 1;
      }
    }

    parentItem.set("in_stock", newStock);
    e.app.save(parentItem);
    logStockEvent(e.app, parentItem, previousStock, newStock, "esp32_unit", upc);

    if (scannerRecord) {
      scannerRecord.set("last_seen", new Date().toISOString());
      scannerRecord.set("last_upc", upc);
      scannerRecord.set("last_item_name", parentItem.getString("name"));
      e.app.save(scannerRecord);
    }

    return e.json(200, {
      ok: true,
      kind: "unit",
      unitId: unitRecord.id,
      unitCode: unitRecord.getString("code"),
      weight: unitRecord.get("weight") || null,
      weightUnit: unitRecord.getString("weight_unit") || "lb",
      expiresAt: unitRecord.getString("expires_at") || "",
      id: parentItem.id,
      name: parentItem.getString("name"),
      unit: parentItem.getString("unit") || "pcs",
      upc: upc,
      action: action,
      previousStock: previousStock,
      newStock: newStock,
    });
  }

  // 5. Find the matching item using exact or leading-zero-normalized UPC match
  const cleanNoLeadingZero = upc.replace(/^0+/, "");
  const items = targetUserId
    ? e.app.findAllRecords("items", $dbx.hashExp({ user: targetUserId }))
    : e.app.findAllRecords("items");

  let matched = null;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item) continue;
    const upcs = extractUpcs(item);
    const hit = upcs.some((u) => {
      const normU = normalizeUpc(u);
      const normUNoLeadingZero = normU.replace(/^0+/, "");
      return (
        normU === upc ||
        (cleanNoLeadingZero.length >= 8 && normUNoLeadingZero === cleanNoLeadingZero)
      );
    });
    if (hit) {
      matched = item;
      break;
    }
  }

  // Record heartbeat & last UPC on the paired scanner even if item isn't found
  if (scannerRecord) {
    scannerRecord.set("last_seen", new Date().toISOString());
    scannerRecord.set("last_upc", upc);
    scannerRecord.set("last_item_name", matched ? matched.getString("name") : "Unrecognized UPC");
    e.app.save(scannerRecord);
  }

  if (!matched) {
    return e.json(404, {
      ok: false,
      error: "UPC not associated with any pantry item.",
      upc: upc,
    });
  }

  // 6. Update stock atomically
  const previousStock = Number(matched.get("in_stock") || 0);
  const delta = action === "add" ? amount : -amount;
  const newStock = Math.max(0, previousStock + delta);

  matched.set("in_stock", newStock);
  e.app.save(matched);
  logStockEvent(e.app, matched, previousStock, newStock, "esp32", upc);

  return e.json(200, {
    ok: true,
    kind: "item",
    id: matched.id,
    name: matched.getString("name"),
    unit: matched.getString("unit") || "pcs",
    upc: upc,
    action: action,
    previousStock: previousStock,
    newStock: newStock,
  });
});
