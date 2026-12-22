# PantryKeeper MCP Server

Connect any **MCP-compatible AI agent** (Antigravity, Claude Desktop, Cursor, etc.) directly to your PantryKeeper PocketBase account so it can check stock, build grocery lists, inspect expiring freezer packs, analyze usage rates, and update inventory.

## 1. Install dependencies

```powershell
cd mcp
npm install
```

## 2. Configure your AI client

Add this to your MCP config (e.g., `claude_desktop_config.json` or Antigravity MCP settings):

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

*(Multi-user safe: every user connects with their own PantryKeeper account credentials and only sees/modifies their own pantry.)*

## 3. Available Tools

| Tool | Description |
|---|---|
| `list_locations` | List all storage locations |
| `list_items` | List/search items with optional `location` and `lowStockOnly` filters |
| `get_low_stock_report` | Shopping list report of items below `target_amount` with `buyQty` |
| `get_expiring_packs` | Unique QR-tagged freezer/butcher packs sorted by expiration date |
| `get_usage_analysis` | Usage rate (avg/week, avg/month, est. days left), excluding count fixes |
| `adjust_stock` | Add/remove stock (or set `isCorrection: true` for a count fix) |
| `create_item` | Add a new item to the pantry |
