/**
 * Every service email Бизмюзик sends to clients, in one place.
 * Each function returns { subject, html, text } ready for sendEmail().
 * CRM sales emails live in src/lib/email-templates.ts (same layout).
 */
import {
  BRAND_NAME,
  SUPPORT_EMAIL,
  bold,
  button,
  code,
  facts,
  link,
  muted,
  note,
  p,
  renderEmail,
  type RenderedEmail,
} from "./layout";

function appUrl(path = ""): string {
  return `${(process.env.NEXT_PUBLIC_APP_URL || "https://bizmuzik.ru").replace(/\/+$/, "")}${path}`;
}

const subject = (title: string) => `${title} — ${BRAND_NAME}`;
const NOT_REQUESTED = "Если вы не запрашивали это письмо, просто проигнорируйте его.";

// ─── Account ─────────────────────────────────────────────────────────────────

export function verifyEmailTemplate(link: string): RenderedEmail {
  return renderEmail({
    subject: subject("Подтвердите email"),
    preheader: "Остался один шаг до легальной музыки в вашем заведении.",
    heading: "Подтвердите email",
    blocks: [
      p(`Спасибо за регистрацию в ${BRAND_NAME}! Подтвердите адрес электронной почты, чтобы войти в кабинет.`),
      button(link, "Подтвердить email"),
      muted("Ссылка действует 24 часа."),
    ],
    footerNote: NOT_REQUESTED,
  });
}

export function passwordResetCodeTemplate(resetCode: string): RenderedEmail {
  return renderEmail({
    subject: `Код для сброса пароля: ${resetCode}`,
    preheader: "Введите этот код на странице сброса пароля. Он действует 15 минут.",
    heading: "Сброс пароля",
    blocks: [
      p(`Ваш код для сброса пароля в ${BRAND_NAME}:`),
      code(resetCode),
      muted("Код действует 15 минут. Никому его не сообщайте."),
    ],
    footerNote: "Если вы не запрашивали сброс пароля, проигнорируйте это письмо — пароль останется прежним.",
  });
}

export function staffInviteTemplate(link: string, locationName: string): RenderedEmail {
  return renderEmail({
    subject: `Приглашение в ${BRAND_NAME}`,
    preheader: `Вас назначили менеджером филиала «${locationName}».`,
    heading: `Вас пригласили в ${BRAND_NAME}`,
    blocks: [
      p("Вас назначили менеджером филиала ", bold(locationName), ". Задайте пароль, чтобы управлять музыкой и анонсами в филиале."),
      button(link, "Принять приглашение"),
      muted("Ссылка действует 7 дней."),
    ],
    footerNote: "Если вы не ожидали этого приглашения, просто проигнорируйте письмо.",
  });
}

// ─── Subscription and payments ───────────────────────────────────────────────

export function subscriptionActivatedTemplate(
  input:
    | { kind: "trial"; trialEndsAt: string; licenseUrl?: string | null }
    | { kind: "paid"; planName: string; amount: string; paidUntil: string; licenseUrl?: string | null },
): RenderedEmail {
  const licenseNote = input.licenseUrl
    ? [note("info", "Лицензионный пакет уже готов: ", link(input.licenseUrl, "скачать PDF"), ". Храните его на случай проверки.")]
    : [];
  const dashboard = button(appUrl("/dashboard"), "Перейти в кабинет", false);

  if (input.kind === "paid") {
    return renderEmail({
      subject: subject("Подписка оплачена"),
      preheader: `Оплачено ${input.amount}, подписка действует до ${input.paidUntil}.`,
      heading: "Подписка оплачена",
      blocks: [
        p(`Спасибо! Оплата прошла, вам доступен полный функционал ${BRAND_NAME}.`),
        facts(["Тариф", input.planName], ["Оплачено", input.amount], ["Действует до", input.paidUntil]),
        muted("Карта сохранена: подписка продлится автоматически. Отключить автопродление можно в кабинете."),
        ...licenseNote,
        dashboard,
      ],
    });
  }

  return renderEmail({
    subject: subject("Подписка активирована"),
    preheader: `Карта привязана, пробный период активен до ${input.trialEndsAt}.`,
    heading: "Подписка активирована",
    blocks: [
      p("Карта привязана. Пробный период активен до ", bold(input.trialEndsAt), "."),
      p(`Теперь вам доступен полный функционал ${BRAND_NAME} для легального музыкального оформления вашего заведения.`),
      muted("Хотите оплатить сразу, не дожидаясь конца пробного периода? Это можно сделать на странице подписки."),
      ...licenseNote,
      dashboard,
    ],
  });
}

export function subscriptionRenewedTemplate(input: { amount: string; planName: string; nextDate: string }): RenderedEmail {
  return renderEmail({
    subject: subject("Подписка продлена"),
    preheader: `Списано ${input.amount}. Следующее продление — ${input.nextDate}.`,
    heading: "Подписка продлена",
    blocks: [
      p("Мы успешно продлили вашу подписку."),
      facts(["Тариф", input.planName], ["Списано", input.amount], ["Следующее продление", input.nextDate]),
      button(appUrl("/dashboard"), "Перейти в кабинет", false),
    ],
  });
}

export function paymentFailedTemplate(): RenderedEmail {
  return renderEmail({
    subject: subject("Не удалось списать оплату"),
    preheader: "Мы повторим попытку автоматически. Проверьте карту.",
    heading: "Не удалось списать оплату",
    blocks: [
      note("warning", "При продлении подписки списание не прошло. Мы повторим попытку автоматически."),
      p("Убедитесь, что на карте достаточно средств, или обновите платёжные данные в кабинете."),
      button(appUrl("/dashboard/subscription"), "Проверить подписку", false),
    ],
  });
}

