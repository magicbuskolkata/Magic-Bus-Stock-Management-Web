import {
  STOCK_REGISTER_15_SHEETS,
  STOCK_REGISTER_16_SHEETS,
  STOCK_REGISTER_17_SHEETS,
  STOCK_REGISTER_18_SHEETS,
  buildWorkbookBytesFromSheetsValueRanges,
  parseStockWorkbookToDatabase,
  summarizeDatabaseCounts,
  type StockSyncCounts,
} from '../src/utils/stockWorkbookParser';

export {
  STOCK_REGISTER_15_SHEETS,
  STOCK_REGISTER_16_SHEETS,
  STOCK_REGISTER_17_SHEETS,
  STOCK_REGISTER_18_SHEETS,
  parseStockWorkbookToDatabase,
  summarizeDatabaseCounts,
  type StockSyncCounts,
};

export function buildWorkbookBufferFromSheetsValueRanges(
  valueRanges: Array<{ range: string; values?: unknown[][] }>,
): Buffer {
  return Buffer.from(buildWorkbookBytesFromSheetsValueRanges(valueRanges));
}

