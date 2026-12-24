import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GEMINI_EXTRACTION_MODELS,
  GeminiUpstreamError,
  generateContentWithRetryAndFallback,
  parseGeminiError,
} from './geminiRetry';

const SAMPLE_503_JSON = JSON.stringify({
  error: {
    code: 503,
    message:
      'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.',
    status: 'UNAVAILABLE',
  },
});

test('parseGeminiError extracts structured 503 UNAVAILABLE status and detects transient demand errors', () => {
  const parsed = parseGeminiError(new Error(SAMPLE_503_JSON));
  assert.equal(parsed.transient, true);
  assert.equal(parsed.statusCode, 503);
  assert.equal(parsed.statusText, 'UNAVAILABLE');
  assert.match(parsed.message, /experiencing high demand/i);
});

test('generateContentWithRetryAndFallback retries transient 503 and succeeds on same model', async () => {
  let calls = 0;
  const delays: number[] = [];
  const res = await generateContentWithRetryAndFallback({
    models: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
    maxAttemptsPerModel: 3,
    baseDelayMs: 100,
    sleep: async (ms) => {
      delays.push(ms);
    },
    invoke: async (model) => {
      calls += 1;
      assert.equal(model, 'gemini-4-hydrogen');
      if (calls < 3) {
        throw new Error(SAMPLE_503_JSON);
      }
      return 'ok-po-json';
    },
  });

  assert.equal(res.result, 'ok-po-json');
  assert.equal(res.modelUsed, 'gemini-4-hydrogen');
  assert.equal(res.attempts, 3);
  assert.equal(delays.length, 2);
});

test('generateContentWithRetryAndFallback falls back to gemini-3.1-flash-lite when primary stays 503', async () => {
  const modelsTried: string[] = [];
  const res = await generateContentWithRetryAndFallback({
    models: GEMINI_EXTRACTION_MODELS,
    maxAttemptsPerModel: 2,
    baseDelayMs: 10,
    sleep: async () => {},
    invoke: async (model) => {
      modelsTried.push(model);
      if (model === 'gemini-4-hydrogen') {
        throw new Error(SAMPLE_503_JSON);
      }
      return 'fallback-ok';
    },
  });

  assert.equal(res.result, 'fallback-ok');
  assert.equal(res.modelUsed, 'gemini-3.1-flash-lite');
  assert.deepEqual(modelsTried, [
    'gemini-4-hydrogen',
    'gemini-4-hydrogen',
    'gemini-3.1-flash-lite',
  ]);
});

test('generateContentWithRetryAndFallback fails fast on non-transient 403 permission error', async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      generateContentWithRetryAndFallback({
        maxAttemptsPerModel: 3,
        baseDelayMs: 10,
        sleep: async () => {},
        invoke: async () => {
          calls += 1;
          throw new Error(
            JSON.stringify({
              error: { code: 403, message: 'Caller does not have permission', status: 'PERMISSION_DENIED' },
            }),
          );
        },
      }),
    (err: unknown) => {
      assert.ok(err instanceof GeminiUpstreamError);
      assert.equal(err.statusCode, 403);
      assert.match(err.message, /Settings > Secrets/i);
      return true;
    },
  );
  assert.equal(calls, 1);
});

test('generateContentWithRetryAndFallback throws clean 503 GeminiUpstreamError when all models remain unavailable', async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      generateContentWithRetryAndFallback({
        models: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
        maxAttemptsPerModel: 2,
        baseDelayMs: 0,
        sleep: async () => {},
        invoke: async () => {
          calls += 1;
          throw new Error(SAMPLE_503_JSON);
        },
      }),
    (err: unknown) => {
      assert.ok(err instanceof GeminiUpstreamError);
      assert.equal(err.statusCode, 503);
      assert.ok(!err.message.startsWith('{'), 'Error message must be human-readable, not raw JSON');
      assert.match(err.message, /high demand/i);
      return true;
    },
  );
  assert.equal(calls, 4);
});
