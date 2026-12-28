# Magic Bus India Foundation — Stock Management System

Standalone, production-ready inventory and stock register web application for **Magic Bus India Foundation**.

- **Repository:** `magicbuskolkata/Magic-Bus-Stock-Management`
- **Backend:** Standalone Google Apps Script (`apps_script/Stock_Code.gs` — project name: `Magic Bus Stock Management Backend`)
- **Database:** Existing Google Sheet **`Stock Register`** (Timezone: `Asia/Kolkata`)
- **Frontend:** React + TypeScript + Vite + Tailwind CSS (Navy Blue, White, Subtle Gold theme)
- **Zero Dependencies On:** Budget Monitoring System, Budget Apps Script, Budget Database, or the former unified Portal Home.

---

## Modules Included

1. Dashboard (KPI cards, charts, alerts, project & global search)
2. Category Master
3. Item Master
4. Variant Master (Brand, Size, Color, Sleeve Type, SKU)
5. Project Master (with bulk import)
6. Unit Master
7. Employee Master (Add, Edit, Delete; quick-add from Material Issue)
8. Location Master
9. Opening Stock (project, item, variant & mandatory location)
10. Inwards Stock / GRN (PO info, accepted/rejected qty, mandatory location, document link)
11. Outwards Stock / Material Issue (requisition, available variant filtering, cross-project toggle, employee & designation, mandatory location, no negative stock)
12. Material Requisition Form (print-ready Magic Bus logo format with Prepared By / Verified By)
13. Inter-Project Transfers (approve, dispatch, receive, location tracking)
14. Stock Register
15. Stock Summary (project-wise, item-wise, variant-wise drill-down, print-ready FY report period format)
16. Location-wise Stock
17. Document Register (Purchase Orders, GRN, Dispatch PDFs)
18. Reports (category, brand, size, color, FY period, Excel/PDF/Print)
19. User Access Management (`Admin`, `Store Manager`, `Store Officer`, `Viewer`, `Full Access` / `Read Only` / `Custom` module permissions, Location-Based Access Control, strict `@magicbusindia.org` domain restriction, protected 12-column `User Permissions` sheet, immediate session revocation)
20. Audit Trail
21. Backup & Restore (plus `validateStockDatabase` and `backupAndValidateDatabase`)
22. Multi-PDF document extraction & processing (requires `GEMINI_API_KEY` or Drive OCR)
23. Search, filtering, sorting, and pagination across modules (plus optional server-side pagination in `Stock_Code.gs`)

---

## Architecture

```text
GitHub Pages (Static Frontend: ./dist-stock)
        │  CORS-safe direct POST (text/plain;charset=utf-8) — zero shared secrets
        ▼
Standalone Google Apps Script Web App (apps_script/Stock_Code.gs)
        │  Expiring 6h session tokens, strict @magicbusindia.org validation,
        │  live User Permissions revocation, module RBAC, LBAC,
        │  LockService, idempotency protection, Drive folder confinement
        ▼
Existing Google Sheet: "Stock Register" (Asia/Kolkata)
```

For local development/preview in a Node.js host, `server.ts` provides an optional Express dev/full-stack server (only Stock routes — all Budget and Portal routes have been removed).

---

## Performance Optimizations (Low-Configuration Laptops)

- **Lazy-loaded modules:** Every major workspace view (`Dashboard`, `Masters`, `Opening`, `Inwards`, `Outwards`, `Location Stock`, `Reports`, `Documents`, `Users`, `Settings`) loads on demand via `React.lazy()` + `<Suspense>`.
- **Vendor code splitting:** `vite.stock.config.ts` separates `react`, `chart.js`, `xlsx`, `jspdf`, `lucide-react`, and `firebase` into cached chunks so heavy Excel/PDF libraries do not block initial login rendering.
- **Per-request sheet read memoization:** `Stock_Code.gs` caches each worksheet's rows within a single request and invalidates immediately on writes, reducing redundant Google Sheets API reads.
- **Duplicate submission protection:** Optional `clientRequestId` / `idempotencyKey` prevents accidental double-click duplicates across Opening Stock, Inwards, Outwards, and Inter-Project Transfers.

