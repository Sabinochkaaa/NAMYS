# Архитектура NAMYS

Модульный монолит (ADR-0001): один сервис Node.js 22 / Fastify 5 / TypeScript strict, PostgreSQL 16, две точки входа фронтенда (Vite + React 19).

```mermaid
flowchart LR
  subgraph Clients
    W[Публичный сайт<br/>index.html] 
    T[Telegram Mini App<br/>та же форма]
    A[Рабочее место<br/>admin.html, отдельный origin]
  end
  B[Telegram Bot API] <-->|webhook /tg/webhook| APP
  W & T -->|TLS 1.3, без access-log| C[Caddy]
  A -->|только доверенная сеть| C
  C --> APP
  subgraph APP[Fastify — модульный монолит]
    I[Intake / Secure Access] --- E[Evidence]
    I --- M[Messaging]
    CS[Case + SLA] --- TR[Transfer + Approvals]
    TR --- V[Confidential Vault]
    IAM[Identity & Access + step-up] --- CS
    AU[Audit hash-chain]
    RT[Retention + Legal hold]
    RF[Reference & i18n]
    N[Notifications]
  end
  E --> AV[ClamAV clamd]
  E --> FF[FFmpeg / libvips / pdf-lib / DOCX sanitizer]
  APP --> PG[(PostgreSQL: дела, шифротексты, файлы, журнал)]
```

## Слои и ответственность
| Слой | Технология | Правила |
|---|---|---|
| Публичный фронтенд | React 19, Vite, Inter (self-hosted), three.js (2 сцены, lazy) | черновик только в памяти; шифрование на устройстве; без cookies/storage/аналитики/CDN |
| Админ-фронтенд | React 19, отдельная сборка `admin.html` | ключи в памяти вкладки; idle 15 мин; песочница для файлов; PDF-пакет в браузере |
| API | Fastify 5, zod → OpenAPI 3.1 | `/api/v1/*` публичное, `/api/v1/staff/*` сотрудники; ошибки без деталей |
| Данные | PostgreSQL 16, SQL-миграции | append-only журнал на триггерах; RLS-блокировка ролей Supabase; FK с каскадом/RESTRICT для legal hold |
| Файлы | sharp/libvips, FFmpeg, pdf-lib, JSZip, file-type, ClamAV | см. ADR-0004 |
| Инфраструктура | Docker (read-only, tmpfs), Compose, Caddy, GitHub Actions | ADR-0005, 0009, 0010 |

## Модель данных (сущности ТЗ п. 13.1)
| Сущность ТЗ | Таблица |
|---|---|
| Case | `reports` |
| CaseSecretVerifier | `reports.auth_hash` (Argon2id; соль и параметры в PHC-строке) |
| Evidence | `report_files` (+ `file_blobs`) |
| Message | `report_messages` (`read_at`, `visible_to_reporter`) |
| StatusEvent | `status_events` (`workflow_version`) |
| StaffIdentity / Role / Permission | `staff_users`, `staff_sessions`, `PERMISSIONS` в коде |
| ConfidentialContactVault | `report_contacts` (ключ `contacts`) + `approvals(kind='vault_access')` |
| ConsentRecord | `consent_records` |
| TransferRecord, Approval | `transfer_records`, `transfer_packages`, `approvals` |
| AuditEvent | `audit_log` |
| DeletionRequest, LegalHold | `deletion_requests`, `legal_holds` |
| ReferenceData | `reference_items` (версии), `reply_templates` |

## API
Генерируется из кода: `GET /api/v1/openapi.json` (копия — `docs/openapi.json`). Все операции с делом проверяют роль **и** назначение; при отсутствии доступа к конкретному делу — `404`.
