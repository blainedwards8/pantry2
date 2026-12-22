# PantryKeeper

Private, multi-user home pantry & freezer inventory app built with **React + Vite + Tailwind CSS** and **PocketBase**.

Supports:
- Phone & desktop webcam UPC/QR barcode scanning (`html5-qrcode`)
- **ESP32 + Inateck BCST-72** standalone Wi-Fi barcode scanner (paired from your phone via captive portal)
- **Brother QL-1110NWBC** thermal QR labels (`2.4" × 1.1"` / DK-1209 default) for both **shared batch items** (e.g., canned peaches/tomatoes) and **unique freezer packs** (e.g., butcher roasts/steaks with weight & freezer expiration dates)

---

## Prerequisites

- **Node.js** (v18+ recommended)
- **PocketBase** binary placed at `pb/pocketbase.exe` (Windows) — migrations in `pb/pb_migrations/` and hooks in `pb/pb_hooks/` run automatically when it starts.

Install frontend dependencies once:

```powershell
npm install
```

---

## 1. Local Development

Run **both** PocketBase and Vite (in two separate terminals from the project root):

**Terminal 1 — PocketBase backend:**
```powershell
npm run pb
```
Runs at `http://127.0.0.1:8090`.
- **PocketBase Admin UI:** `http://localhost:8090/_/` *(not port `5173`!)*

**Terminal 2 — Vite dev server:**
```powershell
npm run dev
```
Runs the web app at `http://localhost:5173`.

---

## 2. Production on Your Home LAN (No Separate Node Server)

Vite builds directly into `pb/pb_public/`, so PocketBase serves both the frontend and the API as a single process:

```powershell
npm run build
npm run pb:lan
```

- **App URL:** `http://<your-pc-ip>:8090` (find your IP with `ipconfig` → IPv4 Address)
- **Admin UI:** `http://<your-pc-ip>:8090/_/`
- Allow inbound TCP port **8090** in Windows Firewall so phones and your ESP32 scanner can reach PocketBase.

---

## 3. Public Production (Multiple Users & HTTPS)

Mobile browsers require **HTTPS** for live camera barcode scanning, and public deployments should always run over TLS.

Pick one option:
- **PocketBase built-in HTTPS (Linux VPS):**
  ```bash
  ./pocketbase serve pantry.yourdomain.com
  ```
- **Cloudflare Tunnel (host from home, no open router ports):**
  Run PocketBase on `127.0.0.1:8090` and point `cloudflared` to it with your domain.
- **Caddy reverse proxy:**
  ```caddyfile
  pantry.yourdomain.com {
      reverse_proxy 127.0.0.1:8090
  }
  ```

---

## 4. PocketBase Admin Tasks (`/_/`)

### Create or Reset a Superuser (Admin) Password
Run from the project root (works with PocketBase v0.25+):

```powershell
./pb/pocketbase.exe superuser upsert your-admin-email@example.com NewStrongPassword123!
```

### Reset a Pantry App User Password
1. Start PocketBase (`npm run pb` or `npm run pb:lan`).
2. Open `http://localhost:8090/_/`.
3. Go to **Collections → `users`**, select the user row, set a new password, and click **Save changes**.

### Set Up Email / SMTP (for password resets & verification)
1. Open `http://localhost:8090/_/`.
2. Go to **Settings → Mail settings**.
3. Enable **Use SMTP mail server**, enter your provider details (e.g., Gmail App Password, Resend, Brevo, Mailgun) and sender address.
4. Click **Send test email** to verify.

### Backups
Your entire database lives in `pb/pb_data/`. Back it up regularly (or configure automatic S3 backups in PocketBase Admin **Settings → Backups**).

---

## 5. Hardware Setup

- **ESP32 + Inateck BCST-72 Barcode Scanner:** See [esp32/README.md](esp32/README.md) for Arduino IDE flashing, `Huge APP` partition settings, phone captive-portal pairing (`PantryScanner-XXXX`), and BCST-72 Bluetooth SPP mode.
- **Brother QL-1110NWBC Thermal Label Printer:** Click the **Printer** icon on any item card inside the app to generate and print `2.4" × 1.1"` (`62mm × 29mm` DK-1209) QR labels:
  - **Shared Item (Jars):** Prints multiple copies of one `PANTRY:XXXXXX` QR code that adjusts item quantity.
  - **Unique Packs (Meat):** Creates individual `UNIT:XXXXXX` QR tags with weight, frozen date, and auto-calculated freezer expiration date.

In the browser print dialog, select **2.4" × 1.1" (DK-1209)** paper size and **None** for margins.

---

## 6. Available npm Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start Vite dev server on port `5173` |
| `npm run build` | Build production frontend into `pb/pb_public/` |
| `npm run preview` | Preview built frontend locally |
| `npm run pb` | Start PocketBase bound to `127.0.0.1:8090` |
| `npm run pb:lan` | Start PocketBase bound to `0.0.0.0:8090` (LAN/ESP32 access) |

---

## Project Structure

```text
pantry/
├── esp32/
│   ├── README.md
│   └── pantry_scanner/pantry_scanner.ino   # ESP-WROOM-32 + BCST-72 firmware
├── pb/
│   ├── pb_hooks/scan.pb.js                 # /api/pantry/scan & /api/pantry/scanner-ping
│   ├── pb_migrations/                      # PocketBase schema migrations
│   ├── pb_data/                            # Local SQLite database (gitignored)
│   └── pb_public/                          # Built frontend output (gitignored)
└── src/
    ├── App.tsx                             # Main inventory app
    ├── lib/pb.ts                           # PocketBase client, types & shelf-life presets
    └── components/
        ├── AuthView.tsx
        ├── Esp32PairingPanel.tsx           # Phone pairing & live ESP32 status
        ├── ItemModal.tsx
        ├── LabelPrinterModal.tsx           # Thermal QR label & meat pack tag printer
        ├── LocationsManager.tsx
        └── UpcScannerView.tsx              # Live camera (with selector) & QR scanning
```
