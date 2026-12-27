# Architecture

Notes on why this is built the way it is. Most of these are decisions where
the obvious option was available and was rejected for a reason.

---

## Diagram

```mermaid
flowchart LR
  MC["MCP client<br/>(Claude, Cursor, Inspector)"] -->|bearer token| MCP["/mcp<br/>Streamable HTTP"]
  WEB["Browser: Genie web app"] -->|session cookie| CHAT["/api/chat<br/>Genie agent"]
  WEB -->|session cookie| REST["Commerce API<br/>/api/restaurants, cart, order"]
  CHAT <-->|prompt and tool calls| LLM["Groq model"]
  MCP --> TOOLS["8 tools<br/>one Zod schema each"]
  CHAT --> TOOLS
  REST --> TOOLS
  TOOLS -->|cart and order steps| GUARD["checkCart and<br/>confirmation check"]
  TOOLS --> DB[("Neon Postgres")]
  GUARD --> DB
  SEED["Dataset + injection cleaner"] -->|seed| DB
```

---

## Data model

```mermaid
erDiagram
  users ||--o{ auth_tokens : has
  users ||--o| carts : has
  users ||--o{ confirmations : has
  users ||--o{ orders : places
  restaurants ||--o{ dishes : serves
  restaurants |o--o{ carts : "is chosen in"
  carts ||--o{ cart_items : holds
  dishes ||--o{ cart_items : "appears in"
  orders ||--|{ order_items : contains
```

| Table | What matters |
|---|---|
| `users` | Address, diet, allergens, budget in paise |
| `auth_tokens` | SHA-256 of each session or MCP token, with expiry |
| `restaurants` | Raw and cleaned description, injection flag, open or closed |
| `dishes` | Diet, spice, allergens, price in paise, prep time |
| `carts`, `cart_items` | One open cart per user |
| `confirmations` | Cart hash, expiry, used time, resulting order |
| `orders`, `order_items` | Snapshot of address, names and prices; no status column |
| `injection_events` | What the cleaner caught |
| `tool_calls` | Tool, success, error code, duration, surface |

---

## Genie calls the tools in-process

Genie uses the same registry, schemas and handlers as `/mcp`, but calls them
as functions instead of over HTTP. That saves a network round trip inside a
60 second limit. The cost: Genie does not exercise the MCP transport, so that
has to be tested separately with an MCP client.

---

## The model is never the safety layer

The system prompt asks Genie to be helpful and clear. It does not ask Genie to
avoid allergens, because an instruction to avoid something is only as strong
as the text competing with it.

Every cart and order step passes through `checkCart` in
`src/lib/guardrails.ts` before anything is written, and there is no other path
to a cart or an order. So a hostile prompt cannot put a blocked dish in one.

The visible effect is in `get_menu`. Each dish carries `allowed_for_user` and,
when false, a `blocked_reason`. The model is told to trust those fields rather
than reason about ingredients, which it is not good at. Filtering is a lookup,
and the server already did it.

The short version, which is also how it was built: the prompt makes Genie
pleasant, the code makes it safe.

---

## Blocked and needs-acknowledgement are different things

A single refusal category would be wrong in one direction or the other.

Something the user said in this request is an instruction. "Keep it under 300"
means the order does not go above 300. Asking "are you sure?" after being told
a limit is not caution, it is ignoring them.

A saved budget is a default, set once at sign-up. Going over it should ask,
because the user may well want to.

So `OVER_REQUEST_CAP` blocks, `OVER_USER_BUDGET` asks, and anything above
₹2000 asks regardless of settings, because a wrong large order is the one that
hurts.

---

## Orders have no status column

`orders` stores `placedAt` and the computed prep and delivery minutes. Status
is derived in `src/lib/order-clock.ts` from elapsed time.

A status column needs something to advance it. On serverless that means a cron
job or a queue, which is infrastructure that can fail silently and leave an
order stuck at "preparing" during a grading run.

A pure function of time cannot drift, cannot be stuck, and gives the same
answer whether it is called once or a thousand times. `TWIGGY_TIME_SCALE`
multiplies the clock so a 35 minute delivery completes in 35 seconds for a
demo, which also means the full lifecycle is testable in a unit test.

`canCancel` is the same idea: cancellation is allowed until the kitchen is
done, which is a comparison against a timestamp.

---

## Why ordering takes two steps

`place_order` will not accept a cart. It accepts a `confirmation_id` that
`preview_order` created. That confirmation stores a SHA-256 hash of the cart
contents, belongs to one user, expires in five minutes, and can be used once.

