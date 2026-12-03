# Переезд на Yandex Cloud — итоги

> **Статус: завершён 26.11.2026** (PR #128 `yc-fresh-launch`, коммит `97d1e22`).
> Приложение полностью работает на инфраструктуре в РФ: персональные данные
> хранятся в России (152-ФЗ), аудио отдаётся напрямую из Yandex Object Storage.
>
> Изначальный план (июнь 2026) предполагал перенос всех данных из Supabase и
> сохранение Clerk. В итоге выбран **«чистый запуск»** на новом аккаунте YC:
> Clerk тоже заменён, пользователи и бизнесы не переносились — переносится только
> каталог платформы.

## Что было → что стало

| Компонент | Было | Стало |
|---|---|---|
| База данных | Supabase Postgres (AWS Frankfurt), pgBouncer | **YC Managed PostgreSQL**, пулер Odyssey (порт 6432), доступ из контейнера через VPC |
| Файлы (аудио, обложки, PDF) | Supabase Storage + `storage-proxy` | **YC Object Storage**, приватный бакет `bizmuzik`, presigned URL |
| Аутентификация | Clerk | **Собственные сессии**: подписанная cookie `bm_session` (`src/lib/auth/*`) |
| Email (исходящие) | Resend | **UniSender Go** (`src/lib/email.ts`) |
| Email (входящие ответы) | Mailgun | Mailgun (без изменений, `mg.bizmuzik.ru`) |
| AI-ассистенты | Groq | **DeepSeek** (`src/lib/deepseek-ai.ts`, без ПДн в промптах) |
| Секреты рантайма | GitHub Secrets → env | **Lockbox** (`YC_LOCKBOX_SECRET_ID`) |
| Middleware | `middleware.ts` | `src/proxy.ts` (соглашение Next 16) |
| Хостинг | YC Serverless Containers | без изменений (контейнер `bizmuzik`) |
| Платежи / Мониторинг | T-Bank / Sentry | без изменений |

Удалено полностью: Supabase SDK (`@supabase/*`), `src/utils/supabase/*`,
`storage-proxy` и `rewriteStorageUrl`, Clerk и его прокси, auth-callback'и Supabase.

## Хранилище (Object Storage)

- Бакет **полностью приватный**, bucket policy не используется: анонимный
  публичный доступ в YC оказался ненадёжным (403 даже с `Principal:*`).
- **Аудио** (`tracks/`, `announcements/`) — presigned GET через
  `getDownloadSignedUrl` в Server Actions (ссылка живёт 1 час).
- **Роут `/api/media/<key>`** выдаёт 302 на свежую presigned-ссылку, поэтому его
  URL стабилен и безопасен для хранения в БД (`fileUrl`, `pdfUrl`) и OG-тегах:
  - `blog/`, `covers/`, `licenses/` — доступны всем (PDF лицензий открываются
    на публичной странице проверки `/verify/[id]` по UUID);
  - `tracks/`, `announcements/` — только вошедшим пользователям. Плеер повторяет
    запрос через этот адрес, если presigned-ссылка истекла; офлайн-кэш
    использует его напрямую.
- CORS бакета разрешает `GET` и `PUT` (загрузки из админки):
  `node scripts/apply-bucket-cors.mjs`. Проверка доступа: `node scripts/verify-s3.mjs`.
- `parseStorageObjectRef` (`src/lib/storage-object-ref.ts`) извлекает ключ из
  любого формата URL (старые Supabase-ссылки, YC, `/api/media/...`, голый путь).

## База данных (Managed PostgreSQL)

- Схема — одна базовая миграция `drizzle/0000_init.sql`; применяется
  `npm run db:migrate` (берёт `DATABASE_URL` из `.env.local`).
- TLS закреплён на корневом CA Yandex прямо в коде (`src/db/ssl.ts`,
  `src/db/yandex-ca.ts`); `sslmode` в URL игнорируется. Проверка сертификата
  больше не отключается для всего процесса.
- Скрипты `migrate`, `create-user`, `activate-trial` **отказываются работать с
  Supabase-URL**, чтобы случайно не записать в старую базу.
- Контейнер подключён к VPC (`YC_NETWORK_ID`), группа безопасности открывает
  6432 для `10.0.0.0/8`. Локально база принимает только разрешённые IP.

## Перенос каталога

`scripts/import-from-supabase.ts` копирует треки, артистов, плейлисты, посты
блога и «песню недели» вместе с их файлами. Пользователи и бизнесы не переносятся.

```bash
# 1) С включённым VPN (Supabase заблокирован в РФ): выгрузка строк + копирование файлов в бакет YC
npx tsx scripts/import-from-supabase.ts export
# 2) С выключенным VPN (база YC принимает только ваш IP): вставка строк, повторный запуск безопасен
npx tsx scripts/import-from-supabase.ts import
```

## Деплой

`.github/workflows/deploy.yml` на каждый push в `main`: сборка Docker-образа →
Yandex Container Registry → новая ревизия контейнера `bizmuzik`.

- Конфигурация рантайма — в Lockbox: каждый ключ секрета становится
  переменной окружения. Обязательные ключи: `DATABASE_URL`, `AUTH_SECRET`,
  `CRON_SECRET`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`,
  `DOWNLOAD_EVENT_HASH_SALT`. Шаблон всех переменных — `.env.example`.
- `NEXT_PUBLIC_*` задаются как GitHub Variables (вшиваются при сборке).
- Сервисному аккаунту деплоя нужны роли `lockbox.payloadViewer` и `vpc.user`.
- ⚠️ **Временный обход:** YC отклоняет монтирование Lockbox для этого облака
  (PermissionDenied). Пока вопрос не решён с поддержкой YC, workflow читает
  значения и передаёт их обычными переменными окружения (видны тем, у кого есть
  доступ на просмотр каталога). Значения не должны содержать запятых.

## Что осталось проверить

- [ ] Каталог перенесён в production (`import-from-supabase.ts export` + `import`)
      и количество треков совпадает со старой базой.
- [ ] Ручной прогон `docs/auth-test-checklist.md` на production.
- [ ] Чек-лист после переезда:
  - [ ] Загрузка каталога, профиля и статуса подписки **без VPN**.
  - [ ] Воспроизведение трека целиком (> 3,5 МБ) и перемотка (Range → 206).
  - [ ] Скачивание трека целиком.
  - [ ] Загрузка нового трека админом.
  - [ ] Генерация и скачивание PDF лицензии, страница `/verify/[id]`.
  - [ ] Экспорт CSV (compliance / legal-acceptance).
  - [ ] Платёжный вебхук T-Bank → выдача лицензии.
  - [ ] Входящий ответ на письмо из CRM появляется в карточке лида.
- [ ] Решить вопрос с монтированием Lockbox с поддержкой YC и убрать обход в `deploy.yml`.
- [ ] После сверки каталога — удалить старый проект Supabase и его ключи из `.env`.
