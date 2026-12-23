import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // The MCP SDK and the Neon driver are server-only. Keeping them external
  // stops Next from trying to bundle them into the edge runtime.
  serverExternalPackages: ['@modelcontextprotocol/sdk', '@neondatabase/serverless'],
};

export default nextConfig;
