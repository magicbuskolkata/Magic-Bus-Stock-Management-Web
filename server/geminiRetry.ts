export const GEMINI_EXTRACTION_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
] as const;

export class GeminiUpstreamError extends Error {
  readonly statusCode: number;
  readonly statusText: string;

  constructor(statusCode: number, message: string, statusText = 'ERROR') {
    super(message);
    this.name = 'GeminiUpstreamError';
    this.statusCode = statusCode;
    this.statusText = statusText;
  }
}

export interface ParsedGeminiError {
  transient: boolean;
  statusCode: number;
  statusText: string;
  message: string;
}

const TRANSIENT_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);

export function parseGeminiError(err: unknown): ParsedGeminiError {
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : JSON.stringify(err || 'Unknown Gemini API error');

  let statusCode =
    typeof err === 'object' && err !== null && 'status' in err && Number((err as { status?: unknown }).status)
      ? Number((err as { status?: unknown }).status)
      : 500;
  let statusText = 'ERROR';
  let extractedMessage = rawMessage;

  // Attempt to parse embedded Google API JSON error payload, e.g.:
  // {"error":{"code":503,"message":"This model is currently experiencing high demand...","status":"UNAVAILABLE"}}
  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { code?: number; message?: string; status?: string };
        code?: number;
        message?: string;
        status?: string;
      };
      const payload = parsed.error || parsed;
      if (typeof payload.code === 'number') statusCode = payload.code;
      if (typeof payload.status === 'string' && payload.status) statusText = payload.status;
      if (typeof payload.message === 'string' && payload.message) {
        extractedMessage = payload.message;
      }
    } catch {
      // Keep rawMessage when not valid JSON
    }
  }

  const lower = `${statusText} ${extractedMessage}`.toLowerCase();
  const isNetworkTransient =
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('enotfound') ||
    lower.includes('fetch failed') ||
    lower.includes('socket hang up');
  const isDemandTransient =
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('temporarily') ||
    lower.includes('try again later') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit');

  if (statusCode === 500 && isDemandTransient) {
    statusCode = lower.includes('resource_exhausted') || lower.includes('rate limit') ? 429 : 503;
  }

  const transient =
    TRANSIENT_STATUS_CODES.has(statusCode) || isDemandTransient || isNetworkTransient;

  return {
    transient,
    statusCode,
    statusText,
    message: extractedMessage,
  };
}

export function formatFriendlyGeminiError(parsed: ParsedGeminiError): string {
  if (parsed.statusCode === 503 || parsed.statusText === 'UNAVAILABLE') {
    return (
      'The AI document extraction service is temporarily experiencing high demand (HTTP 503). ' +
      'Automatic retries and fallback models were attempted. Please wait a few seconds and retry, or enter line items manually.'
    );
  }
  if (parsed.statusCode === 429 || parsed.statusText === 'RESOURCE_EXHAUSTED') {
    return (
      'Gemini API rate/quota limit reached (HTTP 429). Please wait a moment before retrying or check your API quota in Settings > Secrets.'
    );
  }
  if (parsed.statusCode === 403 || parsed.statusText === 'PERMISSION_DENIED') {
    return (
      'Gemini API permission denied (HTTP 403). Verify GEMINI_API_KEY in Settings > Secrets.'
    );
  }
  if (parsed.statusCode === 400 && parsed.message.toLowerCase().includes('api key')) {
    return 'Gemini API key is invalid (HTTP 400). Check GEMINI_API_KEY in Settings > Secrets.';
  }
  return parsed.message;
}

export async function generateContentWithRetryAndFallback<T>(options: {
  invoke: (model: string) => Promise<T>;
  models?: readonly string[];
  maxAttemptsPerModel?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<{ result: T; modelUsed: string; attempts: number }> {
  const models = options.models?.length ? options.models : GEMINI_EXTRACTION_MODELS;
  const maxAttemptsPerModel = Math.max(1, options.maxAttemptsPerModel ?? 3);
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 800);
  const sleep =
    options.sleep ||
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let totalAttempts = 0;
  let lastParsed: ParsedGeminiError | null = null;

  for (let mIdx = 0; mIdx < models.length; mIdx += 1) {
    const model = models[mIdx];
    for (let attempt = 1; attempt <= maxAttemptsPerModel; attempt += 1) {
      totalAttempts += 1;
      try {
        const result = await options.invoke(model);
        return { result, modelUsed: model, attempts: totalAttempts };
      } catch (err) {
        const parsed = parseGeminiError(err);
        lastParsed = parsed;

        if (!parsed.transient) {
          throw new GeminiUpstreamError(
            parsed.statusCode,
            formatFriendlyGeminiError(parsed),
            parsed.statusText,
          );
        }

        const hasMoreAttemptsThisModel = attempt < maxAttemptsPerModel;
        const hasFallbackModel = mIdx < models.length - 1;
        if (hasMoreAttemptsThisModel) {
          const jitter = Math.floor(baseDelayMs * 0.2);
          const delay = baseDelayMs * Math.pow(2, attempt - 1) + jitter;
          if (delay > 0) await sleep(delay);
        } else if (hasFallbackModel && baseDelayMs > 0) {
          await sleep(Math.min(400, baseDelayMs));
        }
      }
    }
  }

  const finalParsed = lastParsed || {
    transient: true,
    statusCode: 503,
    statusText: 'UNAVAILABLE',
    message: 'Service temporarily unavailable.',
  };
  throw new GeminiUpstreamError(
    finalParsed.statusCode,
    formatFriendlyGeminiError(finalParsed),
    finalParsed.statusText,
  );
}
