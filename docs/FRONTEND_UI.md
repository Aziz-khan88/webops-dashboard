# Frontend Pages, Components & UI Architecture

> **Navigation:** [Index](./INDEX.md) · [Architecture](./ARCHITECTURE.md) · [Database](./DATABASE.md) · [Security & Auth](./SECURITY_AUTH.md) · [Brand Scraping](./BRAND_MONITOR_SCRAPING.md) · [Monitoring & Jobs](./MONITORING_JOBS_INTEGRATIONS.md) · [API Reference](./API_REFERENCE.md) · **Frontend UI** · [Scripts & Tests](./SCRIPTS_AND_TESTS.md)

---

## 1. Visual Theme & Layout Shell

- **Root Layout ([src/app/layout.tsx](../src/app/layout.tsx)) & Styles ([src/app/globals.css](../src/app/globals.css))**: Dark-mode operations UI (`#0b0f19` canvas, `#121624`/`#161822` cards, `#1f2433`/`#2a2a33` borders, indigo/violet accents, Geist Sans & Geist Mono fonts).
- **Shared App Shell ([src/components/shell/AppShell.tsx](../src/components/shell/AppShell.tsx))**:
  - Left sidebar navigation organized into 4 clear sections:
    - `DASHBOARD`: Overview (`/`)
    - `BRAND INTELLIGENCE`: **Brand Directory** (`/brands`), **Social Media Audit** (`/brands/socials`), **Trustpilot Diffs** (`/brands/trustpilot`)
    - `WEBSITES & INFRA`: In-House Infra (`/inhouse`), Client Websites (`/websites`), Client Portfolios (`/clients`)
    - `OPERATIONS & SYSTEM`: Uptime & Incidents (`/monitoring`), Tasks & Content (`/tasks`), Settings (`/settings`)
  - Top sticky toolbar with breadcrumb, `Ctrl/Cmd+K` quick-search command palette across websites, live notifications inbox (`PATCH /api/notifications`), local clock, and user session menu (`/api/auth/me` + logout).

---

## 2. App Router Pages (`src/app/`)

| Route | File | Rendering | Description |
| --- | --- | --- | --- |
| `/` | [src/app/page.tsx](../src/app/page.tsx) | Server → [OverviewClient.tsx](../src/components/overview/OverviewClient.tsx) | Main executive WebOps overview: KPI strip, charts, open incidents, upcoming renewals, activity log. |
| `/inhouse` | [src/app/inhouse/page.tsx](../src/app/inhouse/page.tsx) | Client | In-House Brands portfolio cards & infrastructure/deployment matrix (Git/Vercel/AWS/WHM). |
| `/brands` | [src/app/brands/page.tsx](../src/app/brands/page.tsx) | Client | **Brand Directory**: Executive Table & Card Grid views, smart sorting (active/scraped brands first), interactive KPI filtering, 1-click CSV export, `+ Add Brand` modal, and spacious slide-over Brand Inspector drawer. |
| `/brands/socials` | [src/app/brands/socials/page.tsx](../src/app/brands/socials/page.tsx) | Client | **Social Media Audit**: Cross-brand social channel health table filtering by platform, brand, broken links (404/dead), and stale channels (>30d inactive), with 1-click re-scrape. |
| `/brands/trustpilot` | [src/app/brands/trustpilot/page.tsx](../src/app/brands/trustpilot/page.tsx) | Client | **Trustpilot Daily Diffs**: Dedicated cross-brand Trustpilot board + live `+New Added` / `−Old Removed` review diff feed with inline CSV/JSON/HTML snapshot import and 1–2★ alert filter. |
| `/websites` | [src/app/websites/page.tsx](../src/app/websites/page.tsx) | Client | Searchable, filterable Client Websites inventory with bulk lifecycle actions & quick probe. |
| `/websites/new` | [src/app/websites/new/page.tsx](../src/app/websites/new/page.tsx) | Client | Single-website onboarding wizard with live DNS/HTTP/TLS/RDAP discovery & hosting match. |
| `/websites/import` | [src/app/websites/import/page.tsx](../src/app/websites/import/page.tsx) | Client | XLSX/CSV bulk spreadsheet importer with column mapping, conflict preview & secret stripping. |
| `/websites/[id]` | [src/app/websites/[id]/page.tsx](../src/app/websites/%5Bid%5D/page.tsx) | Server / Client | Single website cockpit: health checks, incidents, renewals, vault refs, portal launches, delegated sign-in, deployments, and manual field locking. |
| `/clients` | [src/app/clients/page.tsx](../src/app/clients/page.tsx) | Client | External Client Portfolios view (cleanly separated from In-House Brands). |
| `/monitoring` | [src/app/monitoring/page.tsx](../src/app/monitoring/page.tsx) | Client | Fleet uptime status, active & resolved incident timelines, TTFB performance trends, renewal calendar. |
| `/tasks` | [src/app/tasks/page.tsx](../src/app/tasks/page.tsx) | Client | Kanban board (`To Do`, `In Progress`, `Done`) for WordPress AI editorial workflows & ops tasks. |
| `/settings` | [src/app/settings/page.tsx](../src/app/settings/page.tsx) | Client | Provider integration health, workspace invite code, Slack/Discord alert webhook setup & testing. |
| `/login` | [src/app/login/page.tsx](../src/app/login/page.tsx) | Client | Real session authentication page. |
| `/signup` | [src/app/signup/page.tsx](../src/app/signup/page.tsx) | Client | Invite-code-gated new team member registration. |
| `/sandbox/delegated-portal` | [src/app/sandbox/delegated-portal/page.tsx](../src/app/sandbox/delegated-portal/page.tsx) | Client | Local 60s single-use delegated sign-in verification target. |
| `/sandbox/wp/[siteSlug]/preview/[postId]` | [src/app/sandbox/wp/.../page.tsx](../src/app/sandbox/wp/%5BsiteSlug%5D/preview/%5BpostId%5D/page.tsx) | Server | Live preview page for sandbox WordPress AI drafts & published posts. |

