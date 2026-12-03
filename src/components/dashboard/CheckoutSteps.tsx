"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { PLANS } from "@/lib/payments/plans";
import { checkoutHref, readCheckoutIntent, type CheckoutIntent } from "@/lib/payments/checkout";

/**
 * The plan a client picked, carried through onboarding as ?plan=…&interval=…
 * Read after mount (not useSearchParams) so pages need no Suspense boundary.
 */
export function useCheckoutIntent(): CheckoutIntent | null {
  const [intent, setIntent] = useState<CheckoutIntent | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- URL is only readable after mount
    setIntent(readCheckoutIntent(new URLSearchParams(window.location.search)));
  }, []);
  return intent;
}

export type CheckoutStep = "details" | "contract" | "payment";

const STEPS: { id: CheckoutStep; label: string; path: string }[] = [
  { id: "details", label: "Реквизиты", path: "/dashboard/setup" },
  { id: "contract", label: "Договор", path: "/dashboard/contract" },
  { id: "payment", label: "Оплата", path: "/dashboard/subscription" },
];

/**
 * Реквизиты → Договор → Оплата. Finished steps link back (keeping the chosen
 * plan); the current one is highlighted.
 */
export function CheckoutSteps({
  current,
  done,
  intent,
  className,
}: {
  current: CheckoutStep;
  done: Partial<Record<CheckoutStep, boolean>>;
  intent?: CheckoutIntent | null;
  className?: string;
}) {
  const plan = intent ? PLANS[intent.plan] : undefined;

  return (
    <nav aria-label="Шаги подключения" className={cn("rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5", className)}>
      <ol className="flex items-center gap-2 sm:gap-3">
        {STEPS.map((step, i) => {
          const isDone = !!done[step.id] && step.id !== current;
          const isCurrent = step.id === current;
          const content = (
            <>
              <span
                className={cn(
                  "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-black",
                  isDone && "bg-neon text-black",
                  isCurrent && "border-2 border-neon text-neon",
                  !isDone && !isCurrent && "border border-white/15 text-neutral-500",
                )}
              >
                {isDone ? <Check className="h-4 w-4" aria-hidden /> : i + 1}
              </span>
              <span
                className={cn(
                  "text-[10px] sm:text-xs font-black uppercase tracking-widest",
                  isCurrent ? "text-white" : isDone ? "text-neutral-300" : "text-neutral-500",
                )}
              >
                {step.label}
              </span>
            </>
          );
          return (
            <li key={step.id} className="flex flex-1 items-center gap-2 sm:gap-3 min-w-0" aria-current={isCurrent ? "step" : undefined}>
              {isDone ? (
                <Link href={checkoutHref(step.path, intent)} className="flex items-center gap-2 min-w-0 hover:opacity-80">
                  {content}
                </Link>
              ) : (
                <span className="flex items-center gap-2 min-w-0">{content}</span>
              )}
              {i < STEPS.length - 1 && <span className="hidden sm:block h-px flex-1 bg-white/10" aria-hidden />}
            </li>
          );
        })}
      </ol>
      {plan && intent && (
        <p className="mt-3 text-[10px] font-bold uppercase tracking-widest text-neutral-500">
          Выбранный тариф: <span className="text-neon">{plan.name}</span> · {intent.interval === "yearly" ? "год" : "месяц"}
        </p>
      )}
    </nav>
  );
}
