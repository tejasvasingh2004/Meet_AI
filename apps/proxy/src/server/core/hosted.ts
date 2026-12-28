import type { HostedModel } from '../config.js';
import { ProxyError, isProxyError } from './errors.js';
import type { ChatClient, OllamaChatChunk, OllamaChatRequest, OllamaMessage } from './ollama.js';
import { isRecord } from '../util/json.js';

/**
 * One hosted model behind the interface the local Ollama has, for a machine
 * without a GPU. It speaks the OpenAI chat-completions shape, so any provider
 * that does can be configured (`UPSTREAMS`); nothing here runs without it.
 *
 * Requests arrive in Ollama's shape and leave in OpenAI's:
 *  - `think` becomes `reasoning_effort`, in the words the provider uses for it;
 *  - `format` becomes `response_format`. The answer is validated afterwards
 *    like any other, so a provider that treats a schema as a hint is fine;
 *  - `num_ctx`, `num_gpu` and `keep_alive` are about a model in our own memory
 *    and are dropped.
 */
export class HostedClient implements ChatClient {
  constructor(
    private readonly upstream: HostedModel,
    private readonly timeoutMs: number,
  ) {}

  async chat(req: OllamaChatRequest, signal?: AbortSignal): Promise<OllamaChatChunk> {
    const { baseUrl, model, apiKey } = this.upstream;
    const timeout = AbortSignal.timeout(this.timeoutMs);
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(toHostedRequest(this.upstream, req)),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      const body = await res.text();
      if (!res.ok) throw refusal(this.upstream, res, body);
      return toChunk(model, body);
    } catch (err) {
      if (isProxyError(err)) throw err;
      if (signal?.aborted) throw new ProxyError(499, 'client_closed_request', 'Client closed the request');
      if (timeout.aborted) throw new ProxyError(504, 'upstream_timeout', `${model} did not respond in time`);
      throw new ProxyError(503, 'upstream_unavailable', `${model} is unreachable`);
    }
  }

  /** The answer in one piece: the caller's stream stays valid, it just has a single delta. */
  async *chatStream(req: OllamaChatRequest, signal?: AbortSignal): AsyncIterable<OllamaChatChunk> {
    yield await this.chat(req, signal);
  }
}

// ---------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------

function toHostedRequest({ model, baseUrl, effort }: HostedModel, req: OllamaChatRequest): Record<string, unknown> {
  const { num_predict, temperature, top_p, seed, stop } = req.options ?? {};
  // Providers refuse a schema next to tools, or ignore one of the two. A forced
  // call has `tool_choice` to say it directly; for the rest the check at the end
  // is what holds the answer to its schema.
  const tools = req.tools?.length ? { tools: req.tools, tool_choice: req.tool_choice ?? 'auto' } : undefined;
  return dropUndefined({
    model,
    messages: toHostedMessages(req.messages, isGoogle(baseUrl)),
    max_tokens: num_predict,
    temperature,
    top_p,
    seed,
    stop,
    reasoning_effort: req.think ? effort?.thinking : effort?.fast,
    ...(tools ?? { response_format: responseFormat(req.format) }),
  });
}

function responseFormat(format: OllamaChatRequest['format']): Record<string, unknown> | undefined {
  if (format === undefined) return undefined;
  if (format === 'json') return { type: 'json_object' };
  const { $schema: _, ...schema } = format;
  return { type: 'json_schema', json_schema: { name: 'response', schema } };
}

const dropUndefined = (fields: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

const isGoogle = (baseUrl: string): boolean => new URL(baseUrl).hostname.endsWith('.googleapis.com');

/**
 * Gemini signs its function calls and refuses a follow-up turn whose calls come
 * back unsigned. The proxy's wire format has no place for a signature, so calls
 * go back with the value Google documents for conversations it did not sign.
 */
const UNSIGNED = { google: { thought_signature: 'skip_thought_signature_validator' } };

/**
 * Ollama matches tool results to calls by position; OpenAI's shape does it by
 * id, and wants exactly one result per call. The ids only have to agree within
 * one request, so they are made up here: nine letters and digits, which is the
 * strictest rule any provider has for them.
 *
 * A call without a result is the proxy's own retry, where a user turn says what
 * was wrong with it. That text becomes the result.
 */
export function toHostedMessages(messages: OllamaMessage[], google = false): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  let ids = 0;
  let unanswered: string[] = [];
  for (const m of messages) {
    if (m.role === 'tool') {
      const id = unanswered.shift();
      if (id) out.push({ role: 'tool', tool_call_id: id, content: m.content });
      continue;
    }
    if (unanswered.length) {
      const content = m.role === 'user' ? m.content : 'This call was not run.';
      out.push(...unanswered.map((id) => ({ role: 'tool', tool_call_id: id, content })));
      unanswered = [];
      if (m.role === 'user') continue;
    }
    if (!m.tool_calls?.length) {
      out.push({ role: m.role, content: m.content });
      continue;
    }
    const calls = m.tool_calls.map((call) => ({
      id: `call${String(++ids).padStart(5, '0')}`,
      type: 'function',
      function: { name: call.function.name, arguments: argumentText(call.function.arguments) },
      ...(google ? { extra_content: UNSIGNED } : {}),
    }));
    unanswered = calls.map((call) => call.id);
    out.push({ role: 'assistant', content: m.content || null, tool_calls: calls });
  }
  return out;
}

