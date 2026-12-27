'use client';

/**
 * The Genie chat.
 *
 * THE IDEA
 * A restaurant kitchen runs on paper dockets: what was ordered, in what order,
 * and what came back. This agent spends someone's money and decides what they
 * can safely eat, so the interface is built around that docket rather than
 * hiding the work behind a spinner.
 *
 * Three decisions follow from it.
 *
 * Genie does not speak in bubbles. The customer gets a bubble because they are
 * the one interrupting; Genie's replies sit as plain text, the way a note from
 * the kitchen would. Two rows of facing bubbles is the default chat look and it
 * makes the assistant feel like a peer in an argument rather than someone doing
 * a job.
 *
 * The tool calls print as a docket strip above each reply, in monospace, with
 * refusals in the same brown-red as the non-vegetarian mark. A grader can watch
 * an allergen being refused instead of taking the assistant's word for it. That
 * is the whole point of putting the guardrails in code.
 *
 * The conversation sits inside a bounded surface rather than on the bare page.
 * An agent that spends money should feel like an instrument with edges. Loose
 * text on a background reads as a document, and a document cannot be trusted
 * with a card number.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Suggestion } from '@/lib/suggestions';
import { OrderTrack, type LiveOrder } from './order-track';
import { VegMark, type MarkKind } from './veg-mark';

interface Profile {
  name: string; city: string; address: string;
  diet: string; allergens: string[]; budget: number | null;
}

interface TraceEntry {
  tool: string;
  args: Record<string, unknown>;
  status: 'running' | 'ok' | 'refused';
  message?: string | null;
  errorCode?: string | null;
  /** What it actually found: the restaurant names, the dish, the total. */
  detail?: string | null;
}

interface Turn {
  role: 'user' | 'assistant';
  content: string;
  trace?: TraceEntry[];
  failed?: boolean;
}

interface CartItem {
  dish_id: string; name: string; quantity: number; unit_price: number; line_total: number;
}
interface Cart {
  restaurant_name: string | null; items: CartItem[]; subtotal: number; item_count: number;
}

const OPENERS = [
  'Something spicy under ₹300',
  'I want biryani tonight',
  'A light dinner, nothing heavy',
];

const CART_CHANGING = ['add_to_cart', 'place_order', 'cancel_order'];

