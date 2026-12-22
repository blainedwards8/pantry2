# ESP32 + Inateck BCST-72 Pantry Scanner

Standalone Wi-Fi bridge using an **ELEGOO ESP-WROOM-32** and an **Inateck BCST-72** barcode scanner (over Bluetooth Classic SPP), paired directly from your phone via the Pantry web app.

## 1. Flash `pantry_scanner.ino` (One-Time, No Hardcoded Secrets)
1. Install the **esp32** board package by Espressif in **Arduino IDE → Boards Manager**.
2. Open `esp32/pantry_scanner/pantry_scanner.ino`.
3. Select:
   - **Board:** `ESP32 Dev Module`
   - **Partition Scheme:** `Huge APP (3MB No OTA/1MB SPIFFS)` *(required for Wi-Fi + Bluetooth Classic + WebServer)*
4. Click **Upload**. *(You don't need to edit Wi-Fi or tokens in the code.)*

## 2. Start PocketBase on Your LAN
Restart PocketBase so it loads the `scanners` migration and `pb/pb_hooks/scan.pb.js`:

```powershell
npm run pb:lan
```

Find your PC's local IPv4 address with `ipconfig` (e.g. `192.168.1.42`) and allow inbound TCP port `8090` in Windows Firewall.

## 3. Pair from Your Phone (iPhone or Android)
1. Open the Pantry web app → **UPC Scanner** tab → **ESP32 Hardware Scanners**.
2. Confirm the **PocketBase LAN URL** uses your PC's LAN IP (e.g. `http://192.168.1.42:8090`, not `localhost`).
3. Tap **Pair New ESP32 Scanner**, give it a name, and tap **Create Pairing Token**.
4. Tap **Phone Setup** → **Copy Pairing Code**.
5. On your phone's Wi-Fi settings, connect to **`PantryScanner-XXXX`** (the ESP32's LED pulses slowly while in setup mode).
6. A setup page will pop up (or open `http://192.168.4.1`).
7. Paste the pairing code (it auto-fills URL, token, and Bluetooth name), enter your home **2.4 GHz** Wi-Fi name/password, and tap **Save & Connect**.
8. Switch your phone back to home Wi-Fi — the ESP32 will reboot, ping PocketBase, and show **Online** in the web app!

## 4. Switch the Inateck BCST-72 to Bluetooth SPP Mode
1. Unpair the scanner from any phone/PC it was previously connected to.
2. In the full **Inateck BCST-72** manual, scan:
   - **Enter Setup**
   - **Bluetooth SPP Mode**
   - **Exit with Save**
3. Keep the scanner awake and in range; the ESP32 will connect automatically and blink 3 times.

## Useful Controls & Diagnostics
| Action / Pin | Behavior |
|---|---|
| Hold `BOOT` (`GPIO 0`) for 3s | Clears saved config and re-enters Phone Setup Mode |
| `GPIO 2` (built-in LED) | Slow pulse = setup mode; 1 long blink = scan OK; 3–4 fast = error |
| `GPIO 4` → `GND` | Forces `add` (+1); leave open to follow the web app's default action |
| `GPIO 15` | Optional active buzzer (set `BUZZER_PIN = 15` in the sketch) |
| Serial Monitor (`115200`) | Type `STATUS`, `RESET`, or any UPC to send a test scan |
