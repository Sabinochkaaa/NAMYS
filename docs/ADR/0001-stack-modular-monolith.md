# ADR-0001. Модульный монолит на Fastify + Vite/React

**Контекст.** ТЗ v2.0 предпочитает Next.js, NestJS, Prisma, Redis/BullMQ, MinIO и разрешает мотивированную замену. В репозитории уже был работающий, протестированный продукт на Fastify 5 + React 19 + Vite с SQL-миграциями.

**Решение.** Оставить Fastify (TypeScript strict) и Vite/React, но перестроить сервер в модульный монолит с границами доменов ТЗ (п. 10.1):

| Модуль ТЗ | Файл |
|---|---|
| Intake, Secure Access, Messaging (заявитель) | `server/src/modules/intake.ts`, `common.ts` |
| Evidence | `modules/evidence.ts`, `lib/sanitize.ts`, `lib/clamav.ts`, `lib/envelope.ts` |
| Case, Messaging (сотрудники) | `modules/cases.ts` |
| Identity & Access | `modules/iam.ts`, `constants.ts` (матрица прав) |
| Transfer, Confidential Vault, Retention (holds, deletions), Approvals | `modules/transfer.ts`, `index.ts` (retention job) |
| Audit | `lib/audit.ts` |
| Reference & i18n | `modules/reference.ts`, `web/src/i18n/*` |
| Notifications | `lib/telegram.ts` |

Валидация и документация — одна zod-схема на маршрут (`lib/openapi.ts`), OpenAPI 3.1 генерируется из кода: `GET /api/v1/openapi.json`.

**Почему не Next.js/NestJS/Prisma сейчас.**
- Публичные страницы — статичный SPA с self-hosted ресурсами; SSR не даёт выигрыша приватности, а добавляет серверный рендеринг чувствительных форм и ещё одну поверхность атаки. LCP проверяется отдельно.
- NestJS даёт те же модули, DI и DTO, что уже реализованы; переписывание без изменения свойств безопасности — риск регрессий без пользы.
- SQL-миграции вручную дают явный контроль над триггерами неизменяемости журнала и RLS, которые в Prisma пришлось бы писать сырым SQL.

**Последствия.** Один процесс, одна сборка, проще трассировка. Публичный SPA требует JavaScript (нужен для шифрования на устройстве) — для пользователей без JS показываются срочные каналы связи.

**Пересмотр.** При необходимости SEO-страниц с SSR — вынести публичные документы в статическую генерацию (Vite SSG) без изменения API.
