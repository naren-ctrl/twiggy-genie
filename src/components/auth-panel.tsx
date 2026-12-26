'use client';

/**
 * Sign up, or sign in.
 *
 * WHY THE ALLERGIES ARE NOT AT THE BOTTOM
 * The usual shape for this form is email, password, then a row of optional
 * extras. Here the allergies are the point. They are the only thing standing
 * between a user and a dish that could hurt them, and a user who skips them
 * gets an assistant with nothing to protect them from.
 *
 * So the form says what it is for before it asks for anything: this is where
 * you tell Twiggy what you cannot eat. Email and password come after, as the
 * administrative part they are.
 */

import { useState } from 'react';
import { CITY_NAMES } from '@/lib/cities';
import { ALLERGENS } from '@/lib/guardrails';
import { VegMark, type MarkKind } from './veg-mark';

const DIET_CHOICES: { value: string; mark: MarkKind; label: string; note: string }[] = [
  { value: 'jain', mark: 'jain', label: 'Jain', note: 'No onion, garlic or roots' },
  { value: 'veg', mark: 'veg', label: 'Vegetarian', note: 'No egg, no meat' },
  { value: 'eggetarian', mark: 'egg', label: 'Egg is fine', note: 'Vegetarian plus egg' },
  { value: 'nonveg', mark: 'nonveg', label: 'Everything', note: 'No restriction' },
];

