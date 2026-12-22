# PantryKeeper MCP Server

Connect any **MCP-compatible AI agent** (Antigravity, Claude Desktop, Cursor, or cloud/web clients) directly to your PantryKeeper PocketBase account.

Supports **two transports** sharing the exact same tools ([server.mjs](server.mjs)):
1. **Remote URL (`Streamable HTTP`)** — [http.mjs](http.mjs) → host at `https://pantry.a13.in/mcp`
2. **Local subprocess (`stdio`)** — [index.mjs](index.mjs) → launch locally via `node`

## 1. Install dependencies

```bash
cd mcp
npm install
```

---

## 2. Option A: Hosted Remote URL (`https://pantry.a13.in/mcp`)

Start the HTTP MCP server on your Ubuntu server (`systemd`):

```bash
sudo tee /etc/systemd/system/pantry-mcp.service > /dev/null <<'EOF'
[Unit]
Description=PantryKeeper MCP HTTP Server
After=network.target pantry.service

[Service]
Type=simple
User=blaine
WorkingDirectory=/home/blaine/pantry2/mcp
Environment=PANTRY_URL=http://127.0.0.1:8095
Environment=MCP_HOST=127.0.0.1
Environment=MCP_PORT=8096
ExecStart=/usr/bin/node /home/blaine/pantry2/mcp/http.mjs
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now pantry-mcp
```

Proxy `/mcp` on your reverse proxy (e.g., **Caddy**):

```caddyfile
pantry.a13.in {
    handle /mcp* {
        reverse_proxy 127.0.0.1:8096
    }
    handle {
        reverse_proxy 127.0.0.1:8095
    }
}
```

### Connecting an AI client to `https://pantry.a13.in/mcp`
Each request authenticates into its own isolated PocketBase client—pass one of:
- `Authorization: Bearer <pocketbase-user-jwt>`
- `Authorization: Basic <base64(email:password)>`
- `X-Pantry-Email: <email>` and `X-Pantry-Password: <password>`

Health check: `GET http://127.0.0.1:8096/health`

---

## 3. Option B: Local `stdio` Config

```json
{
  "mcpServers": {
    "pantrykeeper": {
      "command": "node",
      "args": ["C:/Users/blaine/projects/pantry/mcp/index.mjs"],
      "env": {
        "PANTRY_URL": "https://pantry.a13.in",
        "PANTRY_EMAIL": "you@example.com",
        "PANTRY_PASSWORD": "your-password"
      }
    }
  }
}
```

---

## 4. Available Tools

| Tool | Description |
|---|---|
| `list_locations` | List all storage locations |
| `list_items` | List/search items with optional `location` and `lowStockOnly` filters |
| `get_low_stock_report` | Shopping list report of items below `target_amount` with `buyQty` |
| `get_expiring_packs` | Unique QR-tagged freezer/butcher packs sorted by expiration date |
| `get_usage_analysis` | Usage rate (avg/week, avg/month, est. days left), excluding count fixes |
| `adjust_stock` | Add/remove stock (or set `isCorrection: true` for a count fix) |
| `create_item` | Add a new item to the pantry |
