# BillForge

**Multi-tenant billing for SaaS teams** · by [Jessie](https://jessiebdev.xyz/)

BillForge is a local billing simulator built with Next.js 14 App Router, NestJS, PostgreSQL, Prisma, and Docker Compose. Create an organization, invite teammates, subscribe to a demo plan, record metered usage, and inspect invoices and the audit trail.

<img width="1103" height="704" alt="billforge" src="https://github.com/user-attachments/assets/de9af223-46e1-4699-bcd4-9fe995704932" />


## Run locally

Requires Node.js 22, npm, and Docker Compose.

```sh
cp .env.example .env
set -a
source .env
set +a
docker compose up -d --wait
npm ci
npm run db:setup
npm run dev:api
```

In another terminal, export the same environment and run the web app.

```sh
set -a
source .env
set +a
npm run dev:web
```

Open [the BillForge dashboard](http://localhost:3000). Register with a demo email and a password of at least 12 characters. Use a second account to test an invitation. The invitee must register with the email on the invitation.

## Architecture

```mermaid
flowchart LR
    U[Browser] --> W[Next.js 14 dashboard]
    W -->|JSON over HTTP| A[NestJS REST API]
    A -->|Prisma| D[(PostgreSQL)]
    A -.->|Planned| S[Stripe Connect]
    A -.->|Planned| R[(Redis)]
    S -.->|Planned signed webhook| A
```

The browser calls the API with a short-lived opaque bearer session. The API stores a token hash, checks organization membership and role, then scopes queries by tenant ID. Prisma transactions pair subscription and invitation changes with their audit entries. A composite key deduplicates usage events within each tenant.

The target AWS topology uses ECS for Next.js, the API, and background workers, with RDS PostgreSQL and ElastiCache Redis. Terraform, AWS resources, and Stripe Connect are part of the design backlog. The local app simulates subscription creation, a 30-day billing period, invoice creation, and immediate cancellation.

## Entity relationship diagram

```mermaid
erDiagram
    USER ||--o{ SESSION : authenticates
    USER ||--o{ MEMBERSHIP : joins
    TENANT ||--o{ MEMBERSHIP : authorizes
    TENANT ||--o{ INVITE : issues
    TENANT ||--o| SUBSCRIPTION : holds
    PLAN ||--o{ SUBSCRIPTION : prices
    SUBSCRIPTION ||--o{ INVOICE : generates
    TENANT ||--o{ INVOICE : receives
    TENANT ||--o{ USAGE_EVENT : records
    TENANT ||--o{ AUDIT_LOG : tracks
```

### Permissions

| Capability | Owner | Admin | Member | Viewer |
| --- | :---: | :---: | :---: | :---: |
| Read organization dashboard | ✓ | ✓ | ✓ | ✓ |
| Record usage | ✓ | ✓ | ✓ | |
| Manage subscriptions | ✓ | ✓ | | |
| Invite Admin, Member, or Viewer | ✓ | ✓ | | |

## REST API

Public routes are marked below. Other routes accept `Authorization: Bearer <token>`. Currency amounts use integer USD cents. Cross-tenant reads and writes require membership in the organization on the route.

| Method | Route | Behavior |
| --- | --- | --- |
| GET | `/health` | Public process health |
| POST | `/auth/register` | Public account registration and session creation |
| POST | `/auth/login` | Public exchange of credentials for a session |
| POST | `/auth/logout` | Revoke the current session |
| GET | `/plans` | Public list of demo plans |
| GET | `/tenants` | List the caller’s memberships |
| POST | `/tenants` | Create an organization with the caller as Owner |
| GET | `/tenants/:id` | Read role, subscription, usage totals, recent invoices, and audit events |
| POST | `/tenants/:id/invites` | Generate a one-time, email-bound invite code |
| POST | `/invites/accept` | Redeem an invitation using the matching account |
| POST | `/tenants/:id/subscriptions` | Subscribe to a demo plan and create its invoice |
| POST | `/tenants/:id/subscriptions/:subId/cancel` | Cancel the demo subscription |
| POST | `/tenants/:id/usage` | Record an API call or seat usage event |

```http
POST /tenants/<tenant-id>/subscriptions HTTP/1.1
Authorization: Bearer <token>
Content-Type: application/json

{"planId":"plan_pro"}
```

```http
POST /tenants/<tenant-id>/usage HTTP/1.1
Authorization: Bearer <token>
Content-Type: application/json

{"metric":"api_calls","quantity":250,"idempotencyKey":"batch-2026-01"}
```

Reusing a usage key with the same payload returns the original event. Reusing it with a different metric or quantity returns HTTP 409. A second subscription creation returns HTTP 409. Repeated cancellation returns the canceled status.

### Planned API and billing workflows

| Area | Planned routes and capabilities |
| --- | --- |
| Identity | `POST /auth/mfa/verify`, `POST /auth/refresh`, SAML/OIDC, API keys |
| Administration | `PATCH /tenants/:id`, `POST /tenants/:id/members/:userId/role`, feature flags, consent-based impersonation |
| Billing | `PATCH /tenants/:id/subscriptions/:subId`, trials, coupons, proration, scheduled cancellation, tax, and dunning |
| Invoices | `GET /tenants/:id/invoices`, `GET /tenants/:id/invoices/:invId/pdf` |
| Usage | `POST /internal/usage`, `GET /tenants/:id/usage?metric=&from=&to=`, period aggregation and overage pricing |
| Payments | `POST /webhooks/stripe`, connected accounts, signed event processing, refunds, and disputes |

## Architecture decisions

| ADR | Decision | Status |
| --- | --- | --- |
| 001 | Store tenant-owned records in shared tables keyed by tenant ID. | Implemented |
| 002 | Treat Stripe webhook events as the source for subscription state and reconcile drift on a schedule. | Planned |
| 003 | Use durable idempotency keys for usage ingestion. Extend to billing mutations using PostgreSQL as the durable store and Redis as a cache. | Usage implemented |
| 004 | Write audit entries in the same transaction as the state change. Add a transactional outbox for asynchronous delivery. | Audit transactions implemented |
| 005 | Check memberships at the API boundary and scope reads and writes by tenant. Add PostgreSQL row-level security for defense in depth. | API checks implemented |
