#!/usr/bin/env node

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createAiSwitchServer } from "./server.js";

export async function startServer(): Promise<void> {
  const server = createAiSwitchServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startServer().catch((error: unknown) => {
    const message = error instanceof Error ? error.stack || error.message : String(error);
    process.stderr.write(`AI Switch MCP Server failed: ${message}\n`);
    process.exit(1);
  });
}
