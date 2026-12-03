# Бизмюзик (bizmuzik.ru)

PWA для лицензирования музыки бизнесу в РФ: собственный каталог платформы
(прямое лицензирование, без отчислений РАО/ВОИС), плеер для заведений с
офлайн-режимом, лицензионные сертификаты с QR-проверкой, голосовые анонсы,
партнёрская программа и CRM.

## Стек

| Слой | Что используется |
|---|---|
| Фронтенд | Next.js 16 (App Router, `--webpack`), React 19, TypeScript, Tailwind, shadcn/ui, Zustand, React Query, `next-pwa` |
| База данных | Yandex Managed PostgreSQL + Drizzle ORM |
| Файлы | Yandex Object Storage, приватный бакет, presigned URL |
| Аутентификация | Собственная: подписанная cookie `bm_session`, пароли scrypt (`src/lib/auth/*`) |
| Платежи | T-Bank (`src/lib/payments/tbank.ts`) |
| Email | UniSender Go — исходящие; Mailgun — входящие ответы в CRM |
| AI | DeepSeek (без персональных данных в промптах) |
| Синтез речи | SaluteSpeech, Google TTS |
| Хостинг | Yandex Cloud Serverless Containers, секреты в Lockbox |
| Мониторинг | Sentry, Яндекс Метрика |

Все персональные данные хранятся в РФ (152-ФЗ).

> ⚠️ В проекте Next.js 16 — API и соглашения отличаются от привычных
> (например, `middleware.ts` теперь `src/proxy.ts`). Перед изменениями читать
> `node_modules/next/dist/docs/`.

## Локальный запуск

```bash
npm install
cp .env.example .env.local   # заполнить значения
npm run db:migrate           # применить drizzle/ к DATABASE_URL из .env.local
npm run create-admin -- admin@example.ru
npm run dev                  # http://localhost:3000
```

- Для локальной разработки подходит обычный локальный Postgres в `DATABASE_URL`.
  Кластер Yandex принимает подключения только с разрешённых IP.
- Минимум для запуска: `DATABASE_URL`, `AUTH_SECRET`, `CRON_SECRET`,
  `DOWNLOAD_EVENT_HASH_SALT` и `S3_*`. Email, платежи, AI и TTS — по необходимости.
  Описание всех переменных — в `.env.example`.

## Команды

| Команда | Что делает |
|---|---|
| `npm run dev` / `build` / `start` | Разработка / сборка / запуск сборки |
| `npm test` | Юнит-тесты (`src/lib/*.test.ts`, `node --test` через `tsx`) |
| `npm run lint` | ESLint |
| `npm run db:generate` | Сгенерировать миграцию из `src/db/schema.ts` |
| `npm run db:migrate` | Применить миграции |
| `npm run create-user -- <email>` | Создать владельца бизнеса с подтверждённым email |
| `npm run create-admin -- <email>` | То же, с ролью `ADMIN` |
| `npm run activate-trial -- <email> [дней]` | Бесплатный доступ без оплаты (по умолчанию 14 дней) |
| `node scripts/verify-s3.mjs` | Проверить доступ к бакету |
| `node scripts/apply-bucket-cors.mjs` | Применить CORS бакета |
| `npx tsx scripts/import-from-supabase.ts export\|import` | Перенос каталога из старого Supabase |

Скрипты, работающие с базой, отказываются запускаться на Supabase-URL.

## Деплой

Каждый push в `main` запускает `.github/workflows/deploy.yml`: сборка образа →
Yandex Container Registry → новая ревизия контейнера `bizmuzik`.

- Переменные рантайма — ключи секрета Lockbox (`YC_LOCKBOX_SECRET_ID`).
- `NEXT_PUBLIC_*` — GitHub Variables, вшиваются при сборке.
- Контейнер подключён к VPC (`YC_NETWORK_ID`) для доступа к базе.
- Плановые задачи (`/api/cron/*`) вызывает функция `cron-function/` по
  таймеру YC с заголовком `Authorization: Bearer $CRON_SECRET`.
- Проверка после деплоя: `https://bizmuzik.ru/api/health`.

Подробности и известные обходы — в `docs/YC_MIGRATION_PLAN.md`.

## Структура

```
src/app/(public)      публичный сайт, блог, /verify/[id] — проверка лицензии
src/app/(auth)        вход, регистрация, сброс пароля, приглашения
src/app/dashboard     кабинет клиента, сотрудника и партнёра
src/app/admin         админка
src/app/api           роуты: media, payments, cron, email, health…
src/lib               бизнес-логика, Server Actions (src/lib/actions)
src/db                схема Drizzle и подключение к PostgreSQL
drizzle/              SQL-миграции
scripts/              служебные скрипты
```

## Документация

| Файл | О чём |
|---|---|
| `TODO.md` | Текущие задачи |
| `docs/YC_MIGRATION_PLAN.md` | Переезд на Yandex Cloud: что сделано, что проверить |
| `docs/auth-test-checklist.md` | Ручная проверка входа и ролей |
| `docs/yc-setup.md` | Подключение домена через API Gateway |
| `docs/email-setup.md` | Настройка UniSender Go и Mailgun |
| `ADMIN.md`, `ADMIN_ANALYTICS_ROADMAP.md` | Админка и планы по аналитике |
| `BLOG_SETUP.md` | Блог |
| `voiceService.md`, `businessWave.md` | Голосовые анонсы, «Бизнес-волна» |
| `publicoffer.md`, `userLicense.md`, `dataProcessing.md` | Юридические тексты |