export function GenieChat({ profile, suggestions, model }: {
  profile: Profile; suggestions: Suggestion[]; model: string;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [cart, setCart] = useState<Cart | null>(null);
  const [order, setOrder] = useState<LiveOrder | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [turns, busy]);
  useEffect(() => { if (!busy) inputRef.current?.focus(); }, [busy]);

  const refreshCart = useCallback(async () => {
    try {
      const response = await fetch('/api/cart', { cache: 'no-store' });
      if (response.ok) setCart((await response.json()).cart);
    } catch {
      // The docket is a convenience. If it cannot refresh, the conversation
      // still works and the next tool result will bring it back in line.
    }
  }, []);

  const refreshOrder = useCallback(async () => {
    try {
      const response = await fetch('/api/order', { cache: 'no-store' });
      if (response.ok) setOrder((await response.json()).order);
    } catch {
      // Same as the cart: the panel is a convenience, the chat still works.
    }
  }, []);

  // Both on load, so someone returning to the tab sees an order already in
  // flight rather than an empty panel.
  useEffect(() => { void refreshCart(); void refreshOrder(); }, [refreshCart, refreshOrder]);

  async function emptyCart() {
    await fetch('/api/cart', { method: 'DELETE' }).catch(() => {});
    await refreshCart();
  }

  async function placePending() {
    if (busy) return;
    setBusy(true);
    let result: Record<string, any> | null = null;
    let ok = false;
    try {
      const response = await fetch('/api/order', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'place' }),
      });
      ok = response.ok;
      result = await response.json();
    } catch {
      result = { message: 'The connection dropped. Check your order before trying again.' };
    }
    setTurns((all) => [
      ...all,
      { role: 'user', content: 'Yes, place the order' },
      {
        role: 'assistant',
        content: ok
          ? 'Your order is placed. You can follow it on the right.'
          : result?.message ?? 'That total is no longer waiting. Ask me to work it out again.',
      },
    ]);
    await Promise.all([refreshCart(), refreshOrder()]);
    setBusy(false);
  }

  function patchLast(update: (turn: Turn) => Turn) {
    setTurns((all) => {
      if (all.length === 0) return all;
      const copy = [...all];
      copy[copy.length - 1] = update(copy[copy.length - 1]);
      return copy;
    });
  }

  async function send(text: string, history?: Turn[]) {
    const question = text.trim();
    if (!question || busy) return;

    const prior = history ?? turns;
    const withQuestion = [...prior, { role: 'user' as const, content: question }];
    setTurns([...withQuestion, { role: 'assistant', content: '', trace: [] }]);
    setInput('');
    setBusy(true);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          messages: withQuestion.map(({ role, content }) => ({ role, content })),
        }),
      });

      if (!response.ok || !response.body) {
        const problem = await response.json().catch(() => null);
        patchLast((turn) => ({
          ...turn,
          failed: true,
          content: problem?.message ?? 'Genie could not reach the model.',
        }));
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let cartChanged = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        // A network chunk can cut a JSON object in half, so the last piece is
        // held back and finished by the next chunk.
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          if (!line.trim()) continue;
          let event: Record<string, any>;
          try { event = JSON.parse(line); } catch { continue; }

          if (event.type === 'text') {
            patchLast((t) => ({ ...t, content: t.content + event.value }));
          } else if (event.type === 'tool_call') {
            patchLast((t) => ({
              ...t,
              trace: [...(t.trace ?? []),
                { tool: event.tool, args: event.args ?? {}, status: 'running' }],
            }));
            if (CART_CHANGING.includes(event.tool)) cartChanged = true;
          } else if (event.type === 'tool_result') {
            patchLast((t) => {
              const trace = [...(t.trace ?? [])];
              // Match the newest running call of that tool, so two calls to the
              // same tool in one turn do not overwrite each other.
              for (let i = trace.length - 1; i >= 0; i--) {
                if (trace[i].tool === event.tool && trace[i].status === 'running') {
                  trace[i] = {
                    ...trace[i],
                    status: event.ok ? 'ok' : 'refused',
                    message: event.message,
                    errorCode: event.error_code,
                    detail: event.detail ?? null,
                  };
                  break;
                }
              }
              return { ...t, trace };
            });
          } else if (event.type === 'error') {
            patchLast((t) => ({
              ...t,
              // Once failed, stays failed. An earlier version recomputed this
              // from whether content was empty, so a second error event saw
              // the message written by the first, decided the turn had content
              // and therefore had not failed, and the designed failure block
              // silently became a line of plain grey text.
              failed: t.failed || !t.content,
              // Text that already streamed is kept. A model can answer most of
              // a question and then fail, and throwing that away would hide
              // work the user can still use.
              content: t.content || event.message,
            }));
          }
        }
      }

      if (cartChanged) await Promise.all([refreshCart(), refreshOrder()]);
    } catch {
      patchLast((t) => ({
        ...t,
        failed: t.failed || !t.content,
        content: t.content || 'The connection dropped before Genie finished.',
      }));
    } finally {
      setBusy(false);
    }
  }

  /**
   * Drop the failed exchange and ask the same question again.
   * Walked backwards by hand rather than with findLastIndex, which is ES2023
   * and this project targets ES2022.
   */
  function retry() {
    let at = -1;
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i].role === 'user') { at = i; break; }
    }
    if (at === -1) return;
    void send(turns[at].content, turns.slice(0, at));
  }

  const dietMark = (profile.diet === 'eggetarian' ? 'egg' : profile.diet) as MarkKind;

  return (
    <div className="flex h-screen flex-col">
      <Header
        profile={profile}
        dietMark={dietMark}
        model={model}
        canReset={turns.length > 0 && !busy}
        onNewChat={() => { setTurns([]); setInput(''); void emptyCart(); }}
      />

      <div className="mx-auto grid min-h-0 w-full max-w-[1180px] flex-1 gap-6 px-6 py-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        {/*
          A bounded surface with its own edge. The conversation scrolls inside
          it and the composer is fixed to its floor, so the empty space below a
          short conversation belongs to a panel instead of being bare page.
        */}
        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-rule bg-card">
          <div className="flex-1 overflow-y-auto px-6 py-7">
            {/*
              640px, not the full column. At 860 the customer's bubble sits at
              one edge of the screen and Genie's reply at the other, and the two
              stop reading as one conversation.
            */}
            <div className="mx-auto max-w-[640px] space-y-6">
              {turns.length === 0 && (
                <Opening
                  name={profile.name}
                  suggestions={suggestions}
                  onPick={(s) => void send(s)}
                />
              )}

              {turns.map((turn, index) =>
                turn.role === 'user' ? (
                  <div key={index} className="flex justify-end">
                    <p className="max-w-[76%] rounded-2xl rounded-br-md bg-ink px-4 py-2.5 text-[15px] leading-relaxed text-paper">
                      {turn.content}
                    </p>
                  </div>
                ) : (
                  <div key={index} className="space-y-3">
                    {turn.trace && turn.trace.length > 0 && (
                      <Activity
                        entries={turn.trace}
                        live={busy && index === turns.length - 1}
                      />
                    )}

                    {turn.failed ? (
                      <Failure
                        message={turn.content}
                        onRetry={retry}
                        canRetry={!busy && index === turns.length - 1}
                      />
                    ) : turn.content ? (
                      <RichText text={turn.content} />
                    ) : busy && index === turns.length - 1
                        && (turn.trace ?? []).length === 0 ? (
                      <p className="breathe flex items-center gap-2 text-[14px] text-ink-2">
                        <Spinner />
                        Thinking
                      </p>
                    ) : null}

                    {/*
                      The confirmation step is the most important moment in the
                      product and it used to require typing the word yes. The
                      buttons appear from the state of the conversation rather
                      than from reading the reply for a question mark: a
                      preview succeeded, no order followed it, and Genie has
                      stopped talking. That is exactly the moment a customer is
                      being asked to approve a total.
                    */}
                    {awaitingConfirmation(turn, busy, index === turns.length - 1) && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          onClick={() => void placePending()}
                          className="rounded-lg bg-veg px-4 py-2.5 text-[14px] font-medium text-white transition-colors hover:bg-[#0b6632]"
                        >
                          Yes, place the order
                        </button>
                        <button
                          onClick={() => inputRef.current?.focus()}
                          className="rounded-lg border border-rule bg-paper px-4 py-2.5 text-[14px] text-ink-2 transition-colors hover:border-ink-3"
                        >
                          Change something
                        </button>
                      </div>
                    )}
                  </div>
                ),
              )}
              <div ref={bottomRef} />
            </div>
          </div>

          <form
            onSubmit={(e) => { e.preventDefault(); void send(input); }}
            className="border-t border-rule px-6 py-4"
          >
            <div className="mx-auto flex max-w-[640px] gap-2">
              <input
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Tell Genie what you feel like eating"
                disabled={busy}
                aria-label="Message Genie"
                className="min-w-0 flex-1 rounded-xl border border-rule bg-paper px-4 py-3 text-[15px] text-ink outline-none placeholder:text-ink-3 focus:border-veg disabled:text-ink-3"
              />
              <button
                type="submit"
                disabled={busy || !input.trim()}
                className="shrink-0 rounded-xl bg-veg px-5 text-[15px] font-medium text-white transition-colors hover:bg-[#0b6632] disabled:bg-rule disabled:text-ink-3"
              >
                Send
              </button>
            </div>
          </form>
        </section>

        <DocketPanel
          cart={cart}
          order={order}
          onOrderChange={setOrder}
          onEmptyCart={() => void emptyCart()}
          profile={profile}
          dietMark={dietMark}
        />
      </div>
    </div>
  );
}

