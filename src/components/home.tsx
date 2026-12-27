'use client';

/**
 * The opening screen: what to eat now, your usual, moods and safe places.
 */
import { useEffect, useState } from 'react';
import type { Suggestion } from '@/lib/suggestions';

interface Usual { restaurant: string; total: number; items: string[] }

/** Bonus: suggestions that follow the time of day, from the user's own clock. */
function mealFor(hour: number) {
  if (hour >= 5 && hour < 11) return { hello: 'Good morning', meal: 'Breakfast', picks: ['A light South Indian breakfast', 'Idli or dosa under ₹200'] };
  if (hour >= 11 && hour < 16) return { hello: 'Good afternoon', meal: 'Lunch', picks: ['A filling lunch under ₹300', 'Biryani for lunch'] };
  if (hour >= 16 && hour < 19) return { hello: 'Good evening', meal: 'Snack time', picks: ['Street food under ₹200', 'Something spicy for a snack'] };
  if (hour >= 19 && hour < 23) return { hello: 'Good evening', meal: 'Dinner', picks: ['A light dinner, nothing heavy', 'A proper dinner under ₹400'] };
  return { hello: 'Still up', meal: 'Late night', picks: ['Something quick that is open now', 'A small late-night bite'] };
}

const MOODS = [
  ['🌶️', 'Spicy', 'Something spicy under ₹300'],
  ['🥗', 'Light', 'A light meal, nothing heavy'],
  ['🍛', 'Biryani', 'I want biryani'],
  ['🥞', 'South Indian', 'South Indian food under ₹300'],
  ['🥡', 'Chinese', 'Chinese food under ₹350'],
  ['⚡', 'Quick', 'Something that arrives in 30 minutes'],
];

const HINGLISH = ['Kuch teekha chahiye, 300 ke andar', 'Aaj kuch halka khana hai'];

const COVERS: Record<string, [string, string]> = {
  Biryani: ['🍛', 'from-amber-100 to-orange-200'],
  Chinese: ['🥡', 'from-rose-100 to-orange-100'],
  Desserts: ['🍨', 'from-pink-100 to-fuchsia-100'],
  Healthy: ['🥗', 'from-lime-100 to-emerald-100'],
  'North Indian': ['🫓', 'from-yellow-100 to-amber-200'],
  Seafood: ['🦐', 'from-sky-100 to-cyan-100'],
  'South Indian': ['🥞', 'from-emerald-100 to-teal-100'],
  'Street Food': ['🥟', 'from-orange-100 to-yellow-100'],
};

export function HomeScreen({ name, suggestions, onPick, onReordered }: {
  name: string;
  suggestions: Suggestion[];
  onPick: (text: string) => void;
  onReordered: (message: string, ready: boolean) => void;
}) {
  // Set after mount: the server does not know the customer's local time.
  const [time, setTime] = useState<ReturnType<typeof mealFor> | null>(null);
  const [usual, setUsual] = useState<Usual | null>(null);
  const [ask, setAsk] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [working, setWorking] = useState(false);

  useEffect(() => {
    setTime(mealFor(new Date().getHours()));
    fetch('/api/usual', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setUsual(d?.usual ?? null))
      .catch(() => {});
  }, []);

  async function reorder(acknowledge: boolean) {
    setWorking(true);
    setNote('');
    try {
      const response = await fetch('/api/usual', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ acknowledge }),
      });
      const data = await response.json();
      if (!response.ok) setNote(data.message);
      else if (!data.ready) setAsk(data.total);
      else onReordered(
        `Your usual from ${usual?.restaurant} is in the cart: ${usual?.items.join(', ')}. Total ₹${data.total}. Shall I place it?`,
        true,
      );
    } catch {
      setNote('The connection dropped. Try again.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="space-y-8 pt-2">
      <div>
        <p className="text-[13px] font-medium uppercase tracking-wider text-veg">{time?.meal ?? 'Twiggy Genie'}</p>
        <h2 className="mt-1 text-[30px] font-semibold leading-tight tracking-tight text-ink">
          {time?.hello ?? 'Hello'}, {name}.
        </h2>
        <p className="mt-1 text-[15px] text-ink-2">
          Every dish is checked against your diet and allergies before it reaches your cart.
        </p>
        {time && (
          <div className="mt-4 flex flex-wrap gap-2">
            {time.picks.map((pick) => (
              <button key={pick} onClick={() => onPick(pick)}
                className="rounded-full bg-veg px-4 py-2 text-[14px] font-medium text-white hover:bg-[#0b6632]">
                {pick}
              </button>
            ))}
          </div>
        )}
      </div>

      {usual && (
        <div className="rounded-2xl border border-veg bg-veg-soft p-4">
          <p className="text-[12px] font-semibold uppercase tracking-wider text-veg">Your usual</p>
          <p className="mt-1 text-[16px] font-semibold text-ink">{usual.restaurant}</p>
          <p className="text-[13px] text-ink-2">{usual.items.join(', ')} · last time ₹{usual.total}</p>
          <button disabled={working} onClick={() => void reorder(ask !== null)}
            className="mt-3 rounded-lg bg-ink px-4 py-2 text-[14px] font-medium text-white disabled:opacity-50">
            {ask !== null ? `₹${ask} is fine, continue` : 'Order this again'}
          </button>
          <span className="ml-3 text-[12px] text-ink-3">Replaces your current cart</span>
          {note && <p className="mt-2 text-[13px] text-alert">{note}</p>}
        </div>
      )}

      <div>
        <p className="text-[14px] font-semibold text-ink">What is the mood?</p>
        <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
          {MOODS.map(([icon, label, text]) => (
            <button key={label} onClick={() => onPick(text)}
              className="rounded-2xl border border-rule bg-card py-3 text-center transition hover:-translate-y-0.5 hover:border-veg hover:shadow-md">
              <span className="block text-[26px]" aria-hidden>{icon}</span>
              <span className="mt-1 block text-[12px] font-medium text-ink-2">{label}</span>
            </button>
          ))}
        </div>
      </div>

      {suggestions.length > 0 && (
        <div>
          <p className="text-[14px] font-semibold text-ink">Open now, and safe for you</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {suggestions.map((place) => {
              const [icon, colours] = COVERS[place.cuisine] ?? ['🍽️', 'from-stone-100 to-stone-200'];
              return (
                <button key={place.id} onClick={() => onPick(`What's good at ${place.name}?`)}
                  className="overflow-hidden rounded-2xl border border-rule bg-card text-left transition hover:-translate-y-0.5 hover:shadow-lg">
                  <span className={`relative flex h-20 items-center justify-center bg-gradient-to-br ${colours} text-[36px]`}>
                    <span aria-hidden>{icon}</span>
                    <span className="absolute right-2 top-2 rounded-md bg-veg px-1.5 py-0.5 text-[11px] font-semibold text-white">
                      ★ {place.rating.toFixed(1)}
                    </span>
                  </span>
                  <span className="block px-3.5 py-3">
                    <span className="block truncate text-[15px] font-semibold text-ink">{place.name}</span>
                    <span className="block text-[12px] text-ink-3">
                      {place.cuisine} · {place.safeCount} dishes you can eat
                    </span>
                    {place.dish && (
                      <span className="mt-1.5 block truncate text-[12px] text-ink-2">
                        {place.dish.name} · ₹{place.dish.price}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div>
        <p className="text-[13px] text-ink-3">Hinglish bhi chalega:</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {HINGLISH.map((text) => (
            <button key={text} onClick={() => onPick(text)}
              className="rounded-full border border-rule bg-card px-3.5 py-2 text-[14px] text-ink-2 hover:border-veg">
              {text}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
