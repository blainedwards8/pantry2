/*
 * Pantry Barcode Scanner Bridge for ELEGOO ESP-WROOM-32 + Inateck BCST-72
 * With Phone Captive-Portal Pairing & NVS Persistent Storage
 *
 * Uses ONLY built-in ESP32 Arduino Core libraries (no extra installs!):
 *   - WiFi.h
 *   - HTTPClient.h
 *   - BluetoothSerial.h
 *   - Preferences.h
 *   - WebServer.h
 *   - DNSServer.h
 *
 * Arduino IDE Settings:
 *   - Board: "ESP32 Dev Module"
 *   - Partition Scheme: "Huge APP (3MB No OTA/1MB SPIFFS)"
 *     (Required when using Wi-Fi + Bluetooth Classic + WebServer together)
 *   - Serial Monitor Baud: 115200
 *
 * How Phone Pairing Works (works on iPhone Safari & Android Chrome):
 *   1. First boot (or hold BOOT button on GPIO 0 for 3 seconds to re-pair):
 *      ESP32 starts Wi-Fi hotspot "PantryScanner-XXXX" (open network).
 *   2. In the Pantry web app -> UPC Scanner -> ESP32 Hardware Scanners:
 *      Tap "Pair New ESP32 Scanner" -> "Phone Setup" -> "Copy Pairing Code".
 *   3. Connect your phone to "PantryScanner-XXXX".
 *      A setup page pops up (or open http://192.168.4.1).
 *   4. Paste the pairing code, enter your home 2.4 GHz Wi-Fi name/password,
 *      and tap "Save & Connect".
 *   5. The ESP32 saves everything to flash, connects to Wi-Fi, pings PocketBase
 *      so the app shows "Online", and connects to your Inateck BCST-72 via SPP.
 *
 * Optional hardware pins:
 *   - GPIO 0  : Built-in BOOT button (hold 3s to clear config & re-enter setup)
 *   - GPIO 2  : Built-in blue LED (status/feedback blinks)
 *   - GPIO 4  : Optional mode switch to GND (open = server default, grounded = "add")
 *   - GPIO 15 : Optional active buzzer (set BUZZER_PIN = 15 to enable)
 */

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <BluetoothSerial.h>
#include <Preferences.h>
#include <WebServer.h>
#include <DNSServer.h>

