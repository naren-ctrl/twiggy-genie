/**
 * The Indian food marker: a square outline with a filled dot inside.
 *
 * Green means vegetarian, brown-red means it is not. This mark is required on
 * packaged food in India, so anyone who buys food there reads it instantly,
 * without a legend and without English. Using the real mark rather than a word
 * or a coloured pill means a user can check a dish at a glance, which is the
 * single most useful thing this interface can do for someone with a diet.
 *
 * Jain food has no official mark, so it gets the green one with a leaf, which
 * is the convention menus already use.
 */

export type MarkKind = 'veg' | 'egg' | 'nonveg' | 'jain';

const COLOURS: Record<MarkKind, string> = {
  veg: 'var(--color-veg)',
  jain: 'var(--color-veg)',
  // Egg sits between the two in Indian menus and is usually drawn in amber.
  egg: '#B47514',
  nonveg: 'var(--color-alert)',
};

const LABELS: Record<MarkKind, string> = {
  veg: 'Vegetarian',
  jain: 'Jain friendly',
  egg: 'Contains egg',
  nonveg: 'Non-vegetarian',
};

export function VegMark({ kind, size = 14 }: { kind: MarkKind; size?: number }) {
  const colour = COLOURS[kind];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      role="img"
      aria-label={LABELS[kind]}
      className="inline-block shrink-0 align-[-0.15em]"
    >
      <rect
        x="1" y="1" width="14" height="14" rx="2.5"
        fill="none" stroke={colour} strokeWidth="1.5"
      />
      {/*
        Jain food is vegetarian, so it carries the same green mark. I tried a
        leaf inside the square to tell them apart and it rendered as an
        unreadable blob at 14px, which is worse than nothing: a mark people
        cannot decode is a mark they stop trusting. The word beside it does
        that job instead, and the mark stays factually correct.
      */}
      <circle cx="8" cy="8" r="3.4" fill={colour} />
    </svg>
  );
}

/** The marker plus its word, for places where the mark alone is too terse. */
export function DietChip({ kind }: { kind: MarkKind }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-ink-2">
      <VegMark kind={kind} />
      {LABELS[kind]}
    </span>
  );
}

/** Map the dataset's own fields onto a mark. */
export function markFor(vegType: string, jainFriendly?: boolean): MarkKind {
  if (vegType === 'nonveg') return 'nonveg';
  if (vegType === 'egg') return 'egg';
  return jainFriendly ? 'jain' : 'veg';
}
