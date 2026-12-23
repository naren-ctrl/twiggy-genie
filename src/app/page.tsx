/**
 * Placeholder home page. The Genie chat replaces this on 25 December.
 * It exists now so `next build` has a route to render and the deploy is
 * never a blank 404 while the rest is being built.
 */
export default function Home() {
  return (
    <main className="mx-auto max-w-2xl p-10">
      <h1 className="text-2xl font-semibold">Twiggy Genie</h1>
      <p className="mt-3 text-neutral-600">
        Order food from any AI assistant, over MCP.
      </p>
      <p className="mt-6 text-sm text-neutral-500">
        Chat interface arrives next. The MCP endpoint is at <code>/mcp</code>.
      </p>
    </main>
  );
}