#if !defined(CONFIG_BT_ENABLED) || !defined(CONFIG_BLUEDROID_ENABLED)
#error Bluetooth Classic is not enabled! Make sure you selected an ESP-WROOM-32 board.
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
String cfgScanUrl  = "";  // e.g. http://192.168.1.42:8090/api/pantry/scan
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
  button:active{background:#047857}
  .ok{display:none;margin-top:10px;padding:8px 10px;border-radius:10px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;font-size:12px}
  .divider{height:1px;background:#e2e8f0;margin:18px 0 8px}
</style>
</head>
<body>
<div class="card">
  <h1>Pantry ESP32 Setup</h1>
  <p class="sub">Paste your pairing code from the Pantry web app, then enter your home 2.4 GHz Wi-Fi details.</p>

  <label for="pairing">One-Tap Pairing Code (from Pantry app)</label>
  <textarea id="pairing" placeholder='{"url":"http://192.168.1.42:8090/api/pantry/scan","token":"ps_...","bt":"BCST-72"}'></textarea>
  <div id="parsedMsg" class="ok">Pairing code loaded! Just enter your Wi-Fi below.</div>

  <div class="divider"></div>

  <form method="POST" action="/save">
    <label for="ssid">Home Wi-Fi Name (2.4 GHz)</label>
    <input id="ssid" name="ssid" required autocomplete="off" value="%SSID%">

    <label for="pass">Home Wi-Fi Password</label>
    <input id="pass" name="pass" type="password" autocomplete="off" placeholder="Leave blank if open">

    <label for="url">PocketBase Scan URL</label>
    <input id="url" name="url" required placeholder="http://192.168.1.42:8090/api/pantry/scan" value="%URL%">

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
  Switch your phone back to your home Wi-Fi and check the <strong>ESP32 Hardware Scanners</strong> panel in the Pantry app—it should flip to <strong>Online</strong> within a few seconds.</p>
</div>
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
  prefs.putString("pass", pass);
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

// ======================= PHONE SETUP PORTAL ======================
void handleSetupRoot() {
  String page = FPSTR(SETUP_HTML);
  page.replace("%SSID%", htmlEscape(cfgWifiSsid));
  page.replace("%URL%", htmlEscape(cfgScanUrl));
  page.replace("%TOKEN%", htmlEscape(cfgToken));
  page.replace("%BT%", htmlEscape(cfgBtName));
  server.send(200, "text/html", page);
}

void handleSetupSave() {
  String ssid  = server.arg("ssid");
  String pass  = server.arg("pass");
  String url   = server.arg("url");
  String token = server.arg("token");
  String bt    = server.arg("bt");

  ssid.trim();
  url.trim();
  token.trim();
  bt.trim();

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

void handleSetupStatus() {
  String json = "{\"mode\":\"setup\",\"bt\":\"" + cfgBtName + "\",\"configured\":" +
                String(hasValidConfig() ? "true" : "false") + "}";
  server.send(200, "application/json", json);
}

void startSetupPortal() {
  setupMode = true;
  uint64_t chipId = ESP.getEfuseMac();
  char apName[32];
  snprintf(apName, sizeof(apName), "PantryScanner-%04X", (uint16_t)(chipId >> 32));

  WiFi.mode(WIFI_AP);
  WiFi.softAP(apName);
  IPAddress apIP = WiFi.softAPIP();

  // Redirect all DNS queries to the ESP32 so phones automatically pop up the setup page
  dnsServer.start(DNS_PORT, "*", apIP);

  server.on("/", HTTP_GET, handleSetupRoot);
  server.on("/save", HTTP_POST, handleSetupSave);
  server.on("/status", HTTP_GET, handleSetupStatus);
  server.onNotFound(handleSetupRoot);
  server.begin();

  Serial.println();
  Serial.println("=== PHONE SETUP MODE ACTIVE ===");
  Serial.printf("1. Connect your phone's Wi-Fi to: %s\n", apName);
  Serial.printf("2. Open http://%s if it does not pop up automatically.\n", apIP.toString().c_str());
  Serial.println("===============================");
}

// ======================= NORMAL SCANNER MODE =====================
void sendPing() {
  if (WiFi.status() != WL_CONNECTED || cfgToken.length() == 0) return;

  String pingUrl = derivePingUrl(cfgScanUrl);
  HTTPClient http;
  WiFiClientSecure secureClient;
  bool isHttps = pingUrl.startsWith("https://");
  if (isHttps) {
    secureClient.setInsecure();
    http.begin(secureClient, pingUrl);
  } else {
    http.begin(pingUrl);
  }
  http.setTimeout(5000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Scanner-Token", cfgToken);

  int statusCode = http.POST("{}");
  Serial.printf("[PING] %s -> HTTP %d\n", pingUrl.c_str(), statusCode);
  http.end();
  lastPingAt = millis();
}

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

void sendScanToPocketBase(const String& rawCode) {
  String code = rawCode;
  code.trim();
  code.replace(" ", "");
  if (code.length() == 0) return;

  unsigned long now = millis();
  if (code == lastScannedCode && (now - lastScannedAt) < DUPLICATE_DEBOUNCE_MS) {
    Serial.println("[SCAN] Ignored duplicate: " + code);
    return;
  }
  lastScannedCode = code;
  lastScannedAt = now;

  // If GPIO 4 is tied to GND, force "add". Otherwise omit "action" so the server
  // uses the default_action configured in the Pantry web app!
  bool forceAdd = (digitalRead(MODE_SWITCH_PIN) == LOW);
  Serial.printf("[SCAN] Barcode: %s | Mode: %s\n", code.c_str(), forceAdd ? "add (switch)" : "app default");

  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[HTTP] Wi-Fi offline; cannot send scan.");
    blinkLed(4, 50, 50);
    beepFeedback(false);
    return;
  }

  HTTPClient http;
  WiFiClientSecure secureClient;
  bool isHttps = cfgScanUrl.startsWith("https://");
  if (isHttps) {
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

  String payload = forceAdd
    ? ("{\"upc\":\"" + code + "\",\"action\":\"add\"}")
    : ("{\"upc\":\"" + code + "\"}");

  int statusCode = http.POST(payload);
  lastPingAt = millis();

  if (statusCode > 0) {
    String response = http.getString();
    Serial.printf("[HTTP] %d -> %s\n", statusCode, response.c_str());

    if (statusCode >= 200 && statusCode < 300) {
      blinkLed(1, 200, 0);
      beepFeedback(true);
    } else {
      blinkLed(3, 120, 80);
      beepFeedback(false);
    }
  } else {
    Serial.printf("[HTTP] Error: %s\n", http.errorToString(statusCode).c_str());
    blinkLed(4, 50, 50);
    beepFeedback(false);
  }

  http.end();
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

  // Hold BOOT button during power-up OR boot with empty config -> Phone Setup Mode
  if (digitalRead(RESET_BUTTON_PIN) == LOW || !hasValidConfig()) {
    startSetupPortal();
    return;
  }

  Serial.printf("[CFG] Wi-Fi: %s | URL: %s | BT: %s\n",
    cfgWifiSsid.c_str(), cfgScanUrl.c_str(), cfgBtName.c_str());

  ensureWifiConnected();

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

    // Slow pulse on built-in LED while waiting for phone pairing
    if (millis() - lastSetupBlink > 500) {
      lastSetupBlink = millis();
      digitalWrite(STATUS_LED_PIN, !digitalRead(STATUS_LED_PIN));
    }
    return;
  }

  ensureWifiConnected();
  ensureBtConnected();

  // Periodic heartbeat so the web app keeps showing "Online"
  if (WiFi.status() == WL_CONNECTED && millis() - lastPingAt >= PING_INTERVAL_MS) {
    sendPing();
  }

  // Read incoming characters from the Inateck BCST-72 over Bluetooth SPP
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

  // Fallback flush if the scanner doesn't send a trailing CR/LF suffix
  if (scanBuffer.length() > 0 && (millis() - lastCharAt) > SCAN_LINE_TIMEOUT_MS) {
    sendScanToPocketBase(scanBuffer);
    scanBuffer = "";
  }

  delay(10);
}
