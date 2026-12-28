import assert from 'node:assert/strict';
import test from 'node:test';
import { verifySettingsPassword } from './settingsLock.ts';

test('verifySettingsPassword unlocks only for exact matching password', async () => {
  assert.equal(await verifySettingsPassword('Rudra123Dear'), true);
  assert.equal(await verifySettingsPassword('rudra123dear'), false);
  assert.equal(await verifySettingsPassword('Rudra123Dear '), false);
  assert.equal(await verifySettingsPassword('WrongPassword'), false);
  assert.equal(await verifySettingsPassword(''), false);
});
