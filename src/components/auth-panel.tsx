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
  const [address, setAddress] = useState('');
  const [step, setStep] = useState<1 | 2>(1);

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
          ...(address.trim() ? { address: address.trim() } : {}),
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

  const signup = mode === 'signup';

  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_top,var(--color-veg-soft),var(--color-paper)_60%)] px-4 pb-16">
      <header className="mx-auto flex max-w-[1000px] items-center justify-between py-5">
        <div className="flex items-center gap-2">
          <span className="text-veg"><LeafMark /></span>
          <span className="text-[20px] font-semibold tracking-tight text-ink">Twiggy</span>
          <span className="text-[20px] font-light text-ink-3">Genie</span>
        </div>
        <button type="button" onClick={() => { setMode(signup ? 'login' : 'signup'); setError(null); }}
          className="rounded-full border border-rule bg-card px-4 py-2 text-[14px] font-medium text-ink hover:border-veg">
          {signup ? 'Sign in' : 'Create account'}
        </button>
      </header>

      <div className="mx-auto max-w-[640px] pt-6 text-center">
        <h1 className="text-[34px] font-semibold leading-tight tracking-tight text-ink sm:text-[44px]">
          {signup ? <>Say what you feel like.<br /><span className="text-veg">Eat what is safe for you.</span></> : 'Welcome back'}
        </h1>
        <p className="mt-3 text-[15px] text-ink-2">
          {signup ? 'Type or speak, in English or Hinglish. Nothing is ordered until you say yes.' : 'Your food rules and your usual are waiting.'}
        </p>
      </div>

      <form onSubmit={submit}
        className={`mx-auto mt-8 space-y-5 rounded-3xl border border-rule bg-card p-6 shadow-xl sm:p-8 ${signup ? 'max-w-[560px]' : 'max-w-[380px]'}`}>
        {signup && (
          <div className="flex items-center gap-2 text-[12px] font-semibold text-ink-3">
            <span className="h-1.5 flex-1 rounded-full bg-veg" />
            <span className={`h-1.5 flex-1 rounded-full ${step === 2 ? 'bg-veg' : 'bg-rule'}`} />
            <span>Step {step} of 2</span>
          </div>
        )}

        {signup && step === 1 ? (
          <>
            <div>
              <p className="text-[15px] font-semibold text-ink">How do you eat?</p>
              <div className="mt-3 grid grid-cols-2 gap-2.5">
                {DIET_CHOICES.map((choice) => (
                  <button key={choice.value} type="button" onClick={() => setDiet(choice.value)}
                    aria-pressed={diet === choice.value}
                    className={`rounded-2xl border p-3.5 text-left ${diet === choice.value ? 'border-veg bg-veg-soft ring-1 ring-veg' : 'border-rule hover:border-ink-3'}`}>
                    <span className="flex items-center gap-1.5 text-[14px] font-medium text-ink">
                      <VegMark kind={choice.mark} />{choice.label}
                    </span>
                    <span className="mt-1 block text-[12px] text-ink-3">{choice.note}</span>
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="text-[15px] font-semibold text-ink">Any allergies?</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {ALLERGENS.map((value) => (
                  <button key={value} type="button" onClick={() => toggle(value)}
                    aria-pressed={allergens.includes(value)}
                    className={`rounded-full border px-4 py-2 text-[13px] ${allergens.includes(value) ? 'border-alert bg-alert-soft font-semibold text-alert' : 'border-rule text-ink-2 hover:border-ink-3'}`}>
                    {value.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>
            <button type="button" onClick={() => setStep(2)}
              className="w-full rounded-xl bg-veg py-3.5 text-[15px] font-semibold text-white hover:bg-[#0b6632]">
              Continue
            </button>
          </>
        ) : (
          <>
            {signup && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Name">
                    <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} autoComplete="given-name" />
                  </Field>
                  <Field label="City">
                    <select value={city} onChange={(e) => setCity(e.target.value)} className={inputClass}>
                      {CITY_NAMES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </Field>
                </div>
                <Field label="Delivery address" hint="Optional">
                  <input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={200}
                    className={inputClass} autoComplete="street-address" />
                </Field>
                <Field label="Usual spend in ₹" hint="Genie asks before going over it">
                  <input inputMode="numeric" value={budget} placeholder="500" className={inputClass}
                    onChange={(e) => setBudget(e.target.value.replace(/[^0-9]/g, '').slice(0, 5))} />
                </Field>
              </>
            )}
            <Field label="Email">
              <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
                className={inputClass} autoComplete="email" />
            </Field>
            <Field label="Password" hint={signup ? '8 characters or more' : undefined}>
              <input type="password" required minLength={signup ? 8 : undefined} value={password}
                onChange={(e) => setPassword(e.target.value)} className={inputClass}
                autoComplete={signup ? 'new-password' : 'current-password'} />
            </Field>
            {error && <p className="rounded-lg bg-alert-soft px-3 py-2.5 text-[13px] text-alert">{error}</p>}
            <div className="flex gap-2">
              {signup && (
                <button type="button" onClick={() => setStep(1)} className="rounded-xl border border-rule px-5 text-[14px] text-ink-2">
                  Back
                </button>
              )}
              <button type="submit" disabled={busy}
                className="flex-1 rounded-xl bg-veg py-3.5 text-[15px] font-semibold text-white hover:bg-[#0b6632] disabled:bg-rule">
                {busy ? 'One moment' : signup ? 'Create account' : 'Sign in'}
              </button>
            </div>
          </>
        )}
      </form>

      <div className="mx-auto mt-10 grid max-w-[760px] gap-3 text-center sm:grid-cols-3">
        {[['🛡️', 'Allergies checked in code'], ['✋', 'You approve every order'], ['🔌', 'Works from any MCP assistant']].map(([icon, text]) => (
          <div key={text} className="rounded-2xl border border-rule bg-card px-4 py-4 text-[13px] text-ink-2">
            <span className="block text-[24px]" aria-hidden>{icon}</span>{text}
          </div>
        ))}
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
