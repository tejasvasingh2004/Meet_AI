import { setTimeout as sleep } from 'node:timers/promises';
import { ProxyError, isProxyError } from './errors.js';
import type { ChatClient, OllamaChatChunk, OllamaChatRequest } from './ollama.js';
import type { Logger } from '../util/logger.js';

/** Somebody who can answer, and the model they answer with. */
export interface Answerer {
  model: string;
  client: ChatClient;
}

/** A limit per minute is the usual reason for a refusal, so a minute is as long as it is worth waiting. */
const MAX_WAIT_MS = 60_000;

const REST_AFTER_RATE_LIMIT_MS = 20_000;
const REST_AFTER_FAILURE_MS = 5_000;
/** A missing model, a bad key or an empty account does not mend itself. */
const REST_AFTER_REJECTED_ACCOUNT_MS = 600_000;
const ACCOUNT_STATUSES = new Set([401, 402, 403, 404]);

/**
 * Several models behind one client. A request goes to the first that is not
 * resting; one that fails rests for a while, so the requests after this one do
 * not wait for it again, and the next in line is asked. When all are resting
 * the request waits for the first to come back, if that is soon.
 *
 * The answer says which model gave it: they differ, and what one produced must
 * not be passed off as another's.
 */
export class FallbackClient implements ChatClient {
  private readonly line: (Answerer & { restingUntil: number })[];

  constructor(
    answerers: Answerer[],
    private readonly log: Logger,
    private readonly maxWaitMs = MAX_WAIT_MS,
  ) {
    this.line = answerers.map((a) => ({ ...a, restingUntil: 0 }));
  }

  status(): { model: string; available: boolean }[] {
    return this.line.map(({ model, restingUntil }) => ({ model, available: restingUntil <= Date.now() }));
  }

  chat(req: OllamaChatRequest, signal?: AbortSignal): Promise<OllamaChatChunk> {
    return this.ask((client) => client.chat(req, signal), signal);
  }

  /** The first chunk settles who answers: after it the caller has read part of an answer nobody else can finish. */
  async *chatStream(req: OllamaChatRequest, signal?: AbortSignal): AsyncIterable<OllamaChatChunk> {
    const { first, chunks } = await this.ask(async (client) => {
      const iterator = client.chatStream(req, signal)[Symbol.asyncIterator]();
      return { first: await iterator.next(), chunks: iterator };
    }, signal);
    try {
      for (let next = first; !next.done; next = await chunks.next()) yield next.value;
    } finally {
      await chunks.return?.();
    }
  }

  private async ask<T>(use: (client: ChatClient) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const giveUpAt = Date.now() + this.maxWaitMs;
    let candidates = this.line;
    let failure: ProxyError | undefined;
    for (;;) {
      const next = candidates.find((a) => a.restingUntil <= Date.now());
      if (next) {
        try {
          return await use(next.client);
        } catch (err) {
          if (!isProxyError(err) || signal?.aborted) throw err;
          const restMs = restAfter(err);
          next.restingUntil = Date.now() + restMs;
          this.log.warn({ model: next.model, code: err.code, details: err.details, rest_ms: restMs }, 'model failed');
          // The same request would be refused again. Others may still take it.
          if (err.code === 'upstream_refused') candidates = candidates.filter((a) => a !== next);
          // A rate limit passes, so of several failures it is the one worth reporting.
          if (failure?.code !== 'rate_limited') failure = err;
          continue;
        }
      }
      const wakesAt = Math.min(...candidates.map((a) => a.restingUntil));
      if (wakesAt > giveUpAt) throw forCaller(failure ?? allResting(wakesAt));
      await sleep(Math.max(0, wakesAt - Date.now()), undefined, signal ? { signal } : {}).catch(() => {
        throw new ProxyError(499, 'client_closed_request', 'Client closed the request');
      });
    }
  }
}

function restAfter(err: ProxyError): number {
  if (err.code === 'rate_limited') {
    const seconds = Number(err.headers['retry-after']);
    return seconds > 0 ? seconds * 1000 : REST_AFTER_RATE_LIMIT_MS;
  }
  if (err.code !== 'upstream_refused') return REST_AFTER_FAILURE_MS;
  const { status } = err.details as { status: number };
  // Any other refusal is about this one request.
  return ACCOUNT_STATUSES.has(status) ? REST_AFTER_REJECTED_ACCOUNT_MS : 0;
}

/** Without the provider's own words, which are in the log: they can name the account. */
const forCaller = (err: ProxyError): ProxyError =>
  new ProxyError(err.status, err.code, err.message, err.type, undefined, err.headers);

function allResting(wakesAt: number): ProxyError {
  const seconds = Math.ceil((wakesAt - Date.now()) / 1000);
  return new ProxyError(503, 'upstream_unavailable', 'No model is available right now', undefined, undefined, {
    'retry-after': String(seconds),
  });
}
