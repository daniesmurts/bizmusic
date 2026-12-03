/**
 * CRM sales emails an agent sends to a lead from the lead card.
 * Same layout as service emails (src/lib/emails/layout.ts), but personal:
 * no big heading, signed by the agent. Used on the server to send and in the
 * browser to preview (LeadDetailSheet shows the plain-text version).
 */
import { BRAND_NAME, button, italic, list, muted, p, renderEmail, signature, type Block } from "@/lib/emails/layout";

export interface TemplateParams {
  clientName: string; // contact name or 'Добрый день' fallback
  businessName: string;
  agentFirstName: string;
  agentPhone?: string;
  referralCode: string;
  niche: 'salon' | 'retail' | 'auto' | 'cafe' | 'default';
  customNote?: string; // optional line agent adds before signature
  startingPrice: string; // formatted price string, e.g. "1 490 ₽"
}

export interface EmailTemplate {
  subject: string;
  html: string;
  text: string;
}

type Niche = TemplateParams["niche"];

function sales(params: TemplateParams, subject: string, preheader: string, body: Block[]): EmailTemplate {
  const note = params.customNote?.trim();
  return renderEmail({
    subject,
    preheader,
    blocks: [
      p(`Здравствуйте, ${params.clientName}!`),
      ...body,
      ...(note ? [italic(note)] : []),
      signature("С уважением,", params.agentFirstName, BRAND_NAME, params.agentPhone),
    ],
  });
}

export function getEmailTemplate(templateId: string, params: TemplateParams): EmailTemplate {
  const referralUrl = `https://bizmuzik.ru/r/${encodeURIComponent(params.referralCode)}`;
  const price = params.startingPrice;

  if (templateId === 'email_1') {
    const subjects: Record<Niche, string> = {
      salon: "Проверка РАО — вы готовы? ⚠️",
      retail: "Ваш магазин и штрафы РАО: важная информация ⚠️",
      auto: "РАО и музыка в автосалоне: вы под защитой? ⚠️",
      cafe: "Проверка РАО в кафе — вы защищены? ⚠️",
      default: "Проверка РАО — вы готовы? ⚠️",
    };

    const general: Block[] = [
      p("С начала 2024 года РАО активно проверяет заведения и штрафует за музыку без лицензии — до 25 000 ₽ за каждый трек. Яндекс.Музыка, Spotify, радио — не защищают юридически."),
      p(`${BRAND_NAME} решает это за ${price}/мес:`),
      list(
        "Официальная лицензия, никаких РАО",
        "Сертификат с вашим ИНН — закрывает любую проверку",
        "7 дней бесплатно, карта не нужна",
      ),
    ];

    const bodies: Record<Niche, Block[]> = {
      salon: [
        p("С начала 2024 года РАО резко усилило проверки в салонах красоты. Штраф — до 25 000 ₽ за каждую песню. Яндекс.Музыка, Spotify, YouTube — не защищают. Даже тихая фоновая музыка считается публичным исполнением по ст. 1243 ГК РФ."),
        p("Один рейд может обойтись в сотни тысяч рублей."),
        p(`Мы в ${BRAND_NAME} решаем это раз и навсегда.`),
        p(`За ${price} в месяц вы получаете:`),
        list(
          "Легальную музыку с прямой лицензией (без РАО и ВОИС)",
          "Официальный сертификат с вашим ИНН — закрывает любую проверку",
          "Плейлисты для beauty-сферы: джаз, lounge, фоновый поп",
          "Голосовые объявления об акциях профессиональным голосом",
        ),
        button(referralUrl, "7 дней бесплатно", false),
      ],
      retail: [
        p("Пишу по конкретному юридическому вопросу, который касается большинства магазинов."),
        p("Если у вас в торговом зале играет музыка — вы, скорее всего, нарушаете закон об авторских правах. Яндекс.Музыка, ВКонтакте, радио через телефон не дают права на публичное воспроизведение по ст. 1243 ГК РФ."),
        p("Штраф РАО: до 25 000 ₽ за каждый трек. Магазин с 10-часовым рабочим днём воспроизводит ~150 треков в сутки. Инспектор может зайти как обычный покупатель — вы не узнаете заранее."),
        p(`За ${price} в месяц — полная защита:`),
        list(
          "Прямая лицензия: никаких РАО, никаких ВОИС",
          "Сертификат с вашим ИНН для любой проверки",
          "Работает на любом устройстве без оборудования",
        ),
        button(referralUrl, "7 дней бесплатно", false),
        muted("Карта не нужна."),
      ],
      auto: [
        p("Пишу по конкретному юридическому вопросу."),
        p("С 2024 года РАО усилило проверки коммерческих объектов — автосалоны входят в зону активного мониторинга. Штраф за публичное воспроизведение музыки без лицензии — до 25 000 ₽ за каждый трек. При нескольких зонах (шоурум, зона ожидания, сервис) сумма иска: от 300 000 до 1 000 000 ₽."),
        p("Яндекс.Музыка, радио — не защищают."),
        p(`${BRAND_NAME}: ${price} в месяц, все зоны покрыты одной подпиской:`),
        list(
          "Прямая лицензия, никаких РАО",
          "Сертификат с ИНН для любой проверки",
          "Отдельные режимы для шоурума, зоны ожидания, сервиса",
        ),
        button(referralUrl, "Попробовать бесплатно", false),
        muted("7 дней бесплатно."),
      ],
      cafe: [...general, button(referralUrl, "Запустить музыку", false)],
      default: [...general, button(referralUrl, "Попробовать бесплатно", false)],
    };

    const niche = params.niche in bodies ? params.niche : "default";
    return sales(params, subjects[niche], "Штрафы РАО — до 25 000 ₽ за трек. Как закрыть вопрос одной подпиской.", bodies[niche]);
  }

  if (templateId === 'email_2') {
    return sales(params, "Один документ — и любая проверка не страшна", "Сертификат с ИНН, который закрывает проверку РАО.", [
      p("Три дня назад писал(а) вам про штрафы РАО. Хочу добавить кое-что конкретное."),
      p("Каждый наш клиент сразу получает Сертификат соответствия — документ с ИНН организации и сроком действия лицензии. Инспектор приходит — вы показываете его. Вопрос закрыт."),
      p("Большинство проверок начинаются по жалобам — от конкурентов, соседей, бывших сотрудников. РАО не предупреждает заранее."),
      button(referralUrl, "Получить сертификат", false),
      p("7 дней бесплатно. Или ответьте на это письмо — пришлю образец сертификата прямо сюда."),
    ]);
  }

  if (templateId === 'email_3') {
    return sales(params, "Последнее письмо — и один вопрос", "Сколько часов в день у вас играет музыка?", [
      p("Это последнее письмо — не хочу занимать лишнее место."),
      p("Один вопрос: сколько часов в день у вас играет музыка?"),
      p(`Если больше восьми — каждый день вы воспроизводите 100+ треков без лицензии. ${price} в месяц закрывают этот риск.`),
      button(referralUrl, "Защитить бизнес", false),
      muted("7 дней бесплатно. Карта не нужна. Отмена в один клик."),
    ]);
  }

  throw new Error(`Template ${templateId} not found`);
}