---

## 3. Reusable Components (`src/components/`)

| Component | File | Used For |
| --- | --- | --- |
| `AppShell` | [AppShell.tsx](../src/components/shell/AppShell.tsx) | Global sidebar, top bar, quick search modal, notifications drawer. |
| `AvatarBadge` | [AvatarBadge.tsx](../src/components/shell/AvatarBadge.tsx) | Color-coded initials avatars for team members. |
| `StatusBadge` | [StatusBadge.tsx](../src/components/shell/StatusBadge.tsx) | Standardized health, lifecycle, and workflow pills. |
| `OverviewClient` | [OverviewClient.tsx](../src/components/overview/OverviewClient.tsx) | Interactive main dashboard hydrated from server `getOverviewPayload()`. |
| `OpsCharts` | [OpsCharts.tsx](../src/components/charts/OpsCharts.tsx) | Lightweight SVG uptime/health/performance visualizations. |
| `EnvEditorModal` | [EnvEditorModal.tsx](../src/components/infra/EnvEditorModal.tsx) | Modal for editing Git repos, Vercel/AWS environments, and hosting links. |
| `AssignTaskModal` | [AssignTaskModal.tsx](../src/components/tasks/AssignTaskModal.tsx) | Creates new WordPress AI draft/update or ops maintenance tasks. |
| `TaskReviewDrawer` | [TaskReviewDrawer.tsx](../src/components/tasks/TaskReviewDrawer.tsx) | Side-by-side line diff viewer, live preview link, and approval/conflict controls. |
| `AddBrandModal` | [AddBrandModal.tsx](../src/components/brands/AddBrandModal.tsx) | 1-step modal to add a brand, link its website, set Trustpilot domain, and auto-scrape social links. |
| `BrandDetailDrawer` | [BrandDetailDrawer.tsx](../src/components/brands/BrandDetailDrawer.tsx) | Slide-over Brand Inspector with Executive Summary, Social Media table, Trustpilot Diff Log, collapsible Settings, and CSV/JSON/HTML Snapshot Import. |
| `Brand Types & Helpers` | [types.ts](../src/components/brands/types.ts) | Shared Brand Monitor TypeScript interfaces, platform labels, and status pill helpers. |
| `AuthVisualPanel` | [AuthVisualPanel.tsx](../src/components/auth/AuthVisualPanel.tsx) | Left visual branding panel shared by `/login` and `/signup`. |

---

**Related Docs:** [API_REFERENCE.md](./API_REFERENCE.md) · [BRAND_MONITOR_SCRAPING.md](./BRAND_MONITOR_SCRAPING.md) · [ARCHITECTURE.md](./ARCHITECTURE.md)
