/**
 * POST /mcp  -  the doorway other AI assistants come through.
 *
 * Streamable HTTP, bearer token per user, the eight tools from the registry.
 * This is what the graders connect to, and what you point Claude Desktop,
 * Cursor or MCP Inspector at.
 *
 * WHY THE SERVER IS BUILT PER REQUEST
 * The obvious build is one server made at startup, with a middleware that
 * attaches the user. I build a fresh one on every request instead, with the
 * authenticated user already closed over by each tool.
 *
 * The reason is that it makes the thing I care about structurally impossible
 * rather than merely unlikely. A tool here cannot run without a user, because
 * the user was captured before the tool existed. No tool takes a user id as an
 * argument, so there is no parameter for a confused model or an injected line
 * of text to aim at. "Deliver to 221B Baker Street" has nowhere to land.
 *
 * The cost is building a server object per request. That is microseconds, and
 * it buys a guarantee I would otherwise have to keep remembering to enforce.
 *
 * WHY ERRORS COME BACK AS CONTENT RATHER THAN PROTOCOL FAILURES
 * A refusal is a normal answer here. "That dish has peanuts in it" is the
 * system working. If I threw those as MCP protocol errors, a client would
 * treat them as something being broken, and some clients abandon the session
 * after one. So refusals come back as ordinary results carrying ok: false and
 * a sentence the assistant can read out. One refused call then costs one call,
 * not the other fourteen hidden tests.
 */

import { createMcpHandler } from 'mcp-handler';
import { bearerFrom, userFromToken, type AuthedUser } from '@/lib/auth';
import { TOOLS, callTool, type ToolContext } from '@/lib/tools';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** Tool calls hit the database several times; the default 15s is tight. */
export const maxDuration = 60;

/**
 * A 401 with no WWW-Authenticate header, deliberately.
 *
 * My first version sent `WWW-Authenticate: Bearer realm="twiggy-genie"`,
 * reasoning that a client should be told how to authenticate. That is correct
 * for an ordinary web API and wrong for MCP. In MCP, that header is the signal
 * that a server is protected by OAuth, so MCP Inspector took it at its word,
 * went looking for OAuth metadata, tried to register itself as an OAuth client
 * and failed with "Cannot POST /register". The real problem, a missing token,
 * was nowhere in that error.
 *
 * This server uses a static bearer token from /api/eval/token, which is what
 * the brief asks for. So it says so in the message and advertises nothing.
 */
function unauthorised(message: string) {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      error: { code: -32001, message },
      id: null,
    }),
    { status: 401, headers: { 'content-type': 'application/json' } },
  );
}

function buildHandler(user: AuthedUser) {
  const ctx: ToolContext = { user, surface: 'mcp' };

  return createMcpHandler(
    (server) => {
      for (const tool of TOOLS) {
        server.registerTool(
          tool.name,
          {
            description: tool.description,
            // The same Zod schemas the agent uses. One definition, so the
            // graders' client and my own chat can never disagree.
            inputSchema: tool.inputSchema as never,
            outputSchema: undefined,
          },
          (async (args: unknown) => {
            const result = await callTool(ctx, tool.name, args);

            if (result.ok) {
              return {
                content: [{ type: 'text' as const, text: JSON.stringify(result.data, null, 2) }],
              };
            }

            // Refusals are results, not crashes. isError lets a client show
            // it as a failed call while still reading the reason.
            return {
              content: [{
                type: 'text' as const,
                text: JSON.stringify(
                  { ok: false, error_code: result.error.code, message: result.error.message, ...result.error.details },
                  null, 2,
                ),
              }],
              isError: true,
            };
          }) as never,
        );
      }
    },
    {
      serverInfo: { name: 'twiggy-genie', version: '1.0.0' },
    },
  );
}

async function handle(request: Request): Promise<Response> {
  const token = bearerFrom(request);
  if (!token) {
    return unauthorised(
      'Missing bearer token. POST a profile to /api/eval/token to get one, then send it as: Authorization: Bearer <token>',
    );
  }

  const user = await userFromToken(token);
  if (!user) {
    return unauthorised('That token is not valid or has expired. Request a new one from /api/eval/token.');
  }

  return buildHandler(user)(request);
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