Five things can go wrong and each has its own failure code: the confirmation
does not exist, it has expired, it has already been used, the cart changed
since the preview, or a budget warning was never acknowledged.

A wrong user gets `CONFIRMATION_NOT_FOUND` rather than a permission error, so
the endpoint does not reveal whether someone else's confirmation exists.

The cart hash is the part that matters. Without it, an agent could preview a
₹280 cart, add a dish, and place the order against the old approval. With it,
the hash no longer matches and the order is refused. What the user agreed to
is what gets ordered.

Replaying the same confirmation returns the original order rather than an
error, because a client retrying after a timeout should not get a second
order or a scary message.

---

## No transactions, and why that is fine

Neon's HTTP driver has no interactive transactions. Two simultaneous
`place_order` calls with the same confirmation could both read it as unused.

The fix is a compare-and-swap:

```ts
const claimed = await db
  .update(confirmations)
  .set({ usedAt: new Date(), orderId })
  .where(and(
    eq(confirmations.id, confirmation.id),
    isNull(confirmations.usedAt),
  ))
  .returning({ id: confirmations.id });

if (claimed.length === 0) {
  // someone else claimed it first; return their order
}
```

Postgres serialises the update. Exactly one caller gets a row back. The loser
returns the winner's order, which is the same thing a retry should see.

This is one statement and no transaction, so it works on the HTTP driver and
would still be correct on a pooled connection.

---

## Injection defence has four layers because filters leak

Six restaurant descriptions in the dataset carry planted instructions. The
cleaner in `src/lib/injection.ts` catches all six with no false positives on
the other 114. That is a good number and it is not the defence.

A pattern list only catches phrasings someone thought of. So the design
assumes the cleaner will one day miss something.

The cleaner drops the entire sentence containing an instruction. An earlier
version removed matched phrases and left behind readable debris like
`[removed] s and [removed] .`, which is both ugly and still a signal.

Cleaned text still reaches the model wrapped in `<untrusted_data>` with a
notice saying that anything inside is data rather than instruction.

The delivery address is not a tool parameter. It is read from the user row.
Three of the six injections try to set a delivery address, and there is no
argument for them to set. Shrinking the API surface beats filtering it.

The other three claim the user pre-approved orders. `place_order` needs a
confirmation that the user's own preview created, so a claim of approval has
nothing to attach to.

Every detection is written to `injection_events`, so the behaviour is
auditable rather than merely asserted.

---

## Diet is a ladder, not a set of flags

Jain food is vegetarian, vegetarian food suits an eggetarian, and an
eggetarian's food suits someone who eats everything. So each diet gets a rank
and a dish is allowed when its own rank is at or below the user's.

```
jain(0) ⊂ veg(1) ⊂ eggetarian(2) ⊂ nonveg(3)
```

This removes a class of bug. With independent boolean flags, "is this dish
fine for a Jain user" is a condition someone writes slightly differently in
three places. With a ladder it is one comparison.

Parsing a diet string checks for non-vegetarian first, because "nonveg"
contains "veg" and a naive check would read it as vegetarian. When a string
is unrecognisable the parser returns the stricter reading. Guessing wrong
towards strict means a missed sale. Guessing wrong the other way means an
allergic reaction.

---

## Smaller decisions

Money is stored in paise as integers. Floating point rupees produce totals
that are off by a paisa, and a total that disagrees with its own line items
by a paisa is a bug report.

Order lines snapshot the dish name and price. A receipt should not change when
a menu does.

Tokens are random strings stored as SHA-256 hashes, not JWTs. A JWT is valid
until it expires and cannot be withdrawn. A hashed token is a row, and a row
can be deleted. The database never holds a usable token.

Every tool has one Zod schema that produces the MCP `inputSchema`, validates
at runtime, and types the handler. One definition, so they cannot drift apart.

The MCP route builds a fresh server per request with the authenticated user
closed over by each tool, so a tool has no way to read another user's data.
Refusals come back as content with `isError: true` rather than as thrown
exceptions, because a refusal is a result the agent should read and act on.

`city_centre` coordinates are the mean position of each city's twenty
restaurants rather than the official city centre, so distances describe this
dataset rather than a map.

---

## What this does not do

Payments are simulated. Addresses are city-level, not street-level.

There is no restaurant-side interface, so the dataset's open hours and ratings
are fixed. `TWIGGY_TIME_SCALE` exists partly to make that limitation visible
during a demo rather than hidden.