/** Arguments as JSON text. What the model wrote may not be JSON, and a provider would refuse the whole request over it. */
function argumentText(args: Record<string, unknown> | string): string {
  if (typeof args !== 'string') return JSON.stringify(args);
  try {
    JSON.parse(args);
    return args;
  } catch {
    return '{}';
  }
}

// ---------------------------------------------------------------------------
// Response
// ---------------------------------------------------------------------------

/** The parts of a chat completion that are read. Everything is optional: this is another company's server. */
interface HostedCompletion {
  choices?: {
    message?: {
      content?: string | { type?: string; text?: string }[] | null;
      reasoning_content?: string | null;
      reasoning?: string | null;
      tool_calls?: { function?: { name?: string; arguments?: string } }[] | null;
    };
    finish_reason?: string | null;
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

function toChunk(model: string, body: string): OllamaChatChunk {
  let completion: HostedCompletion | undefined;
  try {
    completion = JSON.parse(body) as HostedCompletion;
  } catch {
    // Handled below, together with an answer that has no choices.
  }
  const choice = completion?.choices?.[0];
  if (!choice?.message) throw new ProxyError(502, 'upstream_error', `${model} sent a reply that is not a completion`);

  const { content, reasoning_content, reasoning, tool_calls } = choice.message;
  const thinking = reasoning_content ?? reasoning;
  const calls = (tool_calls ?? []).flatMap(({ function: fn }) =>
    fn?.name ? [{ function: { name: fn.name, arguments: fn.arguments || '{}' } }] : [],
  );
  return {
    model,
    message: {
      role: 'assistant',
      content: typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? '').join(''),
      ...(typeof thinking === 'string' ? { thinking } : {}),
      ...(calls.length ? { tool_calls: calls } : {}),
    },
    done: true,
    done_reason: choice.finish_reason === 'length' ? 'length' : 'stop',
    prompt_eval_count: completion?.usage?.prompt_tokens ?? 0,
    eval_count: completion?.usage?.completion_tokens ?? 0,
  };
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

const REASON_MAX_CHARS = 300;

/**
 * What the caller is told names the model and the status, no more: a provider's
 * own message can carry account ids, and whoever reads the error may be a
 * stranger. It goes into `details.reason`, for the log (see `FallbackClient`).
 */
function refusal({ model, apiKey }: HostedModel, res: Response, body: string): ProxyError {
  const reason = providerMessage(body).replaceAll(apiKey, '[key]').slice(0, REASON_MAX_CHARS);
  const details = { status: res.status, reason };
  if (res.status === 429) {
    const seconds = Math.ceil(Number(res.headers.get('retry-after')));
    const headers: Record<string, string> = seconds > 0 ? { 'retry-after': String(seconds) } : {};
    return new ProxyError(429, 'rate_limited', `${model} is over its rate limit`, 'rate_limit_error', details, headers);
  }
  const code = res.status >= 500 ? 'upstream_error' : 'upstream_refused';
  return new ProxyError(502, code, `${model} answered with HTTP ${res.status}`, 'upstream_error', details);
}

/** `{error: {message}}` as OpenAI sends it, the same inside an array (Gemini), or a bare `{message}` (Mistral). */
function providerMessage(body: string): string {
  try {
    const parsed: unknown = JSON.parse(body);
    const first: unknown = Array.isArray(parsed) ? parsed[0] : parsed;
    const error = isRecord(first) && isRecord(first['error']) ? first['error'] : first;
    if (isRecord(error) && typeof error['message'] === 'string') return error['message'];
  } catch {
    // Not JSON: an HTML error page, most likely.
  }
  return body;
}
