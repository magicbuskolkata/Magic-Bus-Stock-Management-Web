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
     - `rowCounts` across all **19 sheets** (18 existing sheets + `User Permissions`)
     - `duplicateIssuesTotal`
     - `activeAdminCount` (must be **≥ 1** in `User Permissions`)
2. Verify that the **`User Permissions`** sheet (columns A–L: `User ID | Employee Name | Email ID | Location | Role | Permission | Status | Added Date | Added By | Modified Date | Modified By | Remarks`) contains at least one row with:
   - An official **`@magicbusindia.org`** Email ID (case-insensitive, normalized to lowercase)
   - `Location`: `All Locations`
   - `Role`: `Admin`
   - `Permission`: `Full Access`
   - `Status`: `Active`
   *(Personal domains like `@gmail.com` / `@yahoo.com` and unregistered emails are always rejected; `Stock_Code.gs` never auto-creates accounts.)*
3. Select **`backupAndValidateDatabase`** and click **Run**.
   - Takes a timestamped backup copy in `Magic Bus Stock Management System/Backup/Daily Backup/` **first**.
   - Auto-creates only missing sheets (including protected `User Permissions`) and missing columns; non-destructively migrates valid `@magicbusindia.org` rows from legacy `User Access` if `User Permissions` is empty.
   - Re-runs validation and confirms all **19 sheets** are present.

---

## Step 3: Configure Script Properties (Security & Optional Features)

Open **Project Settings → Script Properties**:

| Property | Required? | Purpose |
| --- | --- | --- |
| `SPREADSHEET_ID` | Optional | Defaults to `16UoxX3x2w8dfgNYvKt5UHyl7U1aT8b6nXtMMQd_o-UA`. Override only if migrating to a new authorised `Stock Register` spreadsheet. |
| `DATABASE_FOLDER_ID` | Optional | Defaults to `1FWGj9sxWXLRKD-5Ywio7Ml3-CjLrwdJA`. Override only if migrating to a new authorised Stock `Database` Drive folder. |
| `GEMINI_API_KEY` | Optional | Enables AI-based PO/Dispatch PDF extraction inside Apps Script. Without it, Drive OCR fallback is attempted if Drive Advanced Service is enabled. |
| `STOCK_GAS_SHARED_SECRET` | Only for Express server proxy | Leave **unset** for standalone GitHub Pages mode. Never put this value in frontend JS or GitHub files. |
| `ALLOW_DIRECT_BROWSER_LOGIN` | Optional | Only set to `true` if you configure `STOCK_GAS_SHARED_SECRET` for an Express server **and** still want direct GitHub Pages login on the same deployment. |

> **Direct `User Permissions` Sheet Login:**
> Neither a 6-digit verification code (OTP) nor a Google ID Token is required. Every sign-in checks the user's official `@magicbusindia.org` email directly against **`Stock Register` → `User Permissions`**, verifies `Status = Active`, loads `Location`, `Role`, and `Permission` directly from that sheet, and issues an expiring 6-hour session token. *(Security note: because email-only login does not verify mailbox ownership, avoid sharing your Apps Script `/exec` URL outside trusted staff or enable Google Workspace access restrictions if needed.)*

---

## Step 4: Deploy as a Web App

1. Click **Deploy → New deployment** (or **Manage deployments → Edit → New version** on updates).
2. Type: **Web app**
3. Description: `Standalone Stock Management Backend v2.2 (Direct User Permissions & LBAC)`
4. **Execute as:** `Me` (the owner of `Stock Register` and the Drive folders)
5. **Who has access:** `Anyone` (all endpoints except `login` and `logout` enforce valid expiring session tokens, instant revocation via `REVOKED_BEFORE_`, strict `@magicbusindia.org` domain check, live `User Permissions` status, module permissions, and Location-Based Access Control)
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
2. Confirm `POST <exec-url>` with `{"action":"login","email":"user@gmail.com"}` returns `ok: false` (`DOMAIN_NOT_ALLOWED`: `"Please use your official @magicbusindia.org email ID."`).
3. Confirm `POST <exec-url>` with `{"action":"login","email":"unregistered@magicbusindia.org"}` returns `ok: false` (`USER_NOT_REGISTERED`) and adds zero rows to `User Permissions`.
4. Confirm `POST <exec-url>` with `{"action":"login","email":"<inactive-user>@magicbusindia.org"}` returns `ok: false` (`ACCOUNT_INACTIVE`).
5. Confirm `POST <exec-url>` with `{"action":"login","email":"<active-admin>@magicbusindia.org"}` returns `ok: true`, `session.token`, `session.expiresAt`, and the live `location`, `role`, and `permission` from `User Permissions` (no OTP or Google ID Token required).
6. Confirm `POST <exec-url>` with `{"action":"stockHealth","token":"<token>"}` returns `ok: true`, `matchedSheetCount: 19`, and `folderVerified: true`.
7. Confirm `POST <exec-url>` with `{"action":"logout","token":"<token>"}` invalidates the token immediately.
8. Confirm deactivating or changing a user's Role/Permission/Location immediately revokes their active session.
