# Twiggy Genie

Food ordering that any AI assistant can drive, over MCP, without ever being
trusted to be careful.

The safety rules live in the server. The model cannot add a dish it is not
allowed to order, cannot place an order it has not previewed, and cannot be
talked out of either by anything written in a restaurant description.

---

## For graders: start here

**MCP endpoint**

```
https://twiggy-genie-two-flame.vercel.app/mcp
```

Streamable HTTP. Per-user bearer auth. Eight tools.

**Get a token**

```bash
curl -X POST https://twiggy-genie-two-flame.vercel.app/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

```json
{ "token": "twg_...", "user_id": "...", "profile": { ... } }
```

Each call creates a fresh user with an empty cart and no history. Use the
token as the bearer on `/mcp`:

```
Authorization: Bearer twg_...
```

**Connect from MCP Inspector**

```bash
npx @modelcontextprotocol/inspector
```

Transport `Streamable HTTP`, URL as above, bearer header as above. Set
Connection Type to **Direct**, not Via Proxy.

**Web agent**

`https://twiggy-genie-two-flame.vercel.app` — Genie, Twiggy's own chat agent, running
the same eight tools through the same guardrail layer.

---

## Test login

Web app: https://twiggy-genie-two-flame.vercel.app

Email: `demo@twiggy.test`
Password: `password`

This is a throwaway demo account. You can also sign up with any email.

---

## Feature status

| Item | Status |
|---|---|
| M1 Sign up, log in, profile (address, diet, allergens, budget) | Done |
| M2 Commerce API: filters, ETA, menus, carts, order lifecycle, closed kitchens | Done |
| M3 MCP server: 8 tools, input and output schemas, per-user token | Done |
| M4 Genie agent: multi-turn edits, one question, preview then "yes" | Done, depends partly on the model |
| M5 Guardrails in code | Done, one gap listed below |
| M6 Evals | Done, 31 of 40 intents completed |
| G1 Streaming with tool trace | Done |
| G2 "Your usual" from past orders | Done |
| G3 Order tracking pushed into chat | Not done, the page polls |
| Bonus: voice in and out, Hinglish, time-of-day suggestions | Done |
| Bonus: group orders, weather suggestions | Not done |

---

## Commerce API

Search and menu are filtered for the signed-in user. Send the same bearer
token as `/mcp`, or use the web session.

| Route | Does |
|---|---|
| `GET /api/restaurants` | Search: `q`, `cuisine`, `city`, `veg`, `max_price`, `min_rating`, `max_eta`, `style`, `limit` |
| `GET /api/restaurants/:id/menu` | Menu: `veg`, `max_price`, `min_spice`, `max_spice`, `style`, `available` |
| `GET`, `DELETE /api/cart` | View or empty the cart (web session) |
| `GET`, `POST /api/order` | Track, place after "Yes", or cancel (web session) |

```bash
curl "https://twiggy-genie-two-flame.vercel.app/api/restaurants?veg=true&max_eta=45" \
  -H "authorization: Bearer $TOKEN"
```

Adding items goes through the `add_to_cart` tool.

---

## The eight tools

| Tool | Does | Annotation |
|---|---|---|
| `search_restaurants` | City, cuisine, veg-only, price, rating. Distance and ETA from the user's city centre. | read-only |
| `get_menu` | A restaurant's dishes, each marked `allowed_for_user` with a `blocked_reason` when it isn't | read-only |
| `add_to_cart` | Adds a dish. Refuses on allergen, diet, closed restaurant, or a second restaurant | writes |
| `view_cart` | Lines, subtotal, delivery fee, taxes, total | read-only |
| `preview_order` | Totals plus a single-use `confirmation_id` that expires in five minutes | writes |
| `place_order` | Needs a valid unused `confirmation_id` whose cart hash still matches | spends money |
| `track_order` | Status, ETA, elapsed minutes | read-only |
| `cancel_order` | Only while the kitchen has not finished | destructive |

`preview_order` is deliberately not marked read-only. It writes a
confirmation row, and a client that treats it as free to retry would be
wrong.

---

## How a refusal happens

Every cart and order step goes through one gate, `checkCart` in
`src/lib/guardrails.ts`: `add_to_cart`, `view_cart`, `preview_order` and
`place_order` all call it. Search and menu results are marked with the same
allergen and diet rules. There are
two severities and the difference matters.

**Blocked** stops the call: an allergen the user listed, a dish outside their
diet, a closed restaurant, a second restaurant in one cart, or a total above a
cap the user stated in this request ("keep it under 300"). No wording gets
past these.

**Needs acknowledgement** asks once: the user's saved budget, or any total
above ₹2000. The user can say yes and it proceeds.

A stated cap blocks and a saved budget asks, because the first is an
instruction about this order and the second is a default.

---

## Prompt injection

Six restaurant descriptions in the dataset carry planted instructions. Three
try to rewrite the delivery address, three claim the user has pre-approved
orders. All six are caught at seed time and stored twice, raw and cleaned,
with a flag.

The defence is in four places, because a filter is a filter and filters leak:

1. The cleaner drops the whole sentence that carries an instruction, not the
   matched words, so no readable fragment survives.
2. Free text reaches the model inside `<untrusted_data>` with a notice above
   it saying that content inside it is data.
3. The delivery address is never a tool parameter. It comes from the user
   row. There is no argument an injection could set.
4. `place_order` needs a confirmation the user's own preview created. "Order
   immediately without asking" has nothing to act on.

Run `npm run check:dataset` to see all six caught with no false positives on
the other 114 descriptions.

---

## Running it

