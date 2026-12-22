/*
 * Pantry Barcode Scanner Bridge for ELEGOO ESP-WROOM-32 + Inateck BCST-72
 * With Phone Captive-Portal Pairing, Local Status Dashboard & NVS Storage
 *
 * Uses ONLY built-in ESP32 Arduino Core libraries (no extra installs!):
 *   - WiFi.h, WiFiClientSecure.h, HTTPClient.h
 *   - BluetoothSerial.h
 *   - Preferences.h
 *   - WebServer.h, DNSServer.h, ESPmDNS.h
 *
 * Arduino IDE Settings (use Arduino IDE 2.x!):
 *   - Board: "ESP32 Dev Module"
 *   - Partition Scheme: "Huge APP (3MB No OTA/1MB SPIFFS)"
 *     (Required when using Wi-Fi + Bluetooth Classic + WebServer together)
 *   - Serial Monitor Baud: 115200
 *
 * Two Web Interfaces:
 *   1. Setup Mode (first boot or hold BOOT button on GPIO 0 for 3s):
 *        Hotspot "PantryScanner-XXXX" -> http://192.168.4.1
 *   2. Connected Mode (on your home Wi-Fi):
 *        http://<esp32-ip>/  OR  http://pantryscanner.local/
 *        - Live Wi-Fi, Bluetooth SPP & PocketBase connection status
 *        - Test Scan tool (type or scan any UPC / QR code)
 *        - Send Ping button to verify server communication
 *        - Update settings / paste a new Pairing Code / Factory Reset
 */

#include "sdkconfig.h"
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <BluetoothSerial.h>
#include <Preferences.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <ESPmDNS.h>

#if !defined(CONFIG_BT_ENABLED) || !defined(CONFIG_BLUEDROID_ENABLED)
#error Bluetooth Classic is not enabled! Use Arduino IDE 2.x and select "ESP32 Dev Module".
#endif

// ========================= HARDWARE PINS =========================
const int RESET_BUTTON_PIN = 0;   // Built-in BOOT button on ESP-WROOM-32
const int STATUS_LED_PIN   = 2;   // Built-in blue LED
const int MODE_SWITCH_PIN  = 4;   // Optional: tie to GND to force "add" (+1)
const int BUZZER_PIN       = -1;  // Set to 15 (or another GPIO) for an active buzzer

// ========================= TIMING SETTINGS =======================
const unsigned long DUPLICATE_DEBOUNCE_MS = 1500;
const unsigned long SCAN_LINE_TIMEOUT_MS  = 150;
const unsigned long WIFI_RETRY_MS         = 5000;
const unsigned long BT_RETRY_MS           = 5000;
const unsigned long PING_INTERVAL_MS      = 5UL * 60UL * 1000UL;  // 5 minutes
const unsigned long RESET_HOLD_MS         = 3000;

// ======================= SAVED CONFIG (NVS) ======================
Preferences prefs;
String cfgWifiSsid = "";
String cfgWifiPass = "";
String cfgScanUrl  = "";  // e.g. https://pantry.a13.in/api/pantry/scan
String cfgToken    = "";  // e.g. ps_...
String cfgBtName   = "BCST-72";

// ========================= RUNTIME STATE =========================
bool setupMode = false;
WebServer server(80);
DNSServer dnsServer;
const byte DNS_PORT = 53;

BluetoothSerial SerialBT;

String scanBuffer = "";
unsigned long lastCharAt = 0;
String lastScannedCode = "";
unsigned long lastScannedAt = 0;

unsigned long lastWifiAttempt = 0;
unsigned long lastBtAttempt = 0;
unsigned long lastPingAt = 0;
unsigned long resetPressedAt = 0;
unsigned long lastSetupBlink = 0;
bool wasBtConnected = false;

// Telemetry shown on the live status dashboard
int    lastPingHttpCode = 0;
String lastPingResult   = "Not pinged yet";
String lastScanResult   = "No scans yet";
int    lastScanHttpCode = 0;
String lastScanUpc      = "";
unsigned long totalScansSent = 0;