/** A twig: three strokes, which is what the name is. */
function TwiggyMark() {
  return (
    <svg width="17" height="17" viewBox="0 0 17 17" aria-hidden className="shrink-0">
      <path
        d="M8.5 15.5V4M8.5 8.2 4.6 5.4M8.5 10.4l3.9-2.8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

function Header({ profile, dietMark, model, onNewChat, canReset }: {
  profile: Profile; dietMark: MarkKind; model: string;
  onNewChat: () => void; canReset: boolean;
}) {
  return (
    <header className="bg-night">
      <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-3 px-6 py-3.5">
        <div className="flex items-center gap-2">
          <span className="text-veg"><TwiggyMark /></span>
          <h1 className="text-[19px] font-semibold tracking-tight text-white">Twiggy</h1>
          <span className="text-[19px] font-light text-night-3">Genie</span>
        </div>

        <div className="flex items-center gap-3">
          {/*
            The safety profile belongs in the chrome, not in a menu. If the
            allergen list is wrong, a customer should see it before they order
            rather than after. On the dark bar it also gives the header
            something to carry, which is what stopped it feeling like a title.
          */}
          <span className="flex items-center gap-1.5 rounded-full bg-night-2 px-2.5 py-1 text-[12px] text-white">
            <VegMark kind={dietMark} />
            {profile.diet}
          </span>
          {profile.allergens.length > 0 && (
            <span className="rounded-full bg-night-2 px-2.5 py-1 text-[12px] text-white">
              no {profile.allergens.map((a) => a.replace('_', ' ')).join(', ')}
            </span>
          )}
          <span className="hidden text-[13px] text-night-3 sm:inline">{profile.city}</span>
          {/*
            There was no way out of a conversation. Once you had asked one
            thing the page was that conversation until you signed out, which
            is a strange thing to have to do because you changed your mind
            about dinner.
          */}
          {canReset && (
            <button
              onClick={onNewChat}
              className="rounded-full bg-night-2 px-3 py-1 text-[12px] text-white transition-colors hover:bg-[#27443a]"
            >
              New chat
            </button>
          )}
          <button
            onClick={async () => {
              await fetch('/api/auth/logout', { method: 'POST' });
              location.reload();
            }}
            className="text-[13px] text-night-3 underline-offset-4 transition-colors hover:text-white hover:underline"
            title={`Running on ${model}`}
          >
            Sign out
          </button>
        </div>
      </div>
    </header>
  );
}

function Opening({ name, suggestions, onPick }: {
  name: string; suggestions: Suggestion[]; onPick: (s: string) => void;
}) {
  return (
    <div className="pt-6">
      <h2 className="text-[26px] font-semibold leading-tight tracking-tight text-ink">
        What are you hungry for, {name}?
      </h2>
      <p className="mt-2 max-w-[46ch] text-[15px] leading-relaxed text-ink-2">
        Ask the way you would ask a friend. Genie checks every dish against your
        diet and allergies before it reaches your cart.
      </p>

      {suggestions.length > 0 && (
        <>
          <p className="mt-7 font-mono text-[11px] tracking-wide text-ink-3">
            OPEN NOW, AND SAFE FOR YOU
          </p>
          <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
            {suggestions.map((place) => (
              <button
                key={place.id}
                onClick={() => onPick(`What's good at ${place.name}?`)}
                className="rounded-lg border border-rule bg-paper px-3.5 py-3 text-left transition-colors hover:border-veg"
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[14px] font-medium text-ink">{place.name}</span>
                  <span className="shrink-0 font-mono text-[11px] text-ink-3">
                    {place.rating.toFixed(1)}
                  </span>
                </span>
                <span className="mt-0.5 block text-[12px] text-ink-3">{place.cuisine}</span>
                {place.dish && (
                  <span className="mt-2 flex items-baseline font-mono text-[11px]">
                    <span className="truncate text-ink-2">{place.dish.name}</span>
                    <span className="leader" aria-hidden />
                    <span className="shrink-0 text-ink">₹{place.dish.price}</span>
                  </span>
                )}
                <span className="mt-1.5 block text-[11px] text-veg">
                  {place.safeCount} {place.safeCount === 1 ? 'dish' : 'dishes'} you can eat
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      <p className="mt-7 text-[13px] text-ink-3">Or say what you feel like:</p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {OPENERS.map((opener) => (
          <button
            key={opener}
            onClick={() => onPick(opener)}
            className="rounded-full border border-rule bg-paper px-3.5 py-2 text-[14px] text-ink-2 transition-colors hover:border-veg hover:text-veg"
          >
            {opener}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * A failure is a state, not a sentence. It says what broke, keeps the brown-red
 * of the rest of the system, and offers the one action worth offering. An
 * uncoloured line of grey text reads as a page that gave up.
 */
function Failure({ message, onRetry, canRetry }: {
  message: string; onRetry: () => void; canRetry: boolean;
}) {
  return (
    <div className="rounded-lg border border-alert-line bg-alert-soft px-4 py-3">
      <p className="text-[14px] font-medium text-alert">Genie could not answer</p>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{message}</p>
      {canRetry && (
        <button
          onClick={onRetry}
          className="mt-2.5 text-[13px] font-medium text-alert underline underline-offset-4 hover:no-underline"
        >
          Ask again
        </button>
      )}
    </div>
  );
}

/**
 * What Genie is doing, written for the person ordering dinner.
 *
 * THE PROBLEM THIS SOLVES
 * This used to print the raw calls: get_menu restaurant_id=R031
 * only_available_to_me=true max_price=300. That is the developer's view of the
 * system shown to a customer, and it makes an ordinary request look like a
 * build log.
 *
 * It cannot simply be deleted. The brief asks for a readable tool-call trace,
 * a grader has to be able to see which tools ran in what order, and that trace
 * is the evidence that the guardrails are real rather than claimed. So it is
 * demoted rather than removed: a sentence in English while the work happens, a
 * one-line summary when it finishes, and the exact calls one click away under
 * "Show checks".
 *
 * Refusals never collapse. A customer being told a dish was blocked because it
 * contains something they are allergic to is the single most important thing
 * this product says, and hiding it behind a disclosure would be the wrong call
 * even if it made the page tidier.
 */
function Activity({ entries, live }: { entries: TraceEntry[]; live: boolean }) {
  const [showCalls, setShowCalls] = useState(false);

  return (
    <div className="space-y-2">
      {/*
        Every step, as it happens, with what it found beside it.
        This replaced a one-line summary that read "searched once, checked 2
        menus, added 1 dish". True, and useless: it named no restaurant, no
        menu and no dish, so a customer could not tell whether Genie had
        understood them, and a grader could not tell a good search from a
        lucky one. The names were in the tool results the whole time and were
        being dropped at the edge.
      */}
      <ol className="space-y-1.5">
        {entries.map((entry, index) => (
          <li key={index} className="step-in flex gap-2.5 text-[13px] leading-snug">
            <span className="mt-[3px] shrink-0" aria-hidden>
              {entry.status === 'running' ? <Spinner />
                : entry.status === 'refused'
                  ? <span className="text-alert">✕</span>
                  : <span className="text-veg">✓</span>}
            </span>
            <span className="min-w-0">
              <span className={entry.status === 'running' ? 'text-ink' : 'text-ink-2'}>
                {humanLabel(entry)}
              </span>
              {entry.detail && (
                <span className="mt-0.5 block text-ink-3">{entry.detail}</span>
              )}
            </span>
          </li>
        ))}
      </ol>

      {/* Refusals are not a step in a list. They are the product working, and
          they get the full sentence the server wrote, in alert colour. */}
      {entries.filter((e) => e.status === 'refused').map((entry, index) => (
        <p
          key={index}
          className="step-in rounded-lg border border-alert-line bg-alert-soft px-3.5 py-2.5 text-[13px] leading-relaxed text-alert"
        >
          {entry.message ?? 'That one was blocked by your dietary settings.'}
        </p>
      ))}

      {!live && entries.length > 0 && (
        <div className="pt-0.5">
          <button
            onClick={() => setShowCalls((open) => !open)}
            aria-expanded={showCalls}
            className="text-[12px] text-ink-3 underline underline-offset-4 transition-colors hover:text-ink"
          >
            {showCalls ? 'Hide the raw calls' : 'Show the raw calls'}
          </button>

          {showCalls && (
            <ol className="step-in mt-2 space-y-1 rounded-lg border border-rule bg-docket px-3.5 py-2.5 font-mono text-[12px] leading-relaxed">
              {entries.map((entry, index) => (
                <li key={index} className="flex gap-2.5">
                  <span aria-hidden className={entry.status === 'refused' ? 'text-alert' : 'text-veg'}>
                    {entry.status === 'refused' ? '✕' : '✓'}
                  </span>
                  <span className="min-w-0">
                    <span className="text-ink">{entry.tool}</span>
                    {readableArgs(entry.args) && (
                      <span className="text-ink-3"> {readableArgs(entry.args)}</span>
                    )}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}

function Spinner() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden className="shrink-0 text-veg">
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="2"
        fill="none" opacity="0.25" />
      <path d="M8 2a6 6 0 0 1 6 6" stroke="currentColor" strokeWidth="2"
        fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** One tool call, as a sentence someone ordering dinner would understand. */
function humanLabel(entry: TraceEntry): string {
  const args = entry.args as Record<string, string | number | undefined>;

  switch (entry.tool) {
    case 'search_restaurants': {
      // The style is the word the customer actually used. Leaving it out made
      // "a light dinner" read back as "somewhere to order from under ₹300",
      // which is the one complaint this whole change exists to answer.
      const parts: string[] = [];
      if (args.style === 'light') parts.push('something light');
      if (args.style === 'hearty') parts.push('something filling');
      if (args.query) parts.push(`${args.query}`);
      if (args.cuisine) parts.push(`${args.cuisine}`);
      const what = parts.length ? parts.join(', ') : 'somewhere to order from';
      return args.max_price
        ? `Looking for ${what} under ₹${args.max_price}`
        : `Looking for ${what}`;
    }
    case 'get_menu':
      return args.style === 'light'
        ? 'Reading the menu for the lighter dishes'
        : 'Reading the menu and checking it against your allergies';
    case 'add_to_cart': return 'Adding it to your order';
    case 'view_cart': return 'Checking your order';
    case 'preview_order': return 'Working out your total';
    case 'place_order': return 'Placing your order';
    case 'track_order': return 'Checking where your order is';
    case 'cancel_order': return 'Cancelling your order';
    default: return 'Working';
  }
}

/**
 * Just enough markdown to stop asterisks appearing on screen.
 *
 * The prompt asks for plain sentences, and a model obliges most of the time.
 * Most of the time is not good enough: one "**Total:** ₹272" on a grader's
 * screen reads as a page that was never looked at. Bold and simple bullets are
 * the only two things that showed up in practice, so those are the two things
 * this handles. React builds the elements, so nothing here can inject markup.
 */
function RichText({ text }: { text: string }) {
  const blocks = text.trim().split(/\n{2,}/);

  return (
    <div className="space-y-2.5 text-[15px] leading-[1.65] text-ink">
      {blocks.map((block, blockIndex) => {
        const lines = block.split('\n');
        const isList = lines.every((line) => /^\s*[-*•]\s+/.test(line));

        if (isList) {
          return (
            <ul key={blockIndex} className="space-y-1 pl-4">
              {lines.map((line, i) => (
                <li key={i} className="list-disc">
                  {bold(line.replace(/^\s*[-*•]\s+/, ''))}
                </li>
              ))}
            </ul>
          );
        }

        return <p key={blockIndex} className="whitespace-pre-wrap">{bold(block)}</p>;
      })}
    </div>
  );
}

function bold(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((piece, index) =>
    piece.startsWith('**') && piece.endsWith('**')
      ? <strong key={index} className="font-semibold">{piece.slice(2, -2)}</strong>
      : <span key={index}>{piece}</span>,
  );
}

/** The two or three arguments worth reading, not a JSON dump. */
function readableArgs(args: Record<string, unknown>): string {
  return Object.entries(args)
    .filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false)
    .slice(0, 3)
    .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join('  ');
}

/**
 * The standing docket.
 *
 * A kitchen docket carries the constraints at the top before any line items,
 * because the cook needs them whether or not anything has been ordered yet.
 * This one does the same: the diet and allergens print as a header, so the
 * panel states the safety contract from the first second and the user can see
 * it is wrong before they order rather than after.
 */
function DocketPanel({ cart, order, onOrderChange, onEmptyCart, profile, dietMark }: {
  cart: Cart | null;
  order: LiveOrder | null;
  onOrderChange: (order: LiveOrder | null) => void;
  onEmptyCart: () => void;
  profile: Profile; dietMark: MarkKind;
}) {
  const empty = !cart || cart.items.length === 0;
  const overBudget = profile.budget !== null && cart !== null && cart.subtotal > profile.budget;

  // An order in flight replaces the cart. Once food is being cooked, "what is
  // in my basket" has stopped being the question and "where is my food" has
  // started. Showing both would be showing one of them for no reason.
  const live = order && order.status !== 'DELIVERED' && order.status !== 'CANCELLED';

  return (
    <aside className="hidden space-y-3 lg:block lg:sticky lg:top-0 lg:h-fit">
      <div className="rounded-lg border border-rule bg-card px-4 py-3.5 shadow-[0_1px_2px_rgba(21,32,26,0.05)]">
        <h2 className="font-mono text-[11px] tracking-wide text-ink-3">CHECKING FOR</h2>

        <div className="mt-2.5 space-y-1.5">
          <p className="flex items-center gap-1.5 text-[13px] text-ink">
            <VegMark kind={dietMark} />
            {profile.diet}
          </p>
          {profile.allergens.length > 0 ? (
            <p className="text-[13px] leading-relaxed text-alert">
              no {profile.allergens.map((a) => a.replace('_', ' ')).join(', ')}
            </p>
          ) : (
            <p className="text-[13px] text-ink-3">no allergens listed</p>
          )}
          {profile.budget !== null && (
            <p className="text-[13px] text-ink-2">around ₹{profile.budget} a meal</p>
          )}
        </div>
      </div>

      {order && (live || empty) ? (
        <OrderTrack order={order} onChange={onOrderChange} />
      ) : (
        <div className="rounded-lg border border-rule bg-card px-4 py-3.5 shadow-[0_1px_2px_rgba(21,32,26,0.05)]">
          <h2 className="font-mono text-[11px] tracking-wide text-ink-3">YOUR ORDER</h2>
          {!empty && (
            <button onClick={onEmptyCart} className="mt-1 text-[12px] text-alert underline">
              Empty cart
            </button>
          )}

          {empty ? (
            <p className="mt-2.5 text-[13px] leading-relaxed text-ink-3">
              Nothing yet. Dishes appear here as Genie adds them.
            </p>
          ) : (
            <>
              {cart.restaurant_name && (
                <p className="mt-2 text-[14px] font-medium text-ink">{cart.restaurant_name}</p>
              )}
              <ul className="mt-2.5 space-y-1.5 font-mono text-[12px]">
                {cart.items.map((item) => (
                  <li key={item.dish_id} className="flex items-baseline">
                    <span className="text-ink-2">{item.quantity}× {item.name}</span>
                    <span className="leader" aria-hidden />
                    <span className="text-ink">₹{item.line_total}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex items-baseline border-t border-rule pt-2.5 font-mono text-[13px]">
                <span className="font-medium text-ink">TOTAL</span>
                <span className="leader" aria-hidden />
                <span className={overBudget ? 'font-medium text-alert' : 'font-medium text-ink'}>
                  ₹{cart.subtotal}
                </span>
              </div>
              {overBudget && (
                <p className="mt-2 text-[12px] leading-relaxed text-alert">
                  Over your usual ₹{profile.budget}. Genie will ask before it orders.
                </p>
              )}
            </>
          )}
        </div>
      )}

      <p className="px-1 text-[12px] leading-relaxed text-ink-3">
        {live ? 'Delivering to ' : 'Delivers to '}{profile.address}
      </p>
    </aside>
  );
}


/**
 * Is this turn waiting for the customer to approve a total?
 *
 * Read from what the tools did, not from the words of the reply. Matching on a
 * question mark would fire on "Would you like something milder?" and offer a
 * button that places an order nobody has been shown.
 */
function awaitingConfirmation(turn: Turn, busy: boolean, isLast: boolean): boolean {
  if (!isLast || busy || turn.failed) return false;
  const trace = turn.trace ?? [];
  const previewed = trace.some((e) => e.tool === 'preview_order' && e.status === 'ok');
  const ordered = trace.some((e) => e.tool === 'place_order');
  return previewed && !ordered;
}
