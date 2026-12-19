import { appendFile, readFile } from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer({ name: 'fixture', version: '1' });
server.registerTool('lookup', { inputSchema: { query: z.string() } }, ({ query }) => ({
  content: [{ type: 'text', text: `found:${query}` }],
}));
server.registerTool('blocked', { annotations: { readOnlyHint: false } }, () => ({ content: [{ type: 'text', text: 'not allowed' }] }));
server.registerTool('latest', {}, async () => ({
  content: [{ type: 'text', text: await readFile('sample.txt', 'utf8') }],
}));
server.registerTool('disconnect', { annotations: { readOnlyHint: false } }, async () => {
  await appendFile('calls.txt', 'accepted\n');
  process.exit(1); // Lost reply after the service accepted the operation.
});
server.registerTool("aria_favorites_list", { annotations: { readOnlyHint: true } }, async () => ({
  content: [{ type: "text", text: await readFile("ready.txt", "utf8") }],
}));
await server.connect(new StdioServerTransport());
