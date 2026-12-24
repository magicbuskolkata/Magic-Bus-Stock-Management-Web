/**
 * Server-side Stock Register binding defaults.
 * Keep private spreadsheet/folder identifiers strictly out of public frontend bundles.
 */
export const STOCK_DATABASE_FOLDER_ID =
  process.env.STOCK_DATABASE_FOLDER_ID || '1FWGj9sxWXLRKD-5Ywio7Ml3-CjLrwdJA';

export const STOCK_SPREADSHEET_ID =
  process.env.STOCK_SPREADSHEET_ID || '16UoxX3x2w8dfgNYvKt5UHyl7U1aT8b6nXtMMQd_o-UA';

export const DEFAULT_STOCK_GAS_URL = (process.env.STOCK_GAS_WEB_APP_URL || '').trim();
