# Magic Bus Stock Management System — Standalone Apps Script Setup Guide

This guide sets up the **completely independent Stock Management backend** (`apps_script/Stock_Code.gs`) connected to the existing **Stock Register** Google Sheet. It does **not** touch, modify, or depend on the Budget Monitoring Apps Script.

---

## Target Database Binding (Existing Sheet — Never Duplicated)

| Setting | Value |
| --- | --- |
| **Spreadsheet Name** | `Stock Register` |
| **Spreadsheet ID** | `16UoxX3x2w8dfgNYvKt5UHyl7U1aT8b6nXtMMQd_o-UA` |
| **Database Folder ID** | `1FWGj9sxWXLRKD-5Ywio7Ml3-CjLrwdJA` |
| **Root Folder** | `Magic Bus Stock Management System` |
| **Timezone** | `Asia/Kolkata` |
| **Script File** | `apps_script/Stock_Code.gs` |

`Stock_Code.gs` verifies that `Stock Register` resides inside the `Database` folder (`1FWGj9sxWXLRKD-5Ywio7Ml3-CjLrwdJA`), never creates a duplicate spreadsheet, and only creates missing sheets/columns without overwriting or deleting existing rows.

---

## Step 1: Create a Separate Google Apps Script Project

1. Sign in to [https://script.google.com](https://script.google.com) with the Magic Bus Google account that owns the **Magic Bus Stock Management System** Drive folder and **Stock Register** spreadsheet.
2. Click **New project** and rename it **`Magic Bus Stock Management Backend`** (keep your Budget Monitoring Apps Script project completely separate).
3. Replace the default editor code completely with the contents of **`apps_script/Stock_Code.gs`**.
4. Confirm there is **only one** `doGet(e)` and **only one** `doPost(e)` in the project.
5. In **Project Settings**, confirm **Time zone** is set to **`(GMT+05:30) India Standard Time — Asia/Kolkata`**.
6. Save (**Ctrl+S** / **Cmd+S**).

---

## Step 2: Validate & Back Up the Existing Database First

Before deploying or changing any sheet structure:

1. In the Apps Script function dropdown, select **`validateStockDatabase`** and click **Run**.
   - Approve Google Drive and Google Sheets permissions when prompted (**Review permissions → Advanced → Allow**).
   - This check is **100% read-only**. Inspect the execution log for:
     - `folderVerified: true`
     - `missingSheets` and `missingHeadersTotal`
     - `rowCounts` across all 18 sheets
     - `duplicateIssuesTotal`
     - `activeAdminCount` (must be **≥ 1**)
2. Verify that the **`User Access`** sheet contains at least one row with:
   - Any valid Email ID (e.g., `@gmail.com`, `@magicbusindia.org`, or any domain)
   - `Role`: `Administrator`
   - `Active Status`: `Active`
   *(Unregistered emails are always rejected; `Stock_Code.gs` never auto-creates Administrator accounts.)*
3. Select **`backupAndValidateDatabase`** and click **Run**.
   - Takes a timestamped backup copy in `Magic Bus Stock Management System/Backup/Daily Backup/` **first**.
   - Adds only missing sheets or missing column headers (preserves all existing records).
   - Re-runs validation and confirms all 18 sheets are present.

---

## Step 3: Configure Script Properties (Security & Optional Features)

Open **Project Settings → Script Properties**:

| Property | Required? | Purpose |
| --- | --- | --- |
| `REQUIRE_GOOGLE_ID_TOKEN` | Recommended for public GitHub Pages | Set to `true` to verify staff identity via Google Identity Services ID tokens (`https://oauth2.googleapis.com/tokeninfo`) with issuer + audience checks. Fails closed if `GOOGLE_OAUTH_CLIENT_ID` is unset. |
| `GOOGLE_OAUTH_CLIENT_ID` | Required if `REQUIRE_GOOGLE_ID_TOKEN=true` | Your Google Cloud OAuth 2.0 Web Client ID to verify token audience (`aud`). |
| `SPREADSHEET_ID` | Optional | Defaults to `16UoxX3x2w8dfgNYvKt5UHyl7U1aT8b6nXtMMQd_o-UA`. Override only if migrating to a new authorised `Stock Register` spreadsheet. |
| `DATABASE_FOLDER_ID` | Optional | Defaults to `1FWGj9sxWXLRKD-5Ywio7Ml3-CjLrwdJA`. Override only if migrating to a new authorised Stock `Database` Drive folder. |
| `GEMINI_API_KEY` | Optional | Enables AI-based PO/Dispatch PDF extraction inside Apps Script. Without it, Drive OCR fallback is attempted if Drive Advanced Service is enabled. |
| `STOCK_GAS_SHARED_SECRET` | Only for Express server proxy | Leave **unset** for standalone GitHub Pages mode. Never put this value in frontend JS or GitHub files. |
| `ALLOW_DIRECT_BROWSER_LOGIN` | Optional | Only set to `true` if you configure `STOCK_GAS_SHARED_SECRET` for an Express server **and** still want direct GitHub Pages login on the same deployment. |

> **Important Security Note on Direct Email-Only Login:**
> If `REQUIRE_GOOGLE_ID_TOKEN` is **not** enabled on a public GitHub Pages deployment, anyone who knows a registered user email could submit it directly to the Web App URL (`Who has access: Anyone`). For stronger production protection on GitHub Pages, enable `REQUIRE_GOOGLE_ID_TOKEN=true` with a Google Cloud OAuth Web Client ID, or restrict access through an authenticated server proxy.

---

## Step 4: Deploy as a Web App

1. Click **Deploy → New deployment** (or **Manage deployments → Edit → New version** on updates).
2. Type: **Web app**
3. Description: `Standalone Stock Management Backend v2.0`
4. **Execute as:** `Me` (the owner of `Stock Register` and the Drive folders)
5. **Who has access:** `Anyone` (all endpoints except `login`/`logout` enforce valid expiring session tokens + live `User Access` status + server-side role checks)
6. Click **Deploy** and copy the **`/exec`** Web App URL (do **not** use `/dev`).

---

## Step 5: Enable Automated Daily Backups

1. Open **Triggers** (clock icon) → **+ Add Trigger**.
2. Function: **`runDailyBackup`**
3. Event source: **Time-driven → Day timer → 11:00 PM to Midnight (Asia/Kolkata)**
4. Click **Save**.

---

## Step 6: Verification Checklist After Deployment

1. Confirm unauthenticated `GET <exec-url>?action=bootstrap` returns `ok: false` (`Authentication required...`).
2. Confirm `POST <exec-url>` with `{"action":"login","email":"unregistered@example.com"}` returns `ok: false` (`USER_NOT_REGISTERED`) and adds zero rows to `User Access`.
3. Confirm `POST <exec-url>` with `{"action":"login","email":"not-an-email"}` returns `ok: false` (`INVALID_EMAIL`).
4. Confirm `POST <exec-url>` with any registered Active email (e.g., `@gmail.com` or `@magicbusindia.org`) returns `ok: true`, `session.token`, and `session.expiresAt`.
5. Confirm `POST <exec-url>` with `{"action":"stockHealth","token":"<token>"}` returns `ok: true`, `matchedSheetCount: 18`, and `folderVerified: true`.
6. Confirm `POST <exec-url>` with `{"action":"logout","token":"<token>"}` invalidates the token immediately.