export function subscriptionSuspendedTemplate(input: { attempts: number }): RenderedEmail {
  return renderEmail({
    subject: subject("Подписка приостановлена"),
    preheader: "Обновите способ оплаты, чтобы вернуть музыку.",
    heading: "Подписка приостановлена",
    blocks: [
      note("danger", `Нам не удалось списать оплату за продление после ${input.attempts} попыток. Доступ к музыке приостановлен.`),
      p("Пожалуйста, обновите платёжные данные, чтобы восстановить доступ."),
      button(appUrl("/dashboard/subscription"), "Обновить способ оплаты", false),
    ],
  });
}

export function subscriptionEndedTemplate(): RenderedEmail {
  return renderEmail({
    subject: subject("Подписка завершена"),
    preheader: "Вы можете возобновить подписку в любой момент.",
    heading: "Подписка завершена",
    blocks: [
      p("Ваша подписка завершена, как вы и запланировали. Доступ к музыкальному каталогу приостановлен."),
      p("Если вы захотите возобновить подписку, это можно сделать в любой момент."),
      button(appUrl("/dashboard/subscription"), "Возобновить подписку", false),
    ],
  });
}

export function giftGrantedTemplate(input: { planName: string; giftedUntil: string; extended: boolean }): RenderedEmail {
  const heading = input.extended ? "Подарочный доступ продлён" : "Вам подарен доступ";
  return renderEmail({
    subject: subject(heading),
    preheader: `Тариф «${input.planName}» бесплатно до ${input.giftedUntil}.`,
    heading,
    blocks: [
      p("Вам открыт тариф ", bold(input.planName), ` в ${BRAND_NAME}. Оплата не нужна.`),
      facts(["Тариф", input.planName], ["Действует до", input.giftedUntil]),
      muted("Карта не привязана, по окончании ничего не спишется. Чтобы продолжить после подарочного периода, оплатите подписку в кабинете: оплаченный период начнётся после подарочного."),
      button(appUrl("/dashboard"), "Перейти в кабинет", false),
    ],
  });
}

export function giftEndedTemplate(): RenderedEmail {
  return renderEmail({
    subject: subject("Подарочный доступ завершён"),
    preheader: "Оформите подписку, чтобы музыка продолжала играть.",
    heading: "Подарочный доступ завершён",
    blocks: [
      p("Срок подарочного доступа истёк, музыкальный каталог приостановлен. Ваши плейлисты, локации и лицензионные документы сохранены."),
      p("Оформите подписку, чтобы продолжить с того же места."),
      button(appUrl("/dashboard/subscription"), "Оформить подписку", false),
    ],
  });
}

export function autoRenewOffTemplate(input: { accessUntil: string }): RenderedEmail {
  return renderEmail({
    subject: subject("Автопродление отключено"),
    preheader: `Доступ сохранится до ${input.accessUntil}.`,
    heading: "Автопродление отключено",
    blocks: [
      p("Вы отключили автопродление подписки. Доступ сохранится до ", bold(input.accessUntil), "."),
      p("Если передумаете, включите автопродление в кабинете в любой момент."),
      button(appUrl("/dashboard/subscription"), "Управление подпиской", false),
    ],
  });
}

export function autoRenewOnTemplate(): RenderedEmail {
  return renderEmail({
    subject: subject("Автопродление включено"),
    preheader: "Подписка продлится автоматически в конце периода.",
    heading: "Автопродление включено",
    blocks: [
      p("Вы снова включили автопродление. Подписка продлится автоматически в конце текущего периода."),
      button(appUrl("/dashboard/subscription"), "Перейти в кабинет", false),
    ],
  });
}

// ─── Brand Voice ─────────────────────────────────────────────────────────────

export function voiceConsentRequestTemplate(input: {
  actorName: string;
  companyName: string;
  consentUrl: string;
  expiresAt: string;
}): RenderedEmail {
  return renderEmail({
    subject: `Согласие на создание голосовой модели — ${input.companyName}`,
    preheader: `${input.companyName} просит ваше согласие на голосовую модель.`,
    heading: "Запрос на согласие",
    blocks: [
      p("Здравствуйте, ", bold(input.actorName), "!"),
      p(
        "Компания ",
        bold(input.companyName),
        ` запрашивает ваше согласие на создание персональной голосовой модели на основе ваших аудиозаписей в ${BRAND_NAME}.`,
      ),
      p("Модель будет использоваться только для голосовых объявлений в точках продаж компании."),
      facts(["Компания", input.companyName], ["Диктор", input.actorName], ["Ссылка действует до", input.expiresAt]),
      button(input.consentUrl, "Ознакомиться и подписать"),
    ],
    footerNote: `Вы получили это письмо, потому что вас указали как диктора в ${BRAND_NAME}. Если вы не ожидали его, просто проигнорируйте.`,
  });
}

export function voiceModelReadyTemplate(input: { companyName: string; actorName: string }): RenderedEmail {
  return renderEmail({
    subject: subject("Голосовая модель готова"),
    preheader: "Теперь можно создавать анонсы своим фирменным голосом.",
    heading: "Голосовая модель готова",
    blocks: [
      p("Здравствуйте, ", bold(input.companyName), "!"),
      p("Обучение голосовой модели на записях диктора ", bold(input.actorName), " завершено."),
      p("Создавайте голосовые анонсы фирменным голосом в разделе ", bold("Анонсы → Brand Voice"), "."),
      button(appUrl("/dashboard/announcements"), "Создать анонс", false),
      muted("Остались вопросы? Напишите нам на ", link(`mailto:${SUPPORT_EMAIL}`, SUPPORT_EMAIL), "."),
    ],
  });
}
