# GitHub Setup & Deployment Guide — Magic Bus Stock Management System

Repository: **`https://github.com/magicbuskolkata/Magic-Bus-Stock-Management`**

Architecture:
```
GitHub Pages (Static Frontend: ./dist-stock)
        │  CORS-safe direct POST (text/plain) — zero shared secrets
        ▼
Standalone Google Apps Script Web App (apps_script/Stock_Code.gs)
        │  Verified Drive folder + spreadsheet binding, RBAC & expiring sessions
        ▼
Existing Google Sheet: "Stock Register" (Asia/Kolkata)
```

---

## Step 1: Repository Setup

1. Create or open the GitHub repository **`magicbuskolkata/Magic-Bus-Stock-Management`**.
2. Push the Stock Management source code, including:
   - `apps_script/Stock_Code.gs`
   - `apps_script/SETUP_GUIDE.md`
   - `stock.html`, `src/stock-main.tsx`, `vite.stock.config.ts`, `public/stock-config.js`
   - `.github/workflows/deploy-stock.yml`
   - `package.json`, `.env.example`
3. Do **not** include any `.env` files, real API keys, shared secrets, or Budget Monitoring files in the Stock-only repository.

---

## Step 2: Configure GitHub Repository Variables

Open **Repository → Settings → Secrets and variables → Actions → Variables** and add:

| Variable | Example Value | Required? |
| --- | --- | --- |
| `VITE_STOCK_GAS_URL` | `https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec` | Yes (recommended) |
| `VITE_BASE_PATH` | `/Magic-Bus-Stock-Management/` | Optional (defaults to `/Magic-Bus-Stock-Management/`) |
| `VITE_GOOGLE_OAUTH_CLIENT_ID` | `<client-id>.apps.googleusercontent.com` | Optional (for Google ID token verification) |

> **Never add `STOCK_GAS_SHARED_SECRET`, `GEMINI_API_KEY`, Google Sheet IDs, or private Drive Folder IDs to GitHub Pages build variables.**

---

## Step 3: Enable GitHub Pages

> **GitHub Free Plan Notice:** On a **GitHub Free** account, GitHub Pages requires a **public** repository. If you must keep the repository private, either upgrade to GitHub Pro/Team/Enterprise or deploy `./dist-stock` to Cloudflare Pages / Netlify / internal HTTPS hosting. Because `./dist-stock` contains **zero** secrets, credentials, or private Sheet/Folder IDs (and all data endpoints require verified registered-email sign-in with an active User Access record), publishing the static frontend is safe once `REQUIRE_GOOGLE_ID_TOKEN=true` is enabled in `Stock_Code.gs`.

1. Open **Repository → Settings → Pages**.
2. Under **Build and deployment → Source**, choose **`GitHub Actions`**.
3. Push to `main` (or run **Actions → Deploy Standalone Magic Bus Stock Management System to GitHub Pages → Run workflow**).

The workflow automatically:
1. Runs all Stock unit, security, authentication, RBAC, idempotency, pagination, report-period, and requisition tests.
2. Runs TypeScript checking (`npm run lint`).
3. Builds **`./dist-stock`** using `npm run build` (Stock-only).
4. Verifies **`./dist-stock`** contains **no** private Spreadsheet ID, Database Folder ID, Budget Folder ID, secret names, or legacy Budget/Portal files.
5. Deploys **`./dist-stock`** to GitHub Pages (if Pages is disabled on a private free repo, it completes verification and logs a clear warning instead of failing).

---

## Local Verification Commands

```bash
npm install
npx --yes tsx --test src/utils/*.test.ts server/stockSheetSync.test.ts server/auth.test.ts server/geminiRetry.test.ts
npm run lint
VITE_BACKEND_MODE=gas VITE_BASE_PATH="/Magic-Bus-Stock-Management/" npm run build
```

---

## Git History Cleanup & Credential Rotation

If an older repository ever tracked `data/`, `.env`, credentials, or Budget files:
1. Immediately rotate `GEMINI_API_KEY`, `STOCK_GAS_SHARED_SECRET`, and any other secrets.
2. Initialize a clean Stock-only repository from the standalone ZIP (recommended) or run `git filter-repo` to purge sensitive paths from history before pushing.

---

## Feature Notes in Standalone GitHub Pages Mode

| Feature | Supported Directly on GitHub Pages? | Notes |
| --- | --- | --- |
| Login / Logout / Expiring Sessions | Yes | Validates against active `User Access` rows in `Stock Register`; supports **Sign in with Google** when `VITE_GOOGLE_OAUTH_CLIENT_ID` is set; token stays in JS memory only. |
| All Masters CRUD (Category, Item, Variant, Project, Unit, Employee, Location) | Yes | Direct `POST` (`text/plain`) to `Stock_Code.gs`. |
| Opening Stock, Inwards/GRN, Outwards/Issue, Inter-Project Transfers | Yes | Uses Apps Script `LockService`, `clientRequestId` duplicate protection, and server-side RBAC. |
| Stock Register, Stock Summary, Location Stock, Reports | Yes | Calculated directly from live `Stock Register`. |
| Document Upload & Retrieval | Yes | Files stored/retrieved strictly inside Stock Management Drive folders. |
| Backup & Restore / Database Validation | Yes | Admin-only `dailyBackup`, `restoreBackup`, `validateDatabase`, `backupAndValidate`. |
| PO / Dispatch PDF AI Extraction | Partial | Requires `GEMINI_API_KEY` set in Apps Script Script Properties (or Drive OCR Advanced Service enabled). |
| Server-side `.xlsx` bulk workbook import (`/api/stock-sync/import-xlsx`) | Full-stack server only | Use Project Master import or the Express server host for full multi-sheet workbook import. |
