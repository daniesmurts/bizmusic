"use client";

import { Button } from "@/components/ui/button";
import { 
  CreditCard, 
  ShieldCheck, 
  Receipt,
  RotateCcw,
  Sparkles,
  Music,
  TrendingUp,
  Crown,
  Star,
  Trash2,
  Lock,
  Loader2,
  Zap,
} from "lucide-react";
import { startFreeTrial, payNowAction, cancelSubscription, reactivateSubscription, removePaymentMethod, type CheckoutResult } from "@/lib/actions/payments";
import { CheckoutSteps, useCheckoutIntent } from "@/components/dashboard/CheckoutSteps";
import { canPayNow, checkoutHref, isGifted, type BillingInterval } from "@/lib/payments/checkout";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { useState, useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/AuthProvider";
import { isBusinessProfileComplete } from "@/lib/validation/business";

interface LicenseData {
  id: string;
  documentStatus: string;
  pdfUrl: string | null;
}

interface BusinessData {
  id: string;
  inn: string | null;
  legalName: string | null;
  address: string | null;
  subscriptionStatus: string;
  currentPlanSlug: string | null;
  billingInterval: BillingInterval | null;
  trialEndsAt: string | null;
  subscriptionExpiresAt: string | null;
  cancelAtPeriodEnd: boolean;
  giftedUntil: string | null;
  cardMask: string | null;
  cardExpiry: string | null;
  ttsMonthlyUsed: number;
  ttsMonthlyPeriodStart: string | null;
  ttsMonthlyPeriodEnd: string | null;
  aiMonthlyUsed: number;
  aiMonthlyPeriodStart: string | null;
  aiMonthlyPeriodEnd: string | null;
  licenses?: LicenseData[];
}

interface SubscriptionPrices {
  businessMonthly: number;
  contentMonthly: number;
  businessProMonthly: number;
  businessPlusMonthly: number;
}

export default function SubscriptionClient({ prices }: { prices: SubscriptionPrices }) {
  const { user, role } = useAuth();
  const router = useRouter();
  const [loading, setLoading] = useState<string | null>(null);
  const [businessData, setBusinessData] = useState<BusinessData | null>(null);
  const [initialFetchDone, setInitialFetchDone] = useState(false);
  const [isYearly, setIsYearly] = useState(false);
  const intent = useCheckoutIntent();
  const chosenPlanRef = useRef<HTMLDivElement | null>(null);

  // Arriving with a chosen plan (from the agreement step): show that plan's period and scroll to it.
  useEffect(() => {
    if (!intent) return;
    setIsYearly(intent.interval === "yearly");
    chosenPlanRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [intent, initialFetchDone]);

  useEffect(() => {
    if (role === null) {
      return;
    }

    if (role === "STAFF") {
      router.push('/dashboard/player');
      return;
    }

    async function fetchBusiness() {
      try {
        const response = await fetch('/api/user/business');
        if (response.ok) {
          const data = await response.json();
          setBusinessData(data);
        }
      } catch (error) {
        console.error("Failed to fetch business:", error);
      } finally {
        setInitialFetchDone(true);
      }
    }

    if (user) {
      fetchBusiness();
    }
  }, [user, role, router]);

  if (role === null || role === "STAFF") {
    return null;
  }

  const profileComplete = !!businessData && isBusinessProfileComplete({
    inn: businessData.inn,
    legalName: businessData.legalName,
    address: businessData.address,
  });
  const latestLicense = businessData?.licenses?.[0];
  const agreementSigned = latestLicense?.documentStatus === "READY" || !!latestLicense?.pdfUrl;

  if (!initialFetchDone) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4">
        <Loader2 className="w-10 h-10 text-neon animate-spin" />
        <p className="text-[10px] font-black uppercase tracking-[0.3em] text-neutral-500 animate-pulse">Загрузка данных...</p>
      </div>
    );
  }

  const followCheckoutResult = (result: CheckoutResult) => {
    if (!result.success) {
      toast.error(result.error);
      return;
    }
    if (result.paymentUrl) {
      window.location.href = result.paymentUrl;
      return;
    }
    if (result.paidUntil) {
      toast.success(`Оплата прошла. Подписка действует до ${new Date(result.paidUntil).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" })}.`);
    } else {
      toast.success(result.message || "Тариф успешно обновлен");
    }
    setTimeout(() => window.location.reload(), 1500);
  };

  /** Plan button: walks the client through the missing steps, keeping the chosen plan. */
  const handleCheckout = async (planSlug: string, mode: "trial" | "pay_now") => {
    if (!user?.id || !businessData?.id) {
      toast.error("Сначала завершите регистрацию бизнеса");
      return;
    }
    const chosen = { plan: planSlug, interval: (isYearly ? "yearly" : "monthly") as BillingInterval };

    if (!profileComplete) {
      toast("Шаг 1 из 3: реквизиты компании");
      router.push(checkoutHref("/dashboard/setup", chosen));
      return;
    }
    if (!agreementSigned) {
      toast("Шаг 2 из 3: подпишите лицензионный договор — потом вернём вас к оплате");
      router.push(checkoutHref("/dashboard/contract", chosen));
      return;
    }

    setLoading(`${planSlug}:${mode}`);
    try {
      followCheckoutResult(await startFreeTrial(businessData.id, planSlug, chosen.interval, mode));
    } catch {
      toast.error("Не удалось создать платеж");
    } finally {
      setLoading(null);
    }
  };

  const handlePayNow = async () => {
    if (!businessData?.id) return;
    if (businessData.cardMask && !confirm(`Списать ${currentPlanPrice} с карты •••• ${businessData.cardMask.slice(-4)} сейчас?`)) {
      return;
    }
    setLoading("pay_now");
    try {
      followCheckoutResult(await payNowAction(businessData.id));
    } catch {
      toast.error("Не удалось провести оплату");
    } finally {
      setLoading(null);
    }
  };

  const handleCancelSubscription = async () => {
    if (!businessData?.id) return;
    
    if (!confirm("Вы уверены, что хотите отменить подписку? Она останется активной до конца оплаченного периода, но не будет продлена автоматически.")) {
      return;
    }

    setLoading("cancelling");
    try {
      const result = await cancelSubscription(businessData.id);
      if (result.success) {
        toast.success("Автопродление отключено");
        setBusinessData(prev => prev ? { ...prev, cancelAtPeriodEnd: true } : null);
      } else {
        toast.error(result.error || "Не удалось отменить подписку");
      }
    } catch {
      toast.error("Произошла ошибка при отмене");
    } finally {
      setLoading(null);
    }
  };

  const handleReactivateSubscription = async () => {
    if (!businessData?.id) return;

    setLoading("reactivating");
    try {
      const result = await reactivateSubscription(businessData.id);
      if (result.success) {
        toast.success("Автопродление возобновлено");
        setBusinessData(prev => prev ? { ...prev, cancelAtPeriodEnd: false } : null);
      } else {
        toast.error(result.error || "Не удалось возобновить подписку");
      }
    } catch {
      toast.error("Произошла ошибка при возобновлении");
    } finally {
      setLoading(null);
    }
  };

  const handleRemovePaymentMethod = async () => {
    if (!businessData?.id) return;

    if (!confirm("Вы уверены, что хотите удалить сохраненную карту? Это не отменит подписку, но следующее автоматическое продление не сможет быть выполнено.")) {
      return;
    }

    setLoading("removing_card");
    try {
      const result = await removePaymentMethod(businessData.id);
      if (result.success) {
        toast.success("Способ оплаты удален");
        setBusinessData(prev => prev ? { ...prev, cardMask: null, cardExpiry: null } : null);
      } else {
        toast.error(result.error || "Не удалось удалить способ оплаты");
      }
    } catch {
      toast.error("Произошла ошибка при удалении");
    } finally {
      setLoading(null);
    }
  };

  const formatRub = (v: number) =>
    new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(v) + " ₽";

  const isActive = businessData?.subscriptionStatus === "ACTIVE";
  const inTrial = !!businessData?.trialEndsAt && new Date(businessData.trialEndsAt) > new Date();
  // Without a card nothing renews, so "pay now" stays offered even after a cancellation.
  const showPayNow = !!businessData && canPayNow(businessData) && (!businessData.cancelAtPeriodEnd || !businessData.cardMask);
  const gifted = !!businessData && isGifted({ ...businessData, rebillId: businessData.cardMask });
  const giftEndLabel = businessData?.giftedUntil
    ? new Date(businessData.giftedUntil).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" })
    : "";
  const monthlyBySlug: Record<string, number> = {
    business: prices.businessMonthly,
    content: prices.contentMonthly,
    "business-pro": prices.businessProMonthly,
    "business-plus": prices.businessPlusMonthly,
  };
  const currentMonthly = monthlyBySlug[businessData?.currentPlanSlug ?? ""] ?? 0;
  const currentPlanPrice = formatRub(
    businessData?.billingInterval === "yearly" ? Math.round(currentMonthly * 12 * 0.8) : currentMonthly,
  );

  const PLANS_UI = [
    {
      name: "Бизнес",
      slug: "business",
      price: formatRub(isYearly ? Math.round(prices.businessMonthly * 12 * 0.8) : prices.businessMonthly),
      priceValue: isYearly ? Math.round(prices.businessMonthly * 12 * 0.8) : prices.businessMonthly,
      description: "Все для вашего пространства",
      ttsMonthlyLimit: 30,
      icon: Music,
      color: "neon"
    },
    {
      name: "Контент",
      slug: "content",
      price: formatRub(isYearly ? Math.round(prices.contentMonthly * 12 * 0.8) : prices.contentMonthly),
      priceValue: isYearly ? Math.round(prices.contentMonthly * 12 * 0.8) : prices.contentMonthly,
      description: "Для видео и соцсетей",
      ttsMonthlyLimit: 10,
      icon: TrendingUp,
      color: "neon",
      popular: true
    },
    {
      name: "Бизнес Про",
      slug: "business-pro",
      price: formatRub(isYearly ? Math.round(prices.businessProMonthly * 12 * 0.8) : prices.businessProMonthly),
      priceValue: isYearly ? Math.round(prices.businessProMonthly * 12 * 0.8) : prices.businessProMonthly,
      description: "Для растущего бизнеса",
      ttsMonthlyLimit: 60,
      icon: Star,
      color: "neon",
      highlight: true
    },
    {
      name: "Бизнес +",
      slug: "business-plus",
      price: formatRub(isYearly ? Math.round(prices.businessPlusMonthly * 12 * 0.8) : prices.businessPlusMonthly),
      priceValue: isYearly ? Math.round(prices.businessPlusMonthly * 12 * 0.8) : prices.businessPlusMonthly,
      description: "Сети и агентства",
      ttsMonthlyLimit: 100,
      icon: Crown,
      color: "neon"
    }
  ];

  return (
    <div className="space-y-8 lg:space-y-12 pb-20 relative z-0 min-h-screen">
      {/* Background gradients for depth */}
      <div className="fixed top-[-10%] left-[-10%] w-[800px] h-[800px] bg-neon/15 rounded-full blur-[150px] pointer-events-none -z-10" />
      <div className="fixed top-[20%] right-[-5%] w-[600px] h-[600px] bg-purple-500/15 rounded-full blur-[150px] pointer-events-none -z-10" />
      <div className="fixed bottom-[-10%] left-[10%] w-[800px] h-[800px] bg-blue-500/15 rounded-full blur-[150px] pointer-events-none -z-10" />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 px-2">
        <div className="space-y-1">
          <h2 className="text-2xl sm:text-4xl font-black uppercase tracking-tighter">Ваша <span className="text-neon">Подписка</span></h2>
          <p className="text-neutral-500 font-bold uppercase tracking-widest text-[10px]">Управление тарифами и пробный период</p>
        </div>
        <Button 
          variant="ghost" 
          onClick={() => router.push('/dashboard/subscription/history')}
          className="text-neutral-400 hover:text-white font-black uppercase text-[10px] sm:text-xs tracking-widest gap-2 self-start sm:self-auto shrink-0"
        >
          <Receipt className="w-4 h-4" /> История платежей
        </Button>
      </div>

      {!isActive && businessData && (
        <CheckoutSteps
          current={!profileComplete ? "details" : !agreementSigned ? "contract" : "payment"}
          done={{ details: profileComplete, contract: agreementSigned }}
          intent={intent}
        />
      )}

      {/* Trial Banner / Current Status */}
      <div className="glass-dark border border-white/10 rounded-[2rem] lg:rounded-[3.5rem] p-5 sm:p-8 md:p-10 lg:p-12 relative overflow-hidden backdrop-blur-2xl">
        <div className="absolute -top-24 -right-24 w-64 h-64 bg-neon/10 blur-[100px] rounded-full" />
        
        <div className="relative z-10 space-y-6">
          {/* Status Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-2">
              <span className="text-[10px] sm:text-xs font-black uppercase tracking-[0.2em] text-neon">Статус аккаунта</span>
              <h3 className={cn(
                "text-2xl sm:text-4xl md:text-5xl font-black uppercase tracking-tighter",
                businessData?.subscriptionStatus === 'ACTIVE' ? 'text-neon' : 'text-white'
              )}>
                {businessData?.subscriptionStatus === 'ACTIVE' ? (gifted ? 'Подарочный доступ' : inTrial ? 'Пробный период' : 'Активирован') : 'Не подключена'}
              </h3>
            </div>
            {businessData?.subscriptionStatus === 'ACTIVE' && (
              <div className={cn(
                "flex items-center gap-2 px-3 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest w-fit",
                businessData.cancelAtPeriodEnd
                  ? "bg-red-500/10 border border-red-500/20 text-red-400"
                  : "bg-neon/10 border border-neon/20 text-neon"
              )}>
                <ShieldCheck className="w-4 h-4" />
                {gifted ? "Подарок" : businessData.cancelAtPeriodEnd ? "Отмена запланирована" : "Подписка активна"}
              </div>
            )}
          </div>

          {/* Description */}
          <p className="text-neutral-400 font-medium text-xs sm:text-sm leading-relaxed max-w-lg">
            {businessData?.subscriptionStatus === 'ACTIVE'
              ? gifted
                ? `Вам подарен тариф до ${giftEndLabel}. Карта не привязана, ничего не спишется. После этой даты доступ к музыке приостановится.`
                : (businessData.cancelAtPeriodEnd
                  ? `Ваша подписка активна до ${new Date(businessData.subscriptionExpiresAt!).toLocaleDateString('ru-RU')}. После этого она не будет продлена.`
                  : businessData.trialEndsAt && new Date(businessData.trialEndsAt) > new Date()
                    ? `Пробный период активен. Первое списание — ${new Date(businessData.trialEndsAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}.`
                    : 'Полный доступ к музыкальным каталогам и юридической гарантии.')
              : 'Выберите тариф: 7 дней бесплатно или оплата сразу.'}
          </p>

          {showPayNow && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-neon/20 bg-neon/5 p-4 sm:p-5">
              <p className="text-sm text-neutral-300 leading-relaxed max-w-lg">
                {gifted
                  ? `Хотите, чтобы музыка играла и после ${giftEndLabel}? Оплатите подписку заранее: оплаченный период начнётся после подарочного.`
                  : inTrial
                  ? `Не хотите ждать конца пробного периода? Оплатите сейчас — подписка будет действовать ${businessData?.billingInterval === "yearly" ? "год" : "месяц"} с сегодняшнего дня.`
                  : "Карта не привязана, поэтому подписка не продлится сама. Оплатите сейчас, чтобы доступ не прервался."}
              </p>
              <Button
                onClick={handlePayNow}
                disabled={loading !== null}
                className="shrink-0 bg-neon text-black font-black uppercase text-[10px] tracking-widest h-11 px-5 rounded-xl gap-2 hover:scale-[1.02] transition-transform"
              >
                {loading === "pay_now" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
                Оплатить сейчас · {currentPlanPrice}
              </Button>
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-3">
            {businessData?.subscriptionStatus === 'ACTIVE' && !businessData.cancelAtPeriodEnd && !gifted && (
              <Button 
                variant="ghost" 
                onClick={handleCancelSubscription}
                disabled={loading === "cancelling"}
                className="text-neutral-500 hover:text-red-400 hover:bg-red-500/10 font-black uppercase text-[10px] tracking-widest h-10 px-4 rounded-xl"
              >
                {loading === "cancelling" ? "Отмена..." : "Отменить подписку"}
              </Button>
            )}
            {businessData?.subscriptionStatus === 'ACTIVE' && businessData?.cancelAtPeriodEnd && !!businessData.cardMask && (
              <Button
                onClick={handleReactivateSubscription}
                disabled={loading === "reactivating"}
                className="bg-neon text-black font-black uppercase text-[10px] tracking-widest h-10 px-6 rounded-xl hover:scale-[1.02] transition-transform"
              >
                <RotateCcw className="w-3.5 h-3.5 mr-2" />
                {loading === "reactivating" ? "Восстановление..." : "Возобновить подписку"}
              </Button>
            )}
            {businessData?.subscriptionStatus !== 'ACTIVE' && (
              <div className="flex items-center gap-2 px-4 py-2.5 bg-white/5 border border-white/10 rounded-xl text-[10px] font-black uppercase tracking-widest text-neutral-300">
                <Sparkles className="w-3.5 h-3.5 text-neon" />
                7 дней бесплатно
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Usage Counters */}
      {businessData?.subscriptionStatus === 'ACTIVE' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="glass-dark border border-white/5 rounded-2xl p-6 relative overflow-hidden">
             <div className="absolute top-0 right-0 p-12 bg-neon/5 blur-[50px] rounded-full -mr-8 -mt-8 pointer-events-none" />
             <div className="flex items-center justify-between mb-4 relative z-10">
               <div className="space-y-1">
                 <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">Генерации объявлений (TTS)</p>
                 <h4 className="text-xl font-black uppercase">Использовано: {businessData.ttsMonthlyUsed}</h4>
               </div>
               <Music className="w-5 h-5 text-neon" />
             </div>
             <div className="w-full bg-white/5 h-1.5 rounded-full overflow-hidden mb-2">
                <div 
                  className="bg-neon h-full transition-all duration-1000" 
                  style={{ width: `${Math.min(100, (businessData.ttsMonthlyUsed / (PLANS_UI.find(p => p.slug === businessData.currentPlanSlug)?.ttsMonthlyLimit || 1)) * 100)}%` }} 
                />
             </div>
             <div className="flex justify-between text-[8px] font-bold uppercase tracking-widest text-neutral-500">
                <span>Лимит: {PLANS_UI.find(p => p.slug === businessData.currentPlanSlug)?.ttsMonthlyLimit || 0}</span>
                {businessData.ttsMonthlyPeriodEnd && (
                  <span>Обновление: {new Date(businessData.ttsMonthlyPeriodEnd).toLocaleDateString('ru-RU')}</span>
                )}
             </div>
          </div>

          <div className="glass-dark border border-white/5 rounded-2xl p-6 relative overflow-hidden">
             <div className="absolute top-0 right-0 p-12 bg-purple-500/5 blur-[50px] rounded-full -mr-8 -mt-8 pointer-events-none" />
             <div className="flex items-center justify-between mb-4 relative z-10">
               <div className="space-y-1">
                 <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">AI Помощник</p>
                 <h4 className="text-xl font-black uppercase">Использовано: {businessData.aiMonthlyUsed}</h4>
               </div>
               <Sparkles className="w-5 h-5 text-purple-400" />
             </div>
             <div className="w-full bg-white/5 h-1.5 rounded-full overflow-hidden mb-2">
                <div 
                  className="bg-purple-500 h-full transition-all duration-1000" 
                  style={{ width: `${Math.min(100, (businessData.aiMonthlyUsed / (businessData.currentPlanSlug === 'business-plus' ? 10 : 5)) * 100)}%` }} 
                />
             </div>
             <div className="flex justify-between text-[8px] font-bold uppercase tracking-widest text-neutral-500">
                <span>Лимит: {businessData.currentPlanSlug === 'business-plus' ? 10 : 5}</span>
                {businessData.aiMonthlyPeriodEnd && (
                  <span>Обновление: {new Date(businessData.aiMonthlyPeriodEnd).toLocaleDateString('ru-RU')}</span>
                )}
             </div>
          </div>
        </div>
      )}

      {/* Toggle */}
      <div className="flex justify-center items-center gap-4 py-4 z-20 relative">
        <span className={cn("text-xs font-black uppercase tracking-widest transition-colors", !isYearly ? "text-white" : "text-neutral-500")}>Месяц</span>
        
        <button 
          onClick={() => setIsYearly(!isYearly)}
          className="relative inline-flex h-8 w-16 items-center rounded-full bg-white/10 transition-colors focus:outline-none hover:bg-white/20"
        >
          <span 
            className={cn(
              "inline-block h-6 w-6 transform rounded-full bg-neon transition-transform duration-300 ease-in-out shadow-[0_0_10px_rgba(92,243,135,0.5)]",
              isYearly ? "translate-x-9" : "translate-x-1"
            )}
          />
        </button>
        
        <span className={cn("text-xs font-black uppercase tracking-widest transition-colors flex items-center gap-2", isYearly ? "text-white" : "text-neutral-500")}>
          Год <span className="text-[9px] bg-neon/20 text-neon px-2 py-1 rounded-full">-20% скидка</span>
        </span>
      </div>

      {/* Plans Section */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-6 max-w-7xl mx-auto w-full">
        {PLANS_UI.map((tier) => {
          const isCurrent = businessData?.subscriptionStatus === 'ACTIVE' && businessData?.currentPlanSlug === tier.slug;
          const isChosen = !isActive && intent?.plan === tier.slug;
          return (
            <div key={tier.slug} ref={isChosen ? chosenPlanRef : undefined} className={cn(
              "glass-dark border rounded-2xl sm:rounded-[2.5rem] flex transition-all duration-500",
              // Mobile: horizontal compact row. Desktop: vertical card
              "flex-row items-center gap-4 p-4 sm:flex-col sm:items-stretch sm:p-6 sm:h-full",
              tier.highlight ? "border-neon/30 bg-neon/5 shadow-[0_0_40px_rgba(92,243,135,0.1)]" : tier.popular ? "border-neon/20" : "border-white/5 hover:border-white/10",
              isCurrent && "ring-2 ring-neon/20",
              isChosen && "ring-2 ring-neon border-neon/50"
            )}>
              {/* Icon - mobile: small, desktop: centered */}
              <div className={cn(
                "shrink-0 rounded-xl flex items-center justify-center border",
                "w-12 h-12 sm:w-12 sm:h-12 sm:mx-auto sm:mb-4",
                "bg-neon/20 border-neon/30"
              )}>
                <tier.icon className={cn("w-6 h-6 text-neon")} />
              </div>

              {/* Info */}
              <div className="flex-1 min-w-0 sm:text-center sm:mb-6 sm:space-y-3">
                <div className="flex items-center gap-2 sm:flex-col sm:gap-0">
                  <h4 className="text-lg sm:text-2xl font-black uppercase tracking-tight truncate">{tier.name}</h4>
                  {isChosen && <span className="text-[8px] font-black uppercase tracking-widest bg-neon text-black px-2 py-0.5 rounded-full sm:mt-1">Ваш выбор</span>}
                  {!isChosen && (tier.popular || tier.highlight) && <span className="text-[8px] font-black uppercase tracking-widest bg-neon/20 text-neon px-2 py-0.5 rounded-full border border-neon/30 sm:mt-1">{tier.highlight ? "Рекомендуем" : "Популярный"}</span>}
                </div>
                <p className="text-neutral-500 text-[10px] font-bold uppercase tracking-widest hidden sm:block">{tier.description}</p>
                <div className="flex items-baseline gap-1 sm:justify-center sm:pt-2">
                  <span className="text-xl sm:text-3xl md:text-4xl font-black">{tier.price}</span>
                  <span className="text-[10px] text-neutral-500 font-bold">/ {isYearly ? "год" : "мес"}</span>
                </div>
                <p className="text-neon text-[9px] sm:text-[10px] font-black uppercase tracking-widest">7 дней бесплатно</p>
                <p className="text-neutral-400 text-[9px] sm:text-[10px] font-bold uppercase tracking-widest hidden sm:block">TTS: {tier.ttsMonthlyLimit} генераций / мес</p>
              </div>

              {/* Buttons */}
              {isActive ? (
              <Button 
                onClick={() => handleCheckout(tier.slug, "trial")}
                disabled={loading !== null || isCurrent}
                className={cn(
                  "shrink-0 font-black uppercase tracking-widest text-[10px] transition-all duration-300",
                  "h-10 px-4 rounded-xl sm:h-14 sm:rounded-2xl sm:w-full sm:mt-auto",
                  isCurrent 
                    ? "bg-white/5 text-neutral-500 cursor-default" 
                    : "bg-neon text-black shadow-[0_0_20px_rgba(92,243,135,0.2)] hover:shadow-[0_0_30px_rgba(92,243,135,0.4)] hover:scale-[1.02]"
                )}
              >
                {isCurrent 
                  ? "Текущий" 
                  : businessData?.subscriptionStatus === 'ACTIVE' && !businessData.cardMask
                  ? "Оплатить"
                  : businessData?.subscriptionStatus === 'ACTIVE'
                  ? (tier.priceValue > (PLANS_UI.find(p => p.slug === businessData?.currentPlanSlug)?.priceValue || 0) ? "Улучшить" : "Понизить")
                  : loading === `${tier.slug}:trial` ? "..." : "Активировать"}
              </Button>
              ) : (
                <div className="shrink-0 flex flex-col gap-2 sm:w-full sm:mt-auto">
                  <Button
                    onClick={() => handleCheckout(tier.slug, "trial")}
                    disabled={loading !== null}
                    className="font-black uppercase tracking-widest text-[10px] h-10 px-4 rounded-xl sm:h-12 sm:rounded-2xl sm:w-full bg-neon text-black shadow-[0_0_20px_rgba(92,243,135,0.2)] hover:shadow-[0_0_30px_rgba(92,243,135,0.4)] hover:scale-[1.02] transition-all duration-300"
                  >
                    {loading === `${tier.slug}:trial` ? <Loader2 className="w-4 h-4 animate-spin" /> : "7 дней бесплатно"}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => handleCheckout(tier.slug, "pay_now")}
                    disabled={loading !== null}
                    className="font-black uppercase tracking-widest text-[10px] h-9 px-4 rounded-xl sm:h-11 sm:rounded-2xl sm:w-full border border-white/15 text-neutral-200 hover:bg-white/5 hover:text-white"
                  >
                    {loading === `${tier.slug}:pay_now` ? <Loader2 className="w-4 h-4 animate-spin" /> : "Оплатить сразу"}
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Grid Features */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-8">
        <div className="glass-dark border border-white/10 p-6 sm:p-10 rounded-2xl sm:rounded-[2.5rem] flex items-start gap-4 sm:flex-col sm:gap-0 sm:space-y-6">
           <div className="w-12 h-12 sm:w-14 sm:h-14 bg-neon/10 rounded-xl sm:rounded-2xl flex items-center justify-center border border-neon/20 shrink-0">
              <CreditCard className="text-neon w-6 h-6 sm:w-7 sm:h-7" />
           </div>
           <div className="space-y-2 sm:space-y-4">
              <h4 className="text-lg sm:text-3xl font-black uppercase tracking-tight leading-tight">Два способа начать</h4>
              <p className="text-neutral-400 font-medium text-xs sm:text-base leading-relaxed">7 дней бесплатно: спишем и вернём 1 ₽ для проверки карты, оплата — через 7 дней. Или оплатите сразу и пропустите пробный период — оплатить можно и в любой момент пробного периода.</p>
           </div>
        </div>
        <div className="glass-dark border border-white/10 p-6 sm:p-10 rounded-2xl sm:rounded-[2.5rem] flex items-start gap-4 sm:flex-col sm:gap-0 sm:space-y-6">
           <div className="w-12 h-12 sm:w-14 sm:h-14 bg-blue-500/10 rounded-xl sm:rounded-2xl flex items-center justify-center border border-blue-500/20 shrink-0">
              <RotateCcw className="text-blue-500 w-6 h-6 sm:w-7 sm:h-7" />
           </div>
           <div className="space-y-2 sm:space-y-4">
              <h4 className="text-lg sm:text-3xl font-black uppercase tracking-tight leading-tight">Гибкая отмена</h4>
              <p className="text-neutral-400 font-medium text-xs sm:text-base leading-relaxed">Отмените подписку в любой момент пробного периода без списаний.</p>
           </div>
        </div>
      </div>

      {/* Payment Methods Section */}
      <div className="space-y-4 sm:space-y-6">
        <div className="flex items-center gap-2 px-2">
          <ShieldCheck className="w-5 h-5 text-neon" />
          <h3 className="text-base sm:text-xl font-black uppercase tracking-tight">Способы оплаты</h3>
        </div>

        <div className="glass-dark border border-white/5 rounded-2xl sm:rounded-[2.5rem] p-5 sm:p-8 overflow-hidden relative">
          <div className="absolute top-0 right-0 p-24 bg-blue-500/5 blur-[80px] rounded-full -mr-16 -mt-16 pointer-events-none" />
          
          {businessData?.cardMask ? (
            <div className="flex flex-col gap-4 relative z-10">
              <div className="flex items-center gap-4">
                <div className="w-12 h-8 sm:w-16 sm:h-10 bg-gradient-to-br from-white/10 to-white/5 border border-white/10 rounded-lg flex items-center justify-center shrink-0">
                  <CreditCard className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm sm:text-lg font-black tracking-widest text-white">•••• {businessData.cardMask.slice(-4)}</p>
                    <span className="px-2 py-0.5 bg-neon/10 border border-neon/20 rounded-md text-[8px] font-black uppercase tracking-widest text-neon">Основная</span>
                  </div>
                  <p className="text-neutral-500 text-[10px] font-bold uppercase tracking-widest">Истекает: {businessData.cardExpiry?.slice(0, 2)} / {businessData.cardExpiry?.slice(2)}</p>
                </div>
                <Button 
                  variant="ghost" 
                  size="icon"
                  onClick={handleRemovePaymentMethod}
                  disabled={loading === "removing_card"}
                  className="text-neutral-500 hover:text-red-500 hover:bg-red-500/10 rounded-xl w-9 h-9 shrink-0"
                  title="Удалить карту"
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
              <div className="flex items-center gap-2 px-3 py-2 bg-white/5 border border-white/10 rounded-xl text-[9px] font-black uppercase tracking-widest text-neutral-400 w-fit">
                <Lock className="w-3 h-3 text-neon" />
                3D-Secure защита
              </div>
            </div>
          ) : (
            <div className="text-center py-6 space-y-4">
              <div className="w-12 h-12 bg-white/5 border border-white/10 rounded-full flex items-center justify-center mx-auto mb-2">
                <CreditCard className="w-6 h-6 text-neutral-600" />
              </div>
              <p className="text-neutral-500 font-bold uppercase tracking-widest text-[10px]">Нет привязанных способов оплаты</p>
              <p className="text-neutral-600 text-xs max-w-sm mx-auto italic">Карта будет автоматически привязана при активации пробного периода или оплате тарифа.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
