import fs from 'node:fs';
import path from 'node:path';

export function getAppsScriptCode(): string {
  const filePath = path.resolve(process.cwd(), 'apps_script', 'Stock_Code.gs');
  if (fs.existsSync(filePath)) {
    return fs.readFileSync(filePath, 'utf8');
  }
  return '';
}

export function getAppsScriptSetupGuide(): string {
  const filePath = path.resolve(process.cwd(), 'APPS_SCRIPT_SETUP_GUIDE.md');
  if (fs.existsSync(filePath)) {
    return fs.readFileSync(filePath, 'utf8');
  }
  return '';
}

export const DATABASE_SETUP_MD = `# Stock Register — Database Setup Guide

- **Linked Google Sheet ID (\`Stock Register\`)**: \`16UoxX3x2w8dfgNYvKt5UHyl7U1aT8b6nXtMMQd_o-UA\`
- **Linked Database Folder ID**: \`1FWGj9sxWXLRKD-5Ywio7Ml3-CjLrwdJA\` (\`Magic Bus Stock Management System/Database\`)

1. Open Google Apps Script (https://script.google.com) using your Magic Bus India Foundation Google account.
2. Open or create project \`Magic Bus Stock Register Backend\`.
3. Paste the downloaded \`Code.gs\` script (pre-configured with your Stock Database Folder ID and Google Sheet ID) and save.
4. Select \`setupEnvironment\` from the function dropdown and click **Run**.
5. Approve Google Drive & Google Sheets permissions when prompted.
6. The script verifies that \`Stock Register\` (\`16UoxX3x2w8dfgNYvKt5UHyl7U1aT8b6nXtMMQd_o-UA\`) sits inside \`Database\` (\`1FWGj9sxWXLRKD-5Ywio7Ml3-CjLrwdJA\`), never creates a duplicate spreadsheet, and verifies or initializes any missing tabs/columns out of the 16 structured sheets without overwriting existing rows:
   - Instructions, User Access, Audit Trail, Backup Log, System Settings
   - Category Master, Item Master, Variant Master, Opening Stock, Inwards Stock, Outwards Stock
   - Project Master, Unit Master, Employee Master, Stock Summary, Document Register
7. Import your \`Funder List.xlsx\` (Project List worksheet) directly from the web app under **Masters > Project Master > Import Funder List (.xlsx)**.
`;

export const DRIVE_SETUP_MD = `# Google Drive Folder Structure & Backup Setup

- **Linked Database Folder ID**: \`1FWGj9sxWXLRKD-5Ywio7Ml3-CjLrwdJA\`
- **Linked Google Sheet ID**: \`16UoxX3x2w8dfgNYvKt5UHyl7U1aT8b6nXtMMQd_o-UA\`

Running \`setupEnvironment()\` in Google Apps Script links to \`Database\` (\`1FWGj9sxWXLRKD-5Ywio7Ml3-CjLrwdJA\`), resolves its parent \`Magic Bus Stock Management System\` folder, and provisions sibling folders without duplicating the spreadsheet:

- \`Magic Bus Stock Management System/\`
  - \`Database/Stock Register\` (\`16UoxX3x2w8dfgNYvKt5UHyl7U1aT8b6nXtMMQd_o-UA\`)
  - \`Documents/Purchase Orders/\`
  - \`Documents/GRN/\`
  - \`Documents/Requisitions/\`
  - \`Documents/Materials Dispatch/\`
  - \`Reports/Daily Reports/\`
  - \`Reports/Monthly Reports/\`
  - \`Reports/Annual Reports/\`
  - \`Backup/Daily Backup/\`

### Automated Daily Backups
1. In Google Apps Script, open **Triggers** (clock icon on the left).
2. Click **+ Add Trigger**.
3. Choose function: \`runDailyBackup\`.
4. Event source: **Time-driven** -> **Day timer** -> **11:00 PM to Midnight (IST)**.
5. Each backup writes an immutable copy named \`Stock_Register_Backup_YYYY-MM-DD_HH-mm-ss\` without modifying the live \`Stock Register\` spreadsheet.
`;

export const GITHUB_DEPLOY_MD = `# GitHub Pages & Full-Stack Deployment Guide

### Option A: Deploy Google Apps Script Web App + Static Build to GitHub Pages
1. Deploy \`Code.gs\` as a Google Apps Script Web App (see \`APPS_SCRIPT_SETUP_GUIDE.md\`).
2. Copy the deployed Web App URL and paste it in **Settings > Google Apps Script Web App URL** (or set it in \`public/config.js\`).
3. Build the production frontend:
   \`\`\`bash
   npm install
   npm run build
   \`\`\`
4. Push the repository to GitHub and configure **Settings > Pages** (or GitHub Actions workflow deploying \`dist/\` to \`gh-pages\`).

### Option B: Full-Stack Cloud Deployment (with Server-Side Gemini PDF OCR)
1. Set \`GEMINI_API_KEY\` in server environment secrets (never commit keys to GitHub).
2. Run \`npm run build && npm start\` on Cloud Run / Node.js 22+ host on port 3000.
`;

export const USER_MANUAL_MD = `# Magic Bus Stock Management System — User Manual

### 1. User Roles & Permissions
- **Administrator**: Full master data management, user access control, audit-trailed edits, backup/restore, and settings.
- **Stock Manager**: Create Opening Stock, upload PO/Dispatch PDFs, record partial/full GRNs, and draft Outward issues.
- **Approver**: Review pending Material Requisitions, approve or reject dispatches, and view stock reports.
- **Viewer**: Read-only access to Dashboard, Stock Register, Document Register, and all 12 Management Reports.

### 2. Core Stock Rules
- **Project Segregation**: Stock is always tracked per \`Project ID + Item ID\`. Stock from one project never merges with another.
- **PO vs GRN**: Uploading a Purchase Order PDF records the PO in Document Register and stages line items; stock increases **only** when a GRN is **Confirmed** with actual received quantities.
- **Requisition vs Dispatch**: Uploading a Requisition/Dispatch PDF extracts Required vs Issued quantities separately; stock decreases **only** when approved and marked **Dispatched**.
- **Sequential Numbering**: GRN (\`GRN/YYYY-YY/XXXX\`) and Issue (\`ISS/YYYY-YY/XXXX\`) numbers follow the April–March financial year using server-side locking to prevent duplicates.
`;
