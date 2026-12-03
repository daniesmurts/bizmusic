"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Gift } from "lucide-react";
import { grantGiftAction, revokeGiftAction } from "@/lib/actions/admin-gifts";
import { GIFT_MAX_MONTHS, isGifted } from "@/lib/payments/checkout";
import { PLANS } from "@/lib/payments/plans";
import type { AdminBusiness } from "@/types/admin";
import { cn } from "@/lib/utils";

const formatDate = (d: Date | string) =>
  new Date(d).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Moscow" });

const inputClass =
  "w-full h-12 rounded-xl border border-white/10 bg-white/5 px-4 text-sm text-white outline-none focus:border-neon/50";
const labelClass = "text-[10px] font-black uppercase tracking-widest text-neutral-500";

/** Grant, extend or revoke a gifted plan for one client (giveaways, partners). */
export function GiftPlanDialog({ client }: { client: AdminBusiness }) {
  const queryClient = useQueryClient();
  const [isOpen, setIsOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [planSlug, setPlanSlug] = useState(
    client.giftedUntil && client.currentPlanSlug && client.currentPlanSlug in PLANS ? client.currentPlanSlug : "business-pro",
  );
  const [months, setMonths] = useState(3);
  const [note, setNote] = useState("");
  const overlayRef = useRef<HTMLDivElement>(null);

  const gifted = isGifted({ subscriptionStatus: client.subscriptionStatus, giftedUntil: client.giftedUntil, rebillId: client.hasCard ? "card" : null });
  const paying = client.subscriptionStatus === "ACTIVE" && client.hasCard;
  const licenseSigned = client.licenses?.[0]?.documentStatus === "READY" || !!client.licenses?.[0]?.pdfUrl;

  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [isOpen]);

  async function done(message: string) {
    toast.success(message);
    setIsOpen(false);
    await queryClient.invalidateQueries({ queryKey: ["admin-clients"] });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const result = await grantGiftAction({ businessId: client.id, planSlug, months, note });
      if (!result.success) toast.error(result.error);
      else await done(`Подарок выдан до ${formatDate(result.giftedUntil)}. Клиенту отправлено письмо.`);
    } catch {
      toast.error("Произошла ошибка. Попробуйте снова.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRevoke() {
    if (!window.confirm(`Отозвать подарок у «${client.legalName}»? Доступ к музыке закроется сразу.`)) return;
    setIsSubmitting(true);
    try {
      const result = await revokeGiftAction(client.id);
      if (!result.success) toast.error(result.error ?? "Не удалось отозвать подарок");
      else await done("Подарок отозван");
    } catch {
      toast.error("Произошла ошибка. Попробуйте снова.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        disabled={paying}
        title={paying ? "Платная подписка с картой: подарок недоступен" : gifted ? "Подарок: продлить или отозвать" : "Подарить тариф"}
        aria-label="Подарить тариф"
        className={cn(
          "w-10 h-10 rounded-xl border flex items-center justify-center transition-all",
          gifted
            ? "bg-neon/10 border-neon/30 text-neon hover:bg-neon/20"
            : "bg-white/5 border-white/10 text-neutral-400 hover:bg-white/10 hover:text-white",
          paying && "opacity-30 cursor-not-allowed hover:bg-white/5 hover:text-neutral-400",
        )}
      >
        <Gift className="w-4 h-4" />
      </button>

      {isOpen && (
        <div
          ref={overlayRef}
          onClick={(e) => e.target === overlayRef.current && setIsOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm px-4 text-left"
        >
          <div role="dialog" aria-modal="true" aria-labelledby={`gift-title-${client.id}`} className="w-full max-w-md glass-dark border border-white/10 rounded-[2rem] p-8 space-y-6 shadow-2xl">
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-neon/10 border border-neon/20 flex items-center justify-center">
                  <Gift className="w-5 h-5 text-neon" />
                </div>
                <h2 id={`gift-title-${client.id}`} className="text-xl font-black uppercase tracking-tight text-white">
                  {gifted ? "Продлить подарок" : "Подарить тариф"}
                </h2>
              </div>
              <p className="text-sm text-white font-bold">{client.legalName}</p>
              <p className="text-xs text-neutral-500 font-medium">
                {gifted
                  ? `Сейчас: ${PLANS[client.currentPlanSlug ?? ""]?.name ?? client.currentPlanSlug} до ${formatDate(client.giftedUntil!)}${client.giftNote ? ` · ${client.giftNote}` : ""}. Новый срок прибавится к текущему.`
                  : "Бесплатный доступ без карты. По окончании срока подписка завершится сама, клиент получит письмо с предложением оформить оплату."}
              </p>
            </div>

            {!licenseSigned ? (
              <p className="text-xs text-red-400 font-medium">
                Клиент ещё не подписал лицензионный договор. Подарок можно выдать после подписания.
              </p>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-5">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label htmlFor={`gift-plan-${client.id}`} className={labelClass}>Тариф</label>
                    <select
                      id={`gift-plan-${client.id}`}
                      value={planSlug}
                      onChange={(e) => setPlanSlug(e.target.value)}
                      className={cn(inputClass, "appearance-none")}
                    >
                      {Object.values(PLANS).map((p) => (
                        <option key={p.slug} value={p.slug} className="bg-neutral-900">{p.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-2">
                    <label htmlFor={`gift-months-${client.id}`} className={labelClass}>Месяцев</label>
                    <input
                      id={`gift-months-${client.id}`}
                      type="number"
                      min={1}
                      max={GIFT_MAX_MONTHS}
                      value={months}
                      onChange={(e) => setMonths(Math.max(1, Math.min(GIFT_MAX_MONTHS, parseInt(e.target.value) || 1)))}
                      required
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label htmlFor={`gift-note-${client.id}`} className={labelClass}>Повод (видно только админам)</label>
                  <input
                    id={`gift-note-${client.id}`}
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={200}
                    placeholder="Например: розыгрыш у @partner, декабрь 2026"
                    className={inputClass}
                  />
                </div>

                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    className="flex-1 h-12 rounded-xl border border-white/10 text-neutral-400 text-xs font-black uppercase tracking-widest hover:bg-white/5 transition-colors"
                  >
                    Отмена
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="flex-1 h-12 rounded-xl bg-neon text-black text-xs font-black uppercase tracking-widest hover:opacity-90 transition-opacity disabled:opacity-50"
                  >
                    {isSubmitting ? "Сохраняем…" : gifted ? "Продлить" : "Подарить"}
                  </button>
                </div>
              </form>
            )}

            {gifted && (
              <button
                type="button"
                onClick={handleRevoke}
                disabled={isSubmitting}
                className="w-full text-xs font-bold text-red-400 hover:text-red-300 transition-colors disabled:opacity-50"
              >
                Отозвать подарок сейчас
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
