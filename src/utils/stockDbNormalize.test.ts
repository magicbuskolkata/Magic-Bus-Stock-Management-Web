import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hasCoreStockCollections,
  normalizeAppSettings,
  normalizeStockDatabase,
} from './stockDbNormalize';

test('normalizeStockDatabase handles missing arrays and missing settings safely', () => {
  const db = normalizeStockDatabase({ items: [] });
  assert.ok(db);
  assert.deepEqual(db.items, []);
  assert.deepEqual(db.projects, []);
  assert.deepEqual(db.categories, []);
  assert.deepEqual(db.openingStock, []);
  assert.deepEqual(db.inwardsStock, []);
  assert.deepEqual(db.outwardsStock, []);
  assert.deepEqual(db.interProjectTransfers, []);
  assert.deepEqual(db.locations, []);
  assert.equal(db.settings.appsScriptWebAppUrl, '');
  assert.equal(db.settings.organizationName, 'Magic Bus India Foundation');
});

test('normalizeStockDatabase unwraps nested data/db/bootstrap wrappers', () => {
  const nested = {
    ok: true,
    data: {
      items: [{ itemId: 'I1', itemCode: 'C1', itemName: 'Kit' }],
      projects: [{ projectId: 'P1', projectName: 'Proj 1' }],
      openingStock: [],
      inwardsStock: [],
      outwardsStock: [],
    },
  };
  assert.equal(hasCoreStockCollections(nested), true);
  const db = normalizeStockDatabase(nested);
  assert.ok(db);
  assert.equal(db.items.length, 1);
  assert.equal(db.projects.length, 1);
  assert.equal(db.settings.spreadsheetId, '');
});

test('normalizeStockDatabase coerces null dates and numeric sheet cells to safe strings', () => {
  const db = normalizeStockDatabase({
    items: [{ itemId: 'I1', itemCode: 101, itemName: 202, categoryName: null }],
    projects: [{ projectId: 'P1', projectName: null }],
    categories: [{ categoryId: 'C1', categoryName: null }],
    openingStock: [{ openingEntryId: 'O1', openingDate: null, projectId: 'P1', itemId: 'I1', itemQuantity: '5' }],
    inwardsStock: [{ inwardEntryId: 'N1', grnDate: new Date('2026-12-01T10:00:00Z'), projectId: 'P1', itemId: 'I1' }],
    outwardsStock: [{ issueNumber: 'ISS-1', dispatchDate: null, requisitionDate: null, projectId: 'P1', itemId: 'I1' }],
    interProjectTransfers: [{ transferNumber: 'TRF-1', transferDate: null, dispatchDate: null, receivedDate: null }],
    settings: undefined,
  });
  assert.ok(db);
  assert.equal(db.items[0].itemCode, '101');
  assert.equal(db.items[0].itemName, '202');
  assert.equal(db.items[0].categoryName, '');
  assert.equal(db.projects[0].projectName, '');
  assert.equal(db.openingStock[0].openingDate, '');
  assert.equal(db.openingStock[0].itemQuantity, 5);
  assert.equal(db.inwardsStock[0].grnDate, '2026-12-01');
  assert.equal(db.outwardsStock[0].dispatchDate, '');
  assert.equal(db.outwardsStock[0].requisitionDate, '');
  assert.equal(db.interProjectTransfers?.[0].transferDate, '');
});

test('normalizeStockDatabase rejects invalid or error payloads', () => {
  assert.equal(normalizeStockDatabase(null), null);
  assert.equal(normalizeStockDatabase({ ok: false, error: 'boom' }), null);
  assert.equal(normalizeStockDatabase({ ok: true }), null);
  assert.equal(hasCoreStockCollections({ ok: true }), false);
  assert.equal(normalizeAppSettings(undefined).appsScriptWebAppUrl, '');
});
