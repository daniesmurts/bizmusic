# 📧 Настройка почты (UniSender Go + Mailgun)

- **Исходящие** письма (подтверждение email, коды сброса пароля, приглашения,
  лицензии, письма из CRM) отправляются через **UniSender Go** — российский
  провайдер, персональные данные остаются в РФ. Код: `src/lib/email.ts`.
- **Входящие** ответы на письма из CRM принимает **Mailgun** на поддомене
  `mg.bizmuzik.ru` и пересылает в `/api/email/inbound`.

## 1. Исходящие (UniSender Go)

1. В UniSender Go добавить и подтвердить домен `bizmuzik.ru`.
2. Добавить в DNS записи SPF и DKIM из кабинета UniSender Go (и DMARC, если ещё нет).
3. Создать API-ключ и записать его в `UNISENDER_GO_API_KEY`.
4. Если аккаунт находится на `go2.unisender.ru`, указать
   `UNISENDER_GO_API_URL=https://go2.unisender.ru/ru/transactional/api/v1/email/send.json`.

## 2. Входящие (Mailgun)

1. В Mailgun добавить домен `mg.bizmuzik.ru`.
2. DNS для `mg.bizmuzik.ru`:
   - **MX**: `10 mxa.mailgun.org` и `10 mxb.mailgun.org`;
   - **TXT**: SPF и DKIM из кабинета Mailgun.
3. Создать **Route**:
   - Expression: `Match Recipient` с `reply\+.*@mg\.bizmuzik\.ru` (или `Catch All`);
   - Action: `Forward` на `https://bizmuzik.ru/api/email/inbound?secret=<INBOUND_EMAIL_SECRET>`.

Письма из CRM уходят с `Reply-To: reply+<id лида>@mg.bizmuzik.ru`, поэтому ответ
клиента попадает в карточку нужного лида.

## 3. Переменные окружения

В `.env.local` для разработки, в секрете Lockbox для production:

```bash
UNISENDER_GO_API_KEY="..."
# необязательно, по умолчанию go1
UNISENDER_GO_API_URL="https://go1.unisender.ru/ru/transactional/api/v1/email/send.json"
# домен отправителя должен быть подтверждён в UniSender Go
EMAIL_FROM="Бизмюзик <noreply@bizmuzik.ru>"
# длинная случайная строка: openssl rand -hex 32
INBOUND_EMAIL_SECRET="..."
```

## 4. Email-алиасы агентов

Агент может писать лидам только с настроенным алиасом:
1. **CRM / Лиды** → вкладка **Агенты**.
2. В колонке **Алиас Email** ввести алиас (например, `ivan`) и нажать ✓.
3. Письма агента уходят с `ivan@bizmuzik.ru`. Без алиаса отправка недоступна
   («Email alias не настроен. Обратитесь к администратору.»).

## 5. Проверка

1. Зарегистрировать тестовый аккаунт — письмо подтверждения должно прийти за ~1 минуту.
2. Отправить письмо из карточки лида.
3. Ответить на него с личного ящика.
4. Ответ должен появиться в истории лида в течение ~30 секунд.
