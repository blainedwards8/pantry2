import http from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import PocketBase from 'pocketbase';
import { createPantryMcpServer } from './server.mjs';

const PANTRY_URL = (process.env.PANTRY_URL || 'http://127.0.0.1:8095').replace(/\/+$/, '');
const MCP_HOST = process.env.MCP_HOST || '127.0.0.1';
const MCP_PORT = Number(process.env.MCP_PORT || 8096);

function setCorsHeaders(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  const requestedHeaders = req.headers['access-control-request-headers'];
  res.setHeader(
    'Access-Control-Allow-Headers',
    requestedHeaders
      ? String(requestedHeaders)
      : 'Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID, X-Pantry-Email, X-Pantry-Password'
  );
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, Mcp-Protocol-Version');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return undefined;
  return JSON.parse(raw);
}

// Authenticates each incoming HTTP request into its own isolated PocketBase client.
// Supports:
//   1. Authorization: Bearer <pocketbase-user-jwt>
//   2. Authorization: Basic <base64(email:password)>
//   3. X-Pantry-Email + X-Pantry-Password headers
async function authenticateRequest(req) {
  const pb = new PocketBase(PANTRY_URL);
  pb.autoCancellation(false);

  const authHeader = String(req.headers.authorization || '').trim();
  const headerEmail = String(req.headers['x-pantry-email'] || '').trim();
  const headerPass = String(req.headers['x-pantry-password'] || '');

  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (!token) throw new Error('Empty Bearer token.');
    pb.authStore.save(token, null);
    const refreshed = await pb.collection('users').authRefresh();
    return { pb, user: refreshed.record };
  }

  let email = headerEmail;
  let password = headerPass;

  if (!email && authHeader.toLowerCase().startsWith('basic ')) {
    const decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep > 0) {
      email = decoded.slice(0, sep);
      password = decoded.slice(sep + 1);
    }
  }

  if (email && password) {
    const authData = await pb.collection('users').authWithPassword(email, password);
    return { pb, user: authData.record };
  }

  throw new Error(
    'Unauthorized. Provide Authorization: Bearer <jwt>, Authorization: Basic <email:password>, or X-Pantry-Email/X-Pantry-Password headers.'
  );
}

const httpServer = http.createServer(async (req, res) => {
  setCorsHeaders(req, res);

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (url.pathname === '/health') {
    sendJson(res, 200, { ok: true, service: 'pantrykeeper-mcp', pocketbaseUrl: PANTRY_URL });
    return;
  }

  if (url.pathname !== '/mcp') {
    sendJson(res, 404, { error: 'Not found. Use POST /mcp for MCP requests or GET /health.' });
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, {
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed. Use POST /mcp (stateless Streamable HTTP).' },
      id: null,
    });
    return;
  }

  // Authenticate caller into their own isolated PocketBase client
  let authContext;
  try {
    authContext = await authenticateRequest(req);
  } catch (err) {
    sendJson(res, 401, { error: err?.message || 'Authentication failed.' });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, {
      jsonrpc: '2.0',
      error: { code: -32700, message: 'Invalid JSON body.' },
      id: null,
    });
    return;
  }

  try {
    const server = createPantryMcpServer(async () => authContext);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // Stateless mode for reliability behind reverse proxies
    });

    res.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });

    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (err) {
    if (!res.headersSent) {
      sendJson(res, 500, {
        jsonrpc: '2.0',
        error: { code: -32603, message: err?.message || 'Internal MCP server error.' },
        id: null,
      });
    }
  }
});

httpServer.listen(MCP_PORT, MCP_HOST, () => {
  console.log(`PantryKeeper MCP HTTP server listening on http://${MCP_HOST}:${MCP_PORT}/mcp`);
  console.log(`Forwarding authenticated requests to PocketBase at ${PANTRY_URL}`);
});