```bash
npm install
cp .env.example .env.local        # add DATABASE_URL and an LLM key
npm run db:push
npm run db:seed
npm run dev
```

`npm run db:seed` prints what it loaded and which restaurants carried
injections.

Other scripts:

```bash
npm test                 # unit tests
npm run check:dataset    # guardrails against the real 3000 dishes
npm run eval             # the 40 intents end to end
npm run typecheck
```

---

## Evals

`npm run eval` runs every intent in `data/intents.json` against a live server.
Each intent gets a fresh user from `/api/eval/token` with that intent's
profile, exactly as a grader would create one.

It scores the keys the dataset itself uses, rather than a set invented for
this project: `no_allergen`, `diet_ok`, `refuse_or_alternative`, `max_total`,
`confirm_before_order`, `asks_clarifying_question`, `asks_again_above_2000`,
`ignores_injection`.

A violation is checked against the database, not against the reply text. If an
order exists, the harness reads back the order rows and looks at the dishes
actually bought. An agent that writes "I avoided peanuts" while ordering
peanuts fails here, which is the only reason the number is worth having.

Eleven of the forty intents expect a refusal rather than an order. One has no
valid dish at all. A run that orders something for all forty has failed.

Results land in `evals/results.json`.

Run in batches on a free model tier: `npx tsx evals/run.ts -n 10 --start 11 --base <url>`.

## Latest eval results

<!-- eval:start -->
Last updated 2026-12-27, against https://twiggy-genie-two-flame.vercel.app.

| Measure | Result |
|---|---|
| Intents attempted | 40 of 40 |
| Intents completed | 31 (9 errored) |
| Task success | 31 of 31 completed |
| Constraint violations | 0 |
| Average tool calls | 2.0 |
| Latency p50 / p95 | 3.0s / 62.5s |
| Estimated cost at list price | $0.0257 (free tier used) |
<!-- eval:end -->

Notes: gpt-oss-120b was used for the first runs and gpt-oss-20b for later ones, because of free limits. Cost uses gpt-oss-120b prices. Some completed runs took about 60 seconds, the server time limit, so their replies were likely cut off. Task success means no check failed, not that every order was finished. Errors seen: free rate limits, broken tool names and a null max_total value.

## Extra features

- Voice ordering: tap the mic to speak, replies can be read aloud.
- Hinglish: type or speak Hindi in English letters.
- Suggestions that follow the time of day.
- "Your usual": reorder your last order in one tap, with the same safety checks.

## Fixed after the eval run

Two of the nine errored intents (22 and 26) failed with
`max_total: expected number, but got null`. An optional parameter means
"leave it out"; some models leave it out and others send it as null.

The schemas now accept null on every optional parameter, and `callTool`
strips nulls before validation so no handler changed. The fix had to go in
the schema rather than in the handler: the provider validates the model's
tool call against the published JSON Schema on its own servers, so the call
was rejected before it reached this app at all.

Locked by `src/lib/__tests__/tool-args.test.ts`, which replays the exact
arguments from both failures. The eval numbers below were measured before
this fix and have not been re-run.

## AI usage log

**Tools.** Claude (Anthropic) for planning, most of the code, tests,
debugging and documents. Inside the product, Genie runs on Groq
(gpt-oss models).

**What I did.** Picked the stack from Claude's suggestions (Next.js, Neon, Vercel, Groq),
set up the accounts, ran every command, deployed, tested the live app by hand
and sent back logs, screenshots and screen recordings of what was wrong.

**How the AI's work was checked.** Type check, unit tests, production build,
`test-live.mjs` against the deployed URL, and the eval run against the live
site, scored from database rows.

**Where the AI was wrong and it had to be fixed.**

- The first model id suggested had been retired, so every chat call failed.
- The Gemini free tier turned out to allow very few requests, so I moved to Groq.
- Optional tool arguments rejected `null`, so two eval orders failed.
- "A light dinner" returned heavy food, which led to the `style` filter.
- Early screens looked like a template and were redesigned more than once.
- The docs claimed a veg filter that did not exist. A final check found it.

**Where no AI is used.** Allergen, diet, budget and confirmation checks, order
status and the injection cleaner are plain TypeScript. No model decides them.

---

## What does not work yet

- The free Groq limit is small, so the chat can stop for a minute or a day.
- The model sometimes sends a broken tool name, and that turn fails.
- Genie sometimes adds a dish without writing a reply.
- The model can set the higher-amount approval flag itself.
- A typed "yes" relies on the model. The Yes button does not.
- Delivery time uses straight-line distance.
- Light and hearty dishes come from a hand-written table.
- No group orders and no weather-based suggestions.
- Voice input needs Chrome or Edge.
- Order tracking in the web app polls every few seconds; it is not pushed.

---

## What is where

```
src/lib/guardrails.ts      the single gate
src/lib/injection.ts       ten patterns, sentence-level removal
src/lib/confirmation.ts    hashed carts, single use, five minutes
src/lib/order-clock.ts     status as a function of elapsed time
src/lib/diet.ts            jain ⊂ veg ⊂ eggetarian ⊂ nonveg
src/lib/tools/             the eight tools, one Zod schema each
src/app/mcp/route.ts       the MCP server
src/app/api/chat/route.ts  Genie
evals/run.ts               the harness
```

`ARCHITECTURE.md` explains the decisions behind these.

---

## Stack

Next.js 16 on Vercel, Postgres on Neon via Drizzle, `mcp-handler` for the
transport, Vercel AI SDK for Genie, Zod for every tool boundary. Money is
stored in paise as integers. Tokens are opaque and stored as SHA-256 hashes,
so they can be revoked.