// ======================= CAPTIVE PORTAL HTML =====================
const char SETUP_HTML[] PROGMEM = R"rawliteral(
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pantry Scanner Setup</title>
<style>
  *{box-sizing:border-box}
  body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:18px}
  .card{max-width:440px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:18px;padding:20px;box-shadow:0 4px 16px rgba(15,23,42,.06)}
  h1{font-size:20px;margin:0 0 6px}
  p.sub{font-size:13px;color:#64748b;margin:0 0 18px}
  label{display:block;font-size:12px;font-weight:700;color:#334155;margin:12px 0 5px}
  input,textarea{width:100%;padding:10px 12px;border:1px solid #cbd5e1;border-radius:12px;font-size:14px;background:#fff;color:#0f172a}
  textarea{font-family:monospace;font-size:12px;min-height:68px;resize:vertical}
  .hint{font-size:11px;color:#64748b;margin-top:4px}
  button{width:100%;margin-top:18px;padding:13px;border:0;border-radius:12px;background:#059669;color:#fff;font-size:15px;font-weight:700;cursor:pointer}
  .ok{display:none;margin-top:10px;padding:8px 10px;border-radius:10px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;font-size:12px}
  .divider{height:1px;background:#e2e8f0;margin:18px 0 8px}
</style>
</head>
<body>
<div class="card">
  <h1>Pantry ESP32 Setup</h1>
  <p class="sub">Paste your pairing code from the Pantry web app, then enter your home 2.4 GHz Wi-Fi details.</p>
  <label for="pairing">One-Tap Pairing Code (from Pantry app)</label>
  <textarea id="pairing" placeholder='{"url":"https://pantry.a13.in/api/pantry/scan","token":"ps_...","bt":"BCST-72"}'></textarea>
  <div id="parsedMsg" class="ok">Pairing code loaded! Just enter your Wi-Fi below.</div>
  <div class="divider"></div>
  <form method="POST" action="/save">
    <label for="ssid">Home Wi-Fi Name (2.4 GHz)</label>
    <input id="ssid" name="ssid" required autocomplete="off" value="%SSID%">
    <label for="pass">Home Wi-Fi Password</label>
    <input id="pass" name="pass" type="password" autocomplete="off" placeholder="Leave blank if open">
    <label for="url">PocketBase Scan URL</label>
    <input id="url" name="url" required placeholder="https://pantry.a13.in/api/pantry/scan" value="%URL%">
    <label for="token">Scanner Token</label>
    <input id="token" name="token" placeholder="ps_..." value="%TOKEN%">
    <label for="bt">Bluetooth Scanner Name</label>
    <input id="bt" name="bt" required placeholder="BCST-72" value="%BT%">
    <div class="hint">Make sure the Inateck BCST-72 is switched to Bluetooth SPP Mode.</div>
    <button type="submit">Save &amp; Connect</button>
  </form>
</div>
<script>
document.getElementById('pairing').addEventListener('input', function() {
  var raw = this.value.trim();
  if (!raw || raw[0] !== '{') return;
  try {
    var d = JSON.parse(raw);
    if (d.url) document.getElementById('url').value = d.url;
    if (d.token) document.getElementById('token').value = d.token;
    if (d.bt) document.getElementById('bt').value = d.bt;
    document.getElementById('parsedMsg').style.display = 'block';
  } catch (e) {}
});
</script>
</body>
</html>
)rawliteral";

const char SAVED_HTML[] PROGMEM = R"rawliteral(
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Saved!</title>
<style>
  body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;text-align:center}
  .card{max-width:420px;margin:20px auto;background:#fff;border:1px solid #a7f3d0;border-radius:18px;padding:24px}
  h1{color:#059669;font-size:22px;margin:0 0 10px}
  p{font-size:14px;color:#475569;line-height:1.5}
</style>
</head>
<body>
<div class="card">
  <h1>Saved &amp; Restarting!</h1>
  <p>Your ESP32 is rebooting and connecting to your Wi-Fi now.<br><br>
  Once connected, open <strong>http://pantryscanner.local</strong> (or the ESP32's IP address) for the live status &amp; test dashboard.</p>
</div>
</body>
</html>
)rawliteral";

// =================== CONNECTED STATUS DASHBOARD ==================
const char DASHBOARD_HTML[] PROGMEM = R"rawliteral(
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>PantryKeeper ESP32 Dashboard</title>
<style>
  *{box-sizing:border-box}
  body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#f1f5f9;color:#0f172a;margin:0;padding:16px}
  .wrap{max-width:680px;margin:0 auto;display:grid;gap:14px}
  .card{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:16px;box-shadow:0 2px 8px rgba(15,23,42,.04)}
  .top{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
  h1{font-size:19px;margin:0}
  h2{font-size:14px;margin:0 0 10px;text-transform:uppercase;letter-spacing:.04em;color:#475569}
  .sub{font-size:12px;color:#64748b;margin:2px 0 0}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px}
  .stat{background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:10px 12px}
  .stat .k{font-size:11px;color:#64748b;font-weight:700;text-transform:uppercase}
  .stat .v{font-size:14px;font-weight:800;margin-top:3px;word-break:break-word}
  .pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700}
  .green{background:#d1fae5;color:#065f46}
  .amber{background:#fef3c7;color:#92400e}
  .red{background:#fee2e2;color:#991b1b}
  label{display:block;font-size:12px;font-weight:700;color:#334155;margin:10px 0 4px}
  input,select,textarea{width:100%;padding:9px 11px;border:1px solid #cbd5e1;border-radius:10px;font-size:14px;background:#fff}
  textarea{font-family:monospace;font-size:12px;min-height:60px}
  .row{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
  button{padding:9px 14px;border:0;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;background:#059669;color:#fff}
  button.dark{background:#0f172a}
  button.gray{background:#e2e8f0;color:#0f172a}
  button.danger{background:#dc2626}
  pre{background:#0f172a;color:#e2e8f0;padding:10px 12px;border-radius:10px;font-size:11.5px;overflow-x:auto;margin:10px 0 0;white-space:pre-wrap;word-break:break-word}
  details summary{cursor:pointer;font-size:13px;font-weight:700;color:#0f172a}
</style>
</head>
<body>
<div class="wrap">
  <div class="card top">
    <div>
      <h1>PantryKeeper ESP32 Bridge</h1>
      <p class="sub" id="subtitle">Loading status...</p>
    </div>
    <div class="row" style="margin:0">
      <button class="gray" onclick="refreshStatus()">Refresh</button>
      <button class="dark" onclick="sendPing()">Send Ping</button>
    </div>
  </div>

  <div class="card">
    <h2>Live Status</h2>
    <div class="grid">
      <div class="stat"><div class="k">Wi-Fi</div><div class="v" id="stWifi">—</div></div>
      <div class="stat"><div class="k">Bluetooth Scanner</div><div class="v" id="stBt">—</div></div>
      <div class="stat"><div class="k">Last Ping</div><div class="v" id="stPing">—</div></div>
      <div class="stat"><div class="k">Scans Sent</div><div class="v" id="stCount">0</div></div>
    </div>
    <div style="margin-top:10px;font-size:12px;color:#475569">
      <div><strong>Server:</strong> <code id="stUrl">—</code></div>
      <div style="margin-top:4px"><strong>Last Scan:</strong> <span id="stLastScan">—</span></div>
    </div>
  </div>

  <div class="card">
    <h2>Test Barcode / QR Scan</h2>
    <div class="row" style="margin-top:0">
      <input id="testUpc" style="flex:2;min-width:160px" placeholder="Enter or scan UPC / UNIT:XXXXXX" />
      <select id="testAction" style="flex:1;min-width:120px">
        <option value="">App Default</option>
        <option value="remove">Remove (-1)</option>
        <option value="add">Add (+1)</option>
      </select>
      <button onclick="sendTestScan()">Send Test Scan</button>
    </div>
    <pre id="testOut">Ready. Enter a UPC or QR code above and click "Send Test Scan".</pre>
  </div>

  <div class="card">
    <details>
      <summary>Settings &amp; Re-Pair Device</summary>
      <label for="pairing">Paste One-Tap Pairing Code (optional)</label>
      <textarea id="pairing" placeholder='{"url":"https://pantry.a13.in/api/pantry/scan","token":"ps_...","bt":"BCST-72"}'></textarea>
      <form method="POST" action="/save">
        <label>Wi-Fi Name (2.4 GHz)</label>
        <input id="ssid" name="ssid" required value="%SSID%">
        <label>Wi-Fi Password (leave blank to keep current password)</label>
        <input id="pass" name="pass" type="password" placeholder="Keep existing password">
        <label>PocketBase Scan URL</label>
        <input id="url" name="url" required value="%URL%">
        <label>Scanner Token</label>
        <input id="token" name="token" value="%TOKEN%">
        <label>Bluetooth Scanner Name</label>
        <input id="bt" name="bt" required value="%BT%">
        <div class="row">
          <button type="submit">Save &amp; Restart</button>
          <button type="button" class="danger" onclick="factoryReset()">Factory Reset</button>
        </div>
      </form>
    </details>
  </div>
</div>

<script>
function pill(ok, t){return '<span class="pill '+(ok?'green':'red')+'">'+t+'</span>';}
async function refreshStatus(){
  try{
    const r = await fetch('/api/status');
    const s = await r.json();
    document.getElementById('subtitle').textContent = 'IP: ' + s.ip + ' · Uptime: ' + s.uptimeSec + 's · RSSI: ' + s.rssi + ' dBm';
    document.getElementById('stWifi').innerHTML = pill(s.wifiConnected, s.wifiConnected ? s.ssid : 'Offline');
    document.getElementById('stBt').innerHTML = pill(s.btConnected, s.btConnected ? s.btName + ' (OK)' : 'Waiting...');
    document.getElementById('stPing').innerHTML = s.lastPingCode >= 200 && s.lastPingCode < 300
      ? pill(true, 'HTTP ' + s.lastPingCode)
      : (s.lastPingCode ? pill(false, 'HTTP ' + s.lastPingCode) : '<span class="pill amber">Pending</span>');
    document.getElementById('stCount').textContent = s.totalScans;
    document.getElementById('stUrl').textContent = s.scanUrl || '—';
    document.getElementById('stLastScan').textContent = (s.lastScanUpc ? s.lastScanUpc + ' -> ' : '') + s.lastScanResult;
  }catch(e){
    document.getElementById('subtitle').textContent = 'Could not reach ESP32 status API';
  }
}
async function sendPing(){
  document.getElementById('testOut').textContent = 'Sending ping...';
  const r = await fetch('/api/ping', {method:'POST'});
  document.getElementById('testOut').textContent = await r.text();
  refreshStatus();
}
async function sendTestScan(){
  const upc = document.getElementById('testUpc').value.trim();
  const action = document.getElementById('testAction').value;
  if(!upc){document.getElementById('testOut').textContent='Please enter a UPC or QR code.';return;}
  document.getElementById('testOut').textContent = 'Sending scan ' + upc + '...';
  const r = await fetch('/api/test-scan', {
    method:'POST',
    headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:'upc='+encodeURIComponent(upc)+'&action='+encodeURIComponent(action)
  });
  document.getElementById('testOut').textContent = await r.text();
  refreshStatus();
}
async function factoryReset(){
  if(!confirm('Clear saved Wi-Fi and token and reboot into Setup Hotspot mode?')) return;
  await fetch('/api/reset', {method:'POST'});
  alert('Resetting into PantryScanner-XXXX setup mode.');
}
document.getElementById('pairing').addEventListener('input', function(){
  const raw = this.value.trim();
  if(!raw || raw[0] !== '{') return;
  try{
    const d = JSON.parse(raw);
    if(d.url) document.getElementById('url').value = d.url;
    if(d.token) document.getElementById('token').value = d.token;
    if(d.bt) document.getElementById('bt').value = d.bt;
  }catch(e){}
});
refreshStatus();
setInterval(refreshStatus, 5000);
</script>
</body>
</html>
)rawliteral";

// ======================= HELPER FUNCTIONS ========================
void blinkLed(int count, int onMs = 80, int offMs = 80) {
  for (int i = 0; i < count; i++) {
    digitalWrite(STATUS_LED_PIN, HIGH);
    delay(onMs);
    digitalWrite(STATUS_LED_PIN, LOW);
    if (i < count - 1) delay(offMs);
  }
}

void beepFeedback(bool success) {
  if (BUZZER_PIN < 0) return;
  if (success) {
    digitalWrite(BUZZER_PIN, HIGH);
    delay(90);
    digitalWrite(BUZZER_PIN, LOW);
  } else {
    for (int i = 0; i < 2; i++) {
      digitalWrite(BUZZER_PIN, HIGH);
      delay(140);
      digitalWrite(BUZZER_PIN, LOW);
      delay(90);
    }
  }
}

String htmlEscape(const String& s) {
  String out = s;
  out.replace("&", "&amp;");
  out.replace("<", "&lt;");
  out.replace(">", "&gt;");
  out.replace("\"", "&quot;");
  return out;
}

String jsonEscape(const String& s) {
  String out = s;
  out.replace("\\", "\\\\");
  out.replace("\"", "\\\"");
  out.replace("\n", " ");
  out.replace("\r", " ");
  return out;
}

void loadConfig() {
  prefs.begin("pantry", true);
  cfgWifiSsid = prefs.getString("ssid", "");
  cfgWifiPass = prefs.getString("pass", "");
  cfgScanUrl  = prefs.getString("url", "");
  cfgToken    = prefs.getString("token", "");
  cfgBtName   = prefs.getString("bt", "BCST-72");
  prefs.end();
}

void saveConfig(const String& ssid, const String& pass, const String& url,
                const String& token, const String& btName) {
  prefs.begin("pantry", false);
  prefs.putString("ssid", ssid);
  // In dashboard mode, leaving password blank keeps the existing Wi-Fi password
  if (pass.length() > 0 || setupMode) {
    prefs.putString("pass", pass);
  }
  prefs.putString("url", url);
  prefs.putString("token", token);
  prefs.putString("bt", btName.length() > 0 ? btName : "BCST-72");
  prefs.end();
}

void clearConfigAndRestart() {
  Serial.println("[SETUP] Clearing saved config and restarting into Phone Setup Mode...");
  prefs.begin("pantry", false);
  prefs.clear();
  prefs.end();
  blinkLed(5, 60, 60);
  delay(300);
  ESP.restart();
}

bool hasValidConfig() {
  return cfgWifiSsid.length() > 0 && cfgScanUrl.length() > 0;
}

String derivePingUrl(const String& scanUrl) {
  String out = scanUrl;
  out.trim();
  if (out.endsWith("/api/pantry/scan")) {
    out.replace("/api/pantry/scan", "/api/pantry/scanner-ping");
    return out;
  }
  while (out.endsWith("/")) out.remove(out.length() - 1);
  return out + "/api/pantry/scanner-ping";
}

// ======================= POCKETBASE HTTP =========================
String sendPing() {
  if (WiFi.status() != WL_CONNECTED) {
    lastPingHttpCode = -1;
    lastPingResult = "Wi-Fi offline";
    return lastPingResult;
  }
  if (cfgToken.length() == 0) {
    lastPingHttpCode = 0;
    lastPingResult = "No scanner token configured";
    return lastPingResult;
  }

  String pingUrl = derivePingUrl(cfgScanUrl);
  HTTPClient http;
  WiFiClientSecure secureClient;
  if (pingUrl.startsWith("https://")) {
    secureClient.setInsecure();
    http.begin(secureClient, pingUrl);
  } else {
    http.begin(pingUrl);
  }
  http.setTimeout(5000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Scanner-Token", cfgToken);

  int statusCode = http.POST("{}");
  String response = statusCode > 0 ? http.getString() : http.errorToString(statusCode);
  http.end();

  lastPingAt = millis();
  lastPingHttpCode = statusCode;
  lastPingResult = "HTTP " + String(statusCode) + ": " + response;
  Serial.printf("[PING] %s -> %s\n", pingUrl.c_str(), lastPingResult.c_str());
  return lastPingResult;
}

String sendScanToPocketBase(const String& rawCode, const String& explicitAction = "") {
  String code = rawCode;
  code.trim();
  code.replace(" ", "");
  if (code.length() == 0) return "Empty barcode";

  // Debounce only automatic BT scans (explicit web test scans run immediately)
  unsigned long now = millis();
  if (explicitAction.length() == 0 && code == lastScannedCode && (now - lastScannedAt) < DUPLICATE_DEBOUNCE_MS) {
    Serial.println("[SCAN] Ignored duplicate: " + code);
    return "Ignored duplicate";
  }
  lastScannedCode = code;
  lastScannedAt = now;
  lastScanUpc = code;

  String actionToSend = explicitAction;
  if (actionToSend.length() == 0 && digitalRead(MODE_SWITCH_PIN) == LOW) {
    actionToSend = "add";
  }

  Serial.printf("[SCAN] Barcode: %s | Action: %s\n", code.c_str(),
    actionToSend.length() > 0 ? actionToSend.c_str() : "app default");

  if (WiFi.status() != WL_CONNECTED) {
    lastScanHttpCode = -1;
    lastScanResult = "Wi-Fi offline";
    blinkLed(4, 50, 50);
    beepFeedback(false);
    return lastScanResult;
  }

  HTTPClient http;
  WiFiClientSecure secureClient;
  if (cfgScanUrl.startsWith("https://")) {
    secureClient.setInsecure();
    http.begin(secureClient, cfgScanUrl);
  } else {
    http.begin(cfgScanUrl);
  }
  http.setTimeout(6000);
  http.addHeader("Content-Type", "application/json");
  if (cfgToken.length() > 0) {
    http.addHeader("X-Scanner-Token", cfgToken);
  }

  String payload = actionToSend.length() > 0
    ? ("{\"upc\":\"" + code + "\",\"action\":\"" + actionToSend + "\"}")
    : ("{\"upc\":\"" + code + "\"}");

  int statusCode = http.POST(payload);
  String response = statusCode > 0 ? http.getString() : http.errorToString(statusCode);
  http.end();

  lastPingAt = millis();
  lastScanHttpCode = statusCode;
  lastScanResult = "HTTP " + String(statusCode) + ": " + response;
  totalScansSent++;
  Serial.printf("[HTTP] %s\n", lastScanResult.c_str());

  if (statusCode >= 200 && statusCode < 300) {
    blinkLed(1, 200, 0);
    beepFeedback(true);
  } else {
    blinkLed(3, 120, 80);
    beepFeedback(false);
  }
  return lastScanResult;
}

// ======================= WEB HANDLERS ============================
void handleSetupRoot() {
  String page = FPSTR(SETUP_HTML);
  page.replace("%SSID%", htmlEscape(cfgWifiSsid));
  page.replace("%URL%", htmlEscape(cfgScanUrl));
  page.replace("%TOKEN%", htmlEscape(cfgToken));
  page.replace("%BT%", htmlEscape(cfgBtName));
  server.send(200, "text/html", page);
}

void handleDashboardRoot() {
  String page = FPSTR(DASHBOARD_HTML);
  page.replace("%SSID%", htmlEscape(cfgWifiSsid));
  page.replace("%URL%", htmlEscape(cfgScanUrl));
  page.replace("%TOKEN%", htmlEscape(cfgToken));
  page.replace("%BT%", htmlEscape(cfgBtName));
  server.send(200, "text/html", page);
}

void handleSaveConfig() {
  String ssid  = server.arg("ssid");
  String pass  = server.arg("pass");
  String url   = server.arg("url");
  String token = server.arg("token");
  String bt    = server.arg("bt");

  ssid.trim(); url.trim(); token.trim(); bt.trim();
  if (ssid.length() == 0 || url.length() == 0) {
    server.send(400, "text/plain", "Wi-Fi name and PocketBase URL are required.");
    return;
  }

  saveConfig(ssid, pass, url, token, bt);
  server.send(200, "text/html", FPSTR(SAVED_HTML));

  Serial.println("[SETUP] Configuration saved! Restarting...");
  blinkLed(3, 100, 80);
  delay(1200);
  ESP.restart();
}

void handleApiStatus() {
  String json = "{";
  json += "\"mode\":\"" + String(setupMode ? "setup" : "scanner") + "\",";
  json += "\"wifiConnected\":" + String(WiFi.status() == WL_CONNECTED ? "true" : "false") + ",";
  json += "\"ssid\":\"" + jsonEscape(cfgWifiSsid) + "\",";
  json += "\"ip\":\"" + WiFi.localIP().toString() + "\",";
  json += "\"rssi\":" + String(WiFi.RSSI()) + ",";
  json += "\"btConnected\":" + String(SerialBT.connected() ? "true" : "false") + ",";
  json += "\"btName\":\"" + jsonEscape(cfgBtName) + "\",";
  json += "\"scanUrl\":\"" + jsonEscape(cfgScanUrl) + "\",";
  json += "\"hasToken\":" + String(cfgToken.length() > 0 ? "true" : "false") + ",";
  json += "\"lastPingCode\":" + String(lastPingHttpCode) + ",";
  json += "\"lastPingResult\":\"" + jsonEscape(lastPingResult) + "\",";
  json += "\"lastScanCode\":" + String(lastScanHttpCode) + ",";
  json += "\"lastScanUpc\":\"" + jsonEscape(lastScanUpc) + "\",";
  json += "\"lastScanResult\":\"" + jsonEscape(lastScanResult) + "\",";
  json += "\"totalScans\":" + String(totalScansSent) + ",";
  json += "\"uptimeSec\":" + String(millis() / 1000UL);
  json += "}";
  server.send(200, "application/json", json);
}

void handleApiPing() {
  String result = sendPing();
  server.send(200, "text/plain", result);
}

void handleApiTestScan() {
  String upc = server.arg("upc");
  String action = server.arg("action");
  upc.trim();
  action.trim();
  if (upc.length() == 0) {
    server.send(400, "text/plain", "Missing 'upc' parameter.");
    return;
  }
  String result = sendScanToPocketBase(upc, action);
  server.send(200, "text/plain", result);
}

void handleApiReset() {
  server.send(200, "text/plain", "Resetting...");
  delay(500);
  clearConfigAndRestart();
}

void startSetupPortal() {
  setupMode = true;
  uint64_t chipId = ESP.getEfuseMac();
  char apName[32];
  snprintf(apName, sizeof(apName), "PantryScanner-%04X", (uint16_t)(chipId >> 32));

  WiFi.mode(WIFI_AP);
  WiFi.softAP(apName);
  IPAddress apIP = WiFi.softAPIP();

  dnsServer.start(DNS_PORT, "*", apIP);

  server.on("/", HTTP_GET, handleSetupRoot);
  server.on("/save", HTTP_POST, handleSaveConfig);
  server.on("/api/status", HTTP_GET, handleApiStatus);
  server.onNotFound(handleSetupRoot);
  server.begin();

  Serial.println();
  Serial.println("=== PHONE SETUP MODE ACTIVE ===");
  Serial.printf("1. Connect your phone's Wi-Fi to: %s\n", apName);
  Serial.printf("2. Open http://%s if it does not pop up automatically.\n", apIP.toString().c_str());
  Serial.println("===============================");
}

void startDashboardServer() {
  server.on("/", HTTP_GET, handleDashboardRoot);
  server.on("/save", HTTP_POST, handleSaveConfig);
  server.on("/api/status", HTTP_GET, handleApiStatus);
  server.on("/api/ping", HTTP_POST, handleApiPing);
  server.on("/api/test-scan", HTTP_POST, handleApiTestScan);
  server.on("/api/reset", HTTP_POST, handleApiReset);
  server.begin();

  if (MDNS.begin("pantryscanner")) {
    MDNS.addService("http", "tcp", 80);
    Serial.println("[WEB] Status dashboard ready at http://pantryscanner.local/");
  }
  Serial.printf("[WEB] Status dashboard ready at http://%s/\n", WiFi.localIP().toString().c_str());
}

// ======================= WIFI & BLUETOOTH ========================
void ensureWifiConnected() {
  if (WiFi.status() == WL_CONNECTED) return;

  unsigned long now = millis();
  if (now - lastWifiAttempt < WIFI_RETRY_MS && lastWifiAttempt != 0) return;
  lastWifiAttempt = now;

  Serial.print("[WiFi] Connecting to ");
  Serial.println(cfgWifiSsid);
  WiFi.mode(WIFI_STA);
  WiFi.begin(cfgWifiSsid.c_str(), cfgWifiPass.c_str());

  int tries = 0;
  while (WiFi.status() != WL_CONNECTED && tries < 20) {
    delay(300);
    Serial.print(".");
    tries++;
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("[WiFi] Connected! ESP32 IP: ");
    Serial.println(WiFi.localIP());
    blinkLed(2, 60, 60);
    sendPing();
  } else {
    Serial.println("[WiFi] Connection failed; will retry (hold BOOT 3s to re-pair).");
  }
}

void ensureBtConnected() {
  bool isConnected = SerialBT.connected();
  if (isConnected) {
    if (!wasBtConnected) {
      Serial.println("[BT] Scanner connected via SPP!");
      blinkLed(3, 60, 60);
      wasBtConnected = true;
    }
    return;
  }

  if (wasBtConnected) {
    Serial.println("[BT] Scanner disconnected (sleeping or out of range).");
    wasBtConnected = false;
  }

  unsigned long now = millis();
  if (now - lastBtAttempt < BT_RETRY_MS && lastBtAttempt != 0) return;
  lastBtAttempt = now;

  Serial.printf("[BT] Connecting to scanner \"%s\"...\n", cfgBtName.c_str());
  if (SerialBT.connect(cfgBtName.c_str())) {
    Serial.println("[BT] Connected to scanner!");
    wasBtConnected = true;
    blinkLed(3, 60, 60);
  } else {
    Serial.println("[BT] Scanner not reachable yet; retrying...");
  }
}

void checkResetButton() {
  if (digitalRead(RESET_BUTTON_PIN) == LOW) {
    if (resetPressedAt == 0) {
      resetPressedAt = millis();
    } else if (millis() - resetPressedAt >= RESET_HOLD_MS) {
      clearConfigAndRestart();
    }
  } else {
    resetPressedAt = 0;
  }
}

void handleSerialCommands() {
  while (Serial.available()) {
    String line = Serial.readStringUntil('\n');
    line.trim();
    if (line.length() == 0) continue;

    if (line.equalsIgnoreCase("RESET")) {
      clearConfigAndRestart();
    } else if (line.equalsIgnoreCase("STATUS")) {
      Serial.printf("[STATUS] mode=%s wifi=%s ip=%s bt=%s url=%s\n",
        setupMode ? "setup" : "scanner",
        WiFi.status() == WL_CONNECTED ? "connected" : "offline",
        WiFi.localIP().toString().c_str(),
        SerialBT.connected() ? "connected" : "disconnected",
        cfgScanUrl.c_str());
    } else if (!setupMode) {
      Serial.println("[TEST] Sending UPC from Serial Monitor...");
      sendScanToPocketBase(line);
    }
  }
}

// ========================= ARDUINO ENTRY =========================
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println();
  Serial.println("=== Pantry ESP32 Scanner Bridge ===");

  pinMode(STATUS_LED_PIN, OUTPUT);
  digitalWrite(STATUS_LED_PIN, LOW);
  pinMode(RESET_BUTTON_PIN, INPUT_PULLUP);
  pinMode(MODE_SWITCH_PIN, INPUT_PULLUP);

  if (BUZZER_PIN >= 0) {
    pinMode(BUZZER_PIN, OUTPUT);
    digitalWrite(BUZZER_PIN, LOW);
  }

  loadConfig();

  if (digitalRead(RESET_BUTTON_PIN) == LOW || !hasValidConfig()) {
    startSetupPortal();
    return;
  }

  Serial.printf("[CFG] Wi-Fi: %s | URL: %s | BT: %s\n",
    cfgWifiSsid.c_str(), cfgScanUrl.c_str(), cfgBtName.c_str());

  ensureWifiConnected();
  startDashboardServer();

  if (!SerialBT.begin("PantryESP32", true)) {
    Serial.println("[BT] ERROR: Failed to initialize BluetoothSerial!");
  } else {
    Serial.println("[BT] Bluetooth Classic Master initialized.");
    ensureBtConnected();
  }
}

void loop() {
  checkResetButton();
  handleSerialCommands();

  if (setupMode) {
    dnsServer.processNextRequest();
    server.handleClient();
    if (millis() - lastSetupBlink > 500) {
      lastSetupBlink = millis();
      digitalWrite(STATUS_LED_PIN, !digitalRead(STATUS_LED_PIN));
    }
    return;
  }

  server.handleClient();
  ensureWifiConnected();
  ensureBtConnected();

  if (WiFi.status() == WL_CONNECTED && millis() - lastPingAt >= PING_INTERVAL_MS) {
    sendPing();
  }

  while (SerialBT.available()) {
    char c = (char)SerialBT.read();
    lastCharAt = millis();

    if (c == '\r' || c == '\n') {
      if (scanBuffer.length() > 0) {
        sendScanToPocketBase(scanBuffer);
        scanBuffer = "";
      }
    } else if (c >= 32 && c <= 126) {
      scanBuffer += c;
    }
  }

  if (scanBuffer.length() > 0 && (millis() - lastCharAt) > SCAN_LINE_TIMEOUT_MS) {
    sendScanToPocketBase(scanBuffer);
    scanBuffer = "";
  }

  delay(10);
}
