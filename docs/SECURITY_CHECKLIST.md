# Security checklist: OWASP ASVS 5.0.0 и OWASP Top 10:2025

Самопроверка команды разработки. **Это не пентест и не сертификация.** Независимый пентест и privacy-аудит до production обязательны (AC-14).
Ссылки: https://asvs.owasp.org/ · https://owasp.org/Top10/2025/

## ASVS 5.0.0 по главам

| Глава | Что сделано | Доказательство | Открыто |
|---|---|---|---|
| V1 Encoding and Sanitization | Параметризованные SQL, React экранирует вывод, нет `dangerouslySetInnerHTML`; просмотр файлов в песочнице | код, `CaseCard.tsx` | — |
| V2 Validation and Business Logic | zod-схемы на каждый маршрут; матрица переходов; лимиты длины; идемпотентность подачи | `lib/openapi.ts`, `constants.ts`, `api.test.ts` | — |
| V3 Web Frontend Security | CSP без сторонних скриптов, `frame-ancestors`, `nosniff`, `no-referrer`, COOP, Permissions-Policy, HSTS | `app.ts`, `e2e/public.spec.ts` | `style-src 'unsafe-inline'` (inline-стили React) — убрать |
| V4 API and Web Service | `/api/v1`, OpenAPI, раздельные публичный и staff API, отдельный origin, `no-store` | `openapi.json`, тест origin | — |
| V5 File Handling | Сигнатура, белый список, лимиты размера/распаковки/пикселей/длительности, AV, очистка, хеши, случайные имена, нет публичных URL | `sanitize.ts`, `evidence.ts`, тесты upload | Контейнерная песочница для парсеров в production |
| V6 Authentication | Argon2id, блокировка, TOTP, без перечисления аккаунтов, приглашения 72 ч | `iam.ts`, тесты | WebAuthn (ADR-0008) |
| V7 Session Management | HttpOnly/Secure/SameSite=Strict, ротация после MFA, idle 15 мин, выход стирает ключи | `iam.ts`, `AdminApp.tsx` | — |
| V8 Authorization | RBAC + назначение на дело в каждом запросе, 404 вместо раскрытия, four-eyes в БД, step-up | `cases.ts`, `transfer.ts`, тесты RBAC/IDOR | — |
| V9 Self-contained Tokens | Токены заявителя: HMAC-SHA256, срок 30 мин, проверка постоянного времени | `common.ts`, тесты подделки | — |
| V10 OAuth and OIDC | не применяется | — | — |
| V11 Cryptography | libsodium/WebCrypto, без собственных алгоритмов, AES-GCM, X25519, Argon2id | ADR-0003 | Аудит криптографа; KMS |
| V12 Secure Communication | TLS 1.3 в Caddy, HSTS preload | `deploy/Caddyfile` | Проверка конфигурации на стенде РК |
| V13 Configuration | Секреты из окружения, production-gate, `.env.example` без секретов, read-only контейнер, cap_drop | `config.ts`, `docker-compose.yml` | Vault/KMS |
| V14 Data Protection | Минимизация, шифрование до записи, `no-store`, черновик только в памяти, retention, удаление, legal hold | `DATA_FLOW.md`, тесты приватности | WORM-копия журнала |
| V15 Secure Coding and Architecture | TypeScript strict, lockfile, Dependabot, SBOM, CodeQL, Trivy, gitleaks | `.github/workflows/ci.yml` | — |
| V16 Security Logging and Error Handling | Журнал без ПДн и секретов, hash-chain, централизованный обработчик ошибок без стектрейсов | `audit.ts`, `app.ts`, тест логов | Экспорт в WORM, алерты |
| V17 WebRTC | не применяется | — | — |

## OWASP Top 10:2025

| Риск | Меры | Тест |
|---|---|---|
| A01 Broken Access Control (вкл. SSRF) | назначение + роль; ссылки не скачиваются сервером | RBAC/IDOR, origin |
| A02 Security Misconfiguration | заголовки, production-gate, без access-log | e2e заголовков |
| A03 Software Supply Chain Failures | lockfile, без CDN, SBOM, npm audit, Trivy | CI |
| A04 Cryptographic Failures | ADR-0003 | шифротекст в БД |
| A05 Injection | параметризованный SQL, zod | — |
| A06 Insecure Design | модель угроз, four-eyes, честный UX | `THREAT_MODEL.md` |
| A07 Authentication Failures | Argon2id, MFA, блокировки | тесты перебора |
| A08 Software or Data Integrity Failures | hash-chain журнала, хеш пакета, хеши файлов | тест журнала |
| A09 Security Logging & Alerting Failures | журнал действий, монитор перебора | — (алерты — инфраструктура) |
| A10 Mishandling of Exceptional Conditions | fail-closed: без AV в production файлы не принимаются; конфликт статусов → 409; ошибки без деталей | тесты AV, переходов |

## Результаты прогона (02.12.2026, локально)
- `server/test`: 29/29 — интеграционные и security-тесты (RBAC, IDOR, перебор, поддельные токены, four-eyes, step-up, vault, legal hold, upload-атаки, приватность БД и логов, origin, OpenAPI).
- `e2e`: 20/20 — Playwright (Chromium): подача с 3 файлами, памятка, статус, чат, спуфинг MIME, полный цикл передачи с одобрением, RBAC в UI, axe WCAG 2.2 AA на 8 страницах, клавиатура, reduced motion, 360 px.
- Нагрузка: 200 соединений, p97.5 ≤ 175 мс на типовых запросах (`scripts/load-test.mjs`).
- Восстановление из зашифрованного бэкапа: OK (`scripts/restore-drill.sh`).
- Открытых Critical/High по самопроверке не найдено; это **не заменяет** независимый пентест.
