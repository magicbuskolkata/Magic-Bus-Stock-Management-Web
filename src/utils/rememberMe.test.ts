import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

const localStore = new MemoryStorage();
const sessionStore = new MemoryStorage();

Object.defineProperty(globalThis, 'window', {
  value: {
    localStorage: localStore,
    sessionStorage: sessionStore,
    location: { href: 'http://localhost:3000/', origin: 'http://localhost:3000', pathname: '/', search: '' },
  },
  configurable: true,
});

const {
  clearClientSessionState,
  getGasSessionToken,
  getRememberedLoginEmail,
  setGasSessionToken,
  setRememberedLoginEmail,
} = await import('./apiClient.ts');

beforeEach(() => {
  localStore.clear();
  sessionStore.clear();
  clearClientSessionState();
});

test('remembered login email persists only valid @magicbusindia.org emails and clears when unset', () => {
  setRememberedLoginEmail('Sanju.Kumar@MAGICBUSINDIA.ORG');
  assert.equal(getRememberedLoginEmail(), 'sanju.kumar@magicbusindia.org');

  setRememberedLoginEmail('user@gmail.com');
  assert.equal(getRememberedLoginEmail(), '');

  setRememberedLoginEmail('sanju.kumar@magicbusindia.org');
  setRememberedLoginEmail(null);
  assert.equal(getRememberedLoginEmail(), '');
});

test('GAS session token stays in memory when Remember Me is false', () => {
  const future = Date.now() + 60 * 60 * 1000;
  setGasSessionToken('tok-mem-only', future, false);
  assert.equal(getGasSessionToken(), 'tok-mem-only');
  assert.equal(localStore.getItem('mb_stock_remembered_gas_session'), null);
});

test('GAS session token persists in localStorage when Remember Me is true and clears on logout', () => {
  const future = Date.now() + 60 * 60 * 1000;
  setRememberedLoginEmail('sanju.kumar@magicbusindia.org');
  setGasSessionToken('tok-remembered', future, true);

  assert.equal(getGasSessionToken(), 'tok-remembered');
  assert.ok(localStore.getItem('mb_stock_remembered_gas_session'));

  // Simulate clearClientSessionState (logout / expiry)
  clearClientSessionState();
  assert.equal(getGasSessionToken(), null);
  assert.equal(localStore.getItem('mb_stock_remembered_gas_session'), null);
  // Remembered email remains pre-fillable after logout until unchecked
  assert.equal(getRememberedLoginEmail(), 'sanju.kumar@magicbusindia.org');
});

test('expired persisted GAS session token is rejected and removed from localStorage', () => {
  localStore.setItem(
    'mb_stock_remembered_gas_session',
    JSON.stringify({ token: 'tok-expired', expiresAt: Date.now() - 1000 }),
  );
  assert.equal(getGasSessionToken(), null);
  assert.equal(localStore.getItem('mb_stock_remembered_gas_session'), null);
});