---

## Quick Start

```bash
npm install
npx --yes tsx --test src/utils/*.test.ts server/stockSheetSync.test.ts server/auth.test.ts server/geminiRetry.test.ts
npm run lint
npm run build
```

- `npm run build` outputs the standalone Stock-only bundle to `./dist-stock`.
- `npm run dev` starts the local Express + Vite preview server on port `3000`.

---

## Environment Configuration

Copy `.env.example` to `.env` for local full-stack runs (never commit `.env`):

| Variable | Where Used | Secret? | Description |
| --- | --- | --- | --- |
| `VITE_BACKEND_MODE` | Build (`gas` for GitHub Pages) | No | Selects direct Apps Script transport |
| `VITE_BASE_PATH` | Build (`/Magic-Bus-Stock-Management/`) | No | GitHub Pages repository subpath |
| `VITE_STOCK_GAS_URL` | Build / `public/stock-config.js` | No | Deployed `Stock_Code.gs` `/exec` URL |
| `VITE_GOOGLE_OAUTH_CLIENT_ID` | Build / `public/stock-config.js` | No | Public Google OAuth 2.0 Web Client ID for **Sign in with Google** button |
| `GEMINI_API_KEY` | Express server / Apps Script Properties | **Yes** | Optional PDF extraction key |
| `STOCK_GAS_SHARED_SECRET` | Express server / Apps Script Properties | **Yes** | Optional Express-only proxy secret (leave unset for direct GitHub Pages) |
| `REQUIRE_GOOGLE_ID_TOKEN` | Apps Script Script Properties | No | Set to `true` to enforce verified Google ID tokens (recommended on GitHub Pages) |
| `GOOGLE_OAUTH_CLIENT_ID` | Apps Script Script Properties | No | Required when `REQUIRE_GOOGLE_ID_TOKEN=true` |
| `SPREADSHEET_ID` | Apps Script Script Properties | No | Optional override for existing `Stock Register` Sheet ID |
| `DATABASE_FOLDER_ID` | Apps Script Script Properties | No | Optional override for existing Stock Database Folder ID |

See **`apps_script/SETUP_GUIDE.md`** for complete Apps Script deployment instructions and **`GITHUB_STOCK_DEPLOY_GUIDE.md`** for GitHub Pages setup.

---

## Security & Sensitive Data Handling

- `.gitignore` excludes `/data/`, `.env*` (except `.env.example`), `/dist/`, `/dist-stock/`, `server.js`, and `*.zip` (keeping `src/data/seedDatabase.ts` tracked).
- Real stock records, credentials, and session files (`data/*.json`) are **never** included in the GitHub-ready ZIP package.
- Session tokens are stored strictly in JavaScript memory (never `localStorage` or `sessionStorage`).
- **If any credentials, `.env`, or `data/` files were previously committed to Git history:**
  1. Rotate affected secrets (`GEMINI_API_KEY`, `STOCK_GAS_SHARED_SECRET`, any OAuth secrets).
  2. Clean Git history using `git filter-repo` (or create a fresh Stock-only repository from this clean package).
  3. Force-push only after team coordination and re-enable branch protection.

---

## Known Limitations

1. **GitHub Free Private Repository Restriction:** GitHub Free accounts cannot publish GitHub Pages from a **private** repository. Use a **public** repository (safe because this bundle contains zero secrets, zero private Sheet/Folder IDs, and requires staff sign-in) OR upgrade to GitHub Pro/Team/Enterprise OR host `./dist-stock` on Cloudflare Pages / Netlify / internal HTTPS hosting.
2. **Live Google Account Verification:** Automated checks run against a mocked Apps Script VM. Before production rollout, run the Step 6 live checklist in `apps_script/SETUP_GUIDE.md` using a real registered Active email account.
3. **PDF AI Extraction:** Multi-PDF extraction requires `GEMINI_API_KEY` set in Apps Script Script Properties (or the Express server) or Google Drive OCR Advanced Service.
4. **Multi-sheet `.xlsx` server import:** `/api/stock-sync/import-xlsx` requires the Express Node.js host and is not available on static GitHub Pages.
