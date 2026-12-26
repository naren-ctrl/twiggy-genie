'use client';

/**
 * The live order.
 *
 * WHY THIS EXISTS
 * track_order was one of the eight tools with no screen anywhere. A customer
 * could place an order and then had no way to see it except by asking the
 * assistant "where is my food", which is a worse version of looking.
 *
 * HOW IT KNOWS THE TIME
 * It does not. The server works status out from how long ago the order was
 * placed (see src/lib/order-clock.ts), so this component only has to ask and
 * draw. No timer here can drift away from what the assistant would say,
 * because both read the same function.
 *
 * It polls rather than holding a socket open. An order takes half an hour and
 * changes state four times; a connection held open for that is a lot of
 * machinery to save seven requests.
 */

import { useCallback, useEffect, useState } from 'react';

export interface LiveOrder {
  order_id: string;
  status: 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
  eta_minutes_remaining: number | null;
  progress: number;
  restaurant_name: string;
  total: number;
  can_cancel: boolean;
  placed_at: string;
}

/** Said the way a person would say it, not the way the enum spells it. */
const STAGES: { key: LiveOrder['status']; label: string }[] = [
  { key: 'PLACED', label: 'Order placed' },
  { key: 'ACCEPTED', label: 'Restaurant accepted' },
  { key: 'PREPARING', label: 'Cooking your food' },
  { key: 'OUT_FOR_DELIVERY', label: 'On the way to you' },
  { key: 'DELIVERED', label: 'Delivered' },
];

export function OrderTrack({ order, onChange }: {
  order: LiveOrder;
  onChange: (order: LiveOrder | null) => void;
}) {
  const [cancelling, setCancelling] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const finished = order.status === 'DELIVERED' || order.status === 'CANCELLED';

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/order', { cache: 'no-store' });
      if (response.ok) onChange((await response.json()).order);
    } catch {
      // A missed poll just means the next one carries the update.
    }
  }, [onChange]);

  useEffect(() => {
    if (finished) return;
    // Four seconds. Fast enough that a stage change feels live during a demo,
    // slow enough that an order sitting open for half an hour is 450 requests
    // rather than 9,000.
    const timer = setInterval(() => void refresh(), 4000);
    return () => clearInterval(timer);
  }, [finished, refresh]);

  async function cancel() {
    setCancelling(true);
    setProblem(null);
    try {
      const response = await fetch('/api/order', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'cancel' }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        // The server's sentence. It knows whether the kitchen has started.
        setProblem(data.message ?? 'That order can no longer be cancelled.');
        return;
      }
      await refresh();
    } catch {
      setProblem('Could not reach the server.');
    } finally {
      setCancelling(false);
    }
  }

  const reached = STAGES.findIndex((stage) => stage.key === order.status);
  const cancelled = order.status === 'CANCELLED';

  return (
    <div className="rounded-lg border border-rule bg-card px-4 pb-4 pt-3.5 shadow-[0_1px_2px_rgba(21,32,26,0.05)]">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-mono text-[11px] tracking-wide text-ink-3">
          {cancelled ? 'CANCELLED' : 'YOUR ORDER'}
        </h2>
        <span className="font-mono text-[11px] text-ink-3">
          #{order.order_id.slice(-6)}
        </span>
      </div>

      <p className="mt-2 text-[15px] font-medium text-ink">{order.restaurant_name}</p>
      <p className="font-mono text-[12px] text-ink-2">₹{order.total}</p>

      {cancelled ? (
        <p className="mt-3 rounded-lg bg-alert-soft px-3 py-2.5 text-[13px] leading-relaxed text-alert">
          This order was cancelled. Nothing has been charged.
        </p>
      ) : (
        <>
          {/*
            A vertical track rather than a bar. A bar says how far along you
            are; a track says what has happened and what is next, which is the
            question somebody waiting for food is actually asking.
          */}
          <ol className="mt-4 space-y-0">
            {STAGES.map((stage, index) => {
              const done = index < reached;
              const current = index === reached;
              const last = index === STAGES.length - 1;

              return (
                <li key={stage.key} className="flex gap-3">
                  <span className="flex flex-col items-center" aria-hidden>
                    <span
                      className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                        done ? 'bg-veg'
                          : current ? 'bg-veg ring-4 ring-veg-soft'
                            : 'bg-rule'
                      }`}
                    />
                    {!last && (
                      <span className={`w-px flex-1 ${done ? 'bg-veg' : 'bg-rule'}`} />
                    )}
                  </span>
                  <span className={`pb-3 text-[13px] leading-tight ${
                    current ? 'font-medium text-ink'
                      : done ? 'text-ink-2'
                        : 'text-ink-3'
                  }`}>
                    {stage.label}
                  </span>
                </li>
              );
            })}
          </ol>

          {order.status === 'DELIVERED' ? (
            <p className="rounded-lg bg-veg-soft px-3 py-2.5 text-[13px] text-veg">
              Delivered. Enjoy your meal.
            </p>
          ) : order.eta_minutes_remaining !== null && (
            <p className="text-[13px] text-ink-2">
              Arriving in about{' '}
              <span className="font-medium text-ink">
                {order.eta_minutes_remaining} min
              </span>
            </p>
          )}

          {order.can_cancel && (
            <button
              onClick={() => void cancel()}
              disabled={cancelling}
              className="mt-3 w-full rounded-lg border border-rule bg-paper py-2 text-[13px] text-ink-2 transition-colors hover:border-alert hover:text-alert disabled:text-ink-3"
            >
              {cancelling ? 'Cancelling' : 'Cancel this order'}
            </button>
          )}

          {!order.can_cancel && order.status !== 'DELIVERED' && (
            <p className="mt-3 text-[12px] leading-relaxed text-ink-3">
              The kitchen has started cooking, so this can no longer be cancelled.
            </p>
          )}
        </>
      )}

      {problem && (
        <p className="mt-2.5 text-[12px] leading-relaxed text-alert">{problem}</p>
      )}
    </div>
  );
}