export function AuthPanel() {
  const [mode, setMode] = useState<'signup' | 'login'>('signup');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [diet, setDiet] = useState('veg');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/signup';
    const body = mode === 'login'
      ? { email, password }
      : {
          email, password, name: name || 'there', city, diet, allergens,
          ...(budget ? { budget: Number(budget) } : {}),
        };

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        // The server's sentence, not a generic one. It knows what went wrong.
        setError(data.message ?? 'That did not work. Check the details and try again.');
        return;
      }
      location.reload();
    } catch {
      setError('Could not reach the server. Check that it is running.');
    } finally {
      setBusy(false);
    }
  }

  const toggle = (value: string) =>
    setAllergens((all) =>
      all.includes(value) ? all.filter((a) => a !== value) : [...all, value]);

  return (
    /*
      A full-height split rather than two columns on one cream page.
      The dark half gives the product a face before anyone has signed in, and
      it puts the refusal docket on a surface where it reads as a terminal
      rather than as a stray box. The form keeps the light half to itself,
      because a form is for filling in, not for looking at.
    */
    <div className="grid min-h-screen w-full lg:grid-cols-2">
      <div className="flex flex-col justify-center bg-night px-8 py-14 lg:px-14">
        <div className="mx-auto w-full max-w-[460px]">
          <div className="flex items-center gap-2">
            <span className="text-veg"><LeafMark /></span>
            <span className="text-[20px] font-semibold tracking-tight text-white">Twiggy</span>
            <span className="text-[20px] font-light text-night-3">Genie</span>
          </div>

          <h1 className="mt-10 text-[38px] font-semibold leading-[1.08] tracking-tight text-white">
            Order dinner by saying<br />what you feel like.
          </h1>

          <p className="mt-5 max-w-[44ch] text-[15px] leading-[1.65] text-night-3">
            Tell Genie you want something spicy under ₹300 and it finds it, builds
            the order and shows you the total before anything is bought.
          </p>

          <div className="mt-10 border-t border-night-2 pt-8">
            <p className="max-w-[44ch] text-[14px] leading-relaxed text-night-3">
              You see every check as it happens, including the ones that stop an
              order:
            </p>

            {/* A real docket. These are the actual tool names and the actual
                refusal sentence the server returns, so the landing page shows
                the product rather than describing it. */}
            <ol className="mt-4 space-y-2 rounded-lg bg-night-2 px-4 py-3.5 font-mono text-[12px] leading-relaxed">
              <li className="flex gap-2.5">
                <span className="text-veg">✓</span>
                <span><span className="text-white">search_restaurants</span>
                  <span className="text-night-3">  cuisine=Chinese  max_price=300</span></span>
              </li>
              <li className="flex gap-2.5">
                <span className="text-[#f08d7a]">✕</span>
                <span>
                  <span className="text-white">add_to_cart</span>
                  <span className="text-night-3">  dish_id=D0184</span>
                  <span className="mt-1 block text-[#f08d7a]">
                    &quot;Hakka Noodles&quot; contains peanut, which you are allergic to.
                    I cannot add it.
                  </span>
                </span>
              </li>
            </ol>
          </div>

          <p className="mt-8 max-w-[44ch] text-[13px] leading-relaxed text-night-3">
            Genie also works from Claude, Cursor or any assistant that speaks MCP,
            using the same account and the same rules.
          </p>
        </div>
      </div>

      <div className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-[400px] rounded-xl border border-rule bg-card p-6 shadow-[0_1px_3px_rgba(21,32,26,0.05)]">
          <div className="flex gap-5 border-b border-rule text-[14px]">
            {(['signup', 'login'] as const).map((value) => (
              <button
                key={value}
                onClick={() => { setMode(value); setError(null); }}
                className={`-mb-px border-b-2 pb-2.5 ${
                  mode === value
                    ? 'border-veg font-medium text-ink'
                    : 'border-transparent text-ink-3 hover:text-ink-2'
                }`}
              >
                {value === 'signup' ? 'New account' : 'Sign in'}
              </button>
            ))}
          </div>

          <form onSubmit={submit} className="mt-5 space-y-4">
            {mode === 'signup' && (
              <>
                <Field label="What can't you eat?">
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGENS.map((a) => {
                      const on = allergens.includes(a);
                      return (
                        <button
                          key={a} type="button" onClick={() => toggle(a)}
                          aria-pressed={on}
                          className={`rounded-full border px-3 py-1.5 text-[13px] transition-colors ${
                            on
                              ? 'border-alert bg-alert-soft font-medium text-alert'
                              : 'border-rule text-ink-2 hover:border-ink-3'
                          }`}
                        >
                          {a.replace('_', ' ')}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-2 text-[12px] leading-relaxed text-ink-3">
                    {allergens.length === 0
                      ? 'Leave empty if none apply.'
                      : `Genie will refuse anything with ${allergens.map((a) => a.replace('_', ' ')).join(' or ')}.`}
                  </p>
                </Field>

                <Field label="How do you eat?">
                  <div className="grid grid-cols-2 gap-1.5">
                    {DIET_CHOICES.map((choice) => (
                      <button
                        key={choice.value} type="button"
                        onClick={() => setDiet(choice.value)}
                        aria-pressed={diet === choice.value}
                        className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                          diet === choice.value
                            ? 'border-veg bg-veg-soft'
                            : 'border-rule hover:border-ink-3'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                          <VegMark kind={choice.mark} />
                          {choice.label}
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-tight text-ink-3">
                          {choice.note}
                        </span>
                      </button>
                    ))}
                  </div>
                </Field>

                <div className="grid grid-cols-[1fr_1fr] gap-2.5">
                  <Field label="Name">
                    <input
                      value={name} onChange={(e) => setName(e.target.value)}
                      className={inputClass} autoComplete="given-name"
                    />
                  </Field>
                  <Field label="City">
                    {/*
                      A native select is drawn by the operating system, so it
                      arrives with its own font, its own height and its own
                      arrow, and sits in the form looking like it came from a
                      different page. appearance-none hands the drawing back to
                      us; the element underneath is still a real select, so the
                      keyboard and screen readers lose nothing.
                    */}
                    <div className="relative">
                      <select
                        value={city} onChange={(e) => setCity(e.target.value)}
                        className={`${inputClass} cursor-pointer appearance-none pr-9`}
                      >
                        {CITY_NAMES.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                      <svg
                        viewBox="0 0 10 6" aria-hidden
                        className="pointer-events-none absolute right-3.5 top-1/2 h-[6px] w-[10px] -translate-y-1/2 text-ink-3"
                      >
                        <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.5"
                          fill="none" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </div>
                  </Field>
                </div>

                <Field
                  label="Usual spend"
                  hint="Genie asks before going over it"
                >
                  {/*
                    Not type="number". That renders a pair of browser spinners
                    which no other control on this page has, and a stray scroll
                    over the field silently changes someone's budget.
                  */}
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[15px] text-ink-3">
                      ₹
                    </span>
                    <input
                      inputMode="numeric"
                      value={budget}
                      placeholder="500"
                      onChange={(e) => setBudget(e.target.value.replace(/[^0-9]/g, '').slice(0, 5))}
                      className={`${inputClass} pl-7`}
                    />
                  </div>
                </Field>
              </>
            )}

            <Field label="Email">
              <input
                type="email" required value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={inputClass} autoComplete="email"
              />
            </Field>

            <Field label="Password" hint={mode === 'signup' ? '8 characters or more' : undefined}>
              <input
                type="password" required
                minLength={mode === 'signup' ? 8 : undefined}
                value={password} onChange={(e) => setPassword(e.target.value)}
                className={inputClass}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              />
            </Field>

            {error && (
              <p className="rounded-lg bg-alert-soft px-3 py-2.5 text-[13px] leading-relaxed text-alert">
                {error}
              </p>
            )}

            <button
              type="submit" disabled={busy}
              className="w-full rounded-lg bg-veg py-3 text-[15px] font-medium text-white transition-colors hover:bg-[#0b6632] disabled:bg-rule disabled:text-ink-3"
            >
              {busy ? 'One moment' : mode === 'signup' ? 'Create account' : 'Sign in'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

/*
  bg-paper, not bg-card. These sit on a white card, so a white field is just a
  thin grey rectangle and the form reads as a set of outlines. The cream gives
  each field a floor to sit on, which is the difference between a form you can
  scan and one you have to hunt through.
*/
const inputClass =
  'w-full rounded-lg border border-rule bg-paper px-3.5 py-2.5 text-[15px] text-ink outline-none transition-colors placeholder:text-ink-3 focus:border-veg focus:bg-card';

function Field({ label, hint, children }: {
  label: string; hint?: string; children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="text-[13px] font-medium text-ink">{label}</span>
      {hint && <span className="ml-2 text-[12px] font-normal text-ink-3">{hint}</span>}
      <div className="mt-1.5">{children}</div>
    </label>
  );
}

/** A twig: three strokes, which is what the name is. */
function LeafMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 17 17" aria-hidden className="shrink-0">
      <path
        d="M8.5 15.5V4M8.5 8.2 4.6 5.4M8.5 10.4l3.9-2.8"
        stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" fill="none"
      />
    </svg>
  );
}
