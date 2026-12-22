import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import PocketBase from 'pocketbase';
import { createPantryMcpServer } from './server.mjs';

const PANTRY_URL = (process.env.PANTRY_URL || 'http://127.0.0.1:8090').replace(/\/+$/, '');
const PANTRY_EMAIL = process.env.PANTRY_EMAIL || '';
const PANTRY_PASSWORD = process.env.PANTRY_PASSWORD || '';

const pb = new PocketBase(PANTRY_URL);
pb.autoCancellation(false);

async function getClient() {
  if (!pb.authStore.isValid) {
    if (!PANTRY_EMAIL || !PANTRY_PASSWORD) {
      throw new Error(
        'Missing PANTRY_EMAIL or PANTRY_PASSWORD environment variables for PantryKeeper MCP server.'
      );
    }
    await pb.collection('users').authWithPassword(PANTRY_EMAIL, PANTRY_PASSWORD);
  }
  return { pb, user: pb.authStore.record };
}

const server = createPantryMcpServer(getClient);
const transport = new StdioServerTransport();
await server.connect(transport);
