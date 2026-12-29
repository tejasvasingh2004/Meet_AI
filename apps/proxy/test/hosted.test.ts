/**
 * Hosted models, against providers scripted here: what they are sent, what the
 * caller gets back, and who is asked when one of them fails. Each request goes
 * through the whole app, because the point is that a caller cannot tell the
 * difference, apart from the model's name.
 */

import { afterEach, describe, expect, test } from 'bun:test';
import type { AddressInfo } from 'node:net';
import { QwenProxyClient, type QwenProxyError } from '../src/client/index.js';
import { createApp } from '../src/server/app.js';
import { loadConfig, servedModels, type HostedModel } from '../src/server/config.js';
import { FallbackClient } from '../src/server/core/fallback.js';
import { HostedClient, toHostedMessages } from '../src/server/core/hosted.js';
import { createLogger } from '../src/server/util/logger.js';

const KEY = 'sk-very-secret';
const open: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of open.splice(0)) await close();
});

type Reply = Record<string, unknown> | { status: number; body: unknown; headers?: Record<string, string> };
type Sent = { headers: Headers; body: any };

/** An OpenAI-compatible server that gives these replies in order, and the last one from then on. */
function provider(...replies: Reply[]) {
  const sent: Sent[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      sent.push({ headers: req.headers, body: await req.json() });
      const reply = replies[Math.min(sent.length, replies.length) - 1]!;
      return 'status' in reply
        ? Response.json(reply['body'], { status: reply['status'] as number, headers: reply['headers'] as HeadersInit })
        : Response.json(reply);
    },
  });
  open.push(() => server.stop(true));
  return { url: `http://127.0.0.1:${server.port}/v1`, sent };
}

const says = (message: Record<string, unknown>, finish_reason = 'stop') => ({
  choices: [{ message: { role: 'assistant', content: null, ...message }, finish_reason }],
  usage: { prompt_tokens: 11, completion_tokens: 7 },
});
const calls = (name: string, args: unknown) =>
  says(
    { tool_calls: [{ id: 'theirs', type: 'function', function: { name, arguments: JSON.stringify(args) } }] },
    'tool_calls',
  );
const refuses = (status: number, message: string, headers?: Record<string, string>) => ({
  status,
  body: { error: { message } },
  ...(headers ? { headers } : {}),
});

/** The proxy with these providers as `model-1`, `model-2`, …, and a client for it. */
async function proxyOver(urls: string[], { maxWaitMs = 0, effort = '' } = {}) {
  const config = loadConfig({
    UPSTREAMS: urls.map((url, i) => `${url}|model-${i + 1}|THE_KEY${effort}`).join(','),
    THE_KEY: KEY,
  });
  const log = createLogger('fatal', 'json');
  const fallback = new FallbackClient(
    config.UPSTREAMS.map((u) => ({
      model: (u as HostedModel).model,
      client: new HostedClient(u as HostedModel, 5000),
    })),
    log,
    maxWaitMs,
  );
  const { app } = createApp({ config, client: fallback, fallback, log });
  const server = app.listen(0);
  open.push(() => server.close());
  await new Promise((ready) => server.once('listening', ready));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { baseUrl, client: new QwenProxyClient({ baseUrl }) };
}

async function failure(promise: Promise<unknown>): Promise<QwenProxyError> {
  try {
    await promise;
  } catch (err) {
    return err as QwenProxyError;
  }
  throw new Error('expected a failure');
}

const QUESTION = [{ role: 'user' as const, content: 'What will it cost?' }];
const SCHEMA = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  type: 'object',
  properties: { price: { type: 'number' } },
  required: ['price'],
};
const LOOKUP = {
  type: 'function' as const,
  function: {
    name: 'lookup',
    description: 'Looks something up.',
    parameters: { type: 'object', properties: { term: { type: 'string' } }, required: ['term'] },
  },
};

describe('UPSTREAMS', () => {
  test('is the local Ollama unless it says otherwise', () => {
    const config = loadConfig({});
    expect(config.UPSTREAMS).toEqual(['ollama']);
    expect(servedModels(config)).toEqual(['qwen3.5:4b']);
  });

  test('is a list in order of preference, with each key read from the variable it names', () => {
    const config = loadConfig({
      UPSTREAMS: 'ollama, https://api.example.com/v1/|vendor/model|EXAMPLE_KEY|low/high',
      EXAMPLE_KEY: KEY,
    });
    expect(servedModels(config)).toEqual(['qwen3.5:4b', 'vendor/model']);
    expect(config.UPSTREAMS[1]).toEqual({
      baseUrl: 'https://api.example.com/v1',
      model: 'vendor/model',
      apiKey: KEY,
      effort: { fast: 'low', thinking: 'high' },
    });
  });

  test.each([
    'https://api.example.com/v1|m',
    'api.example.com|m|EXAMPLE_KEY',
    'https://api.example.com/v1|m|MISSING_KEY',
    'https://api.example.com/v1|m|EXAMPLE_KEY|low',
  ])('does not start with %s', (UPSTREAMS) => {
    expect(() => loadConfig({ UPSTREAMS, EXAMPLE_KEY: KEY })).toThrow();
  });
});

describe('a hosted model', () => {
  test('is asked in its own terms and named as the one that answered', async () => {
    const { url, sent } = provider(says({ content: '{"price": 25}', reasoning: 'It was said twice.' }));
    const { client } = await proxyOver([url], { effort: '|low/high' });
    const { value, completion } = await client.extract(QUESTION, SCHEMA, { mode: 'thinking', max_tokens: 900 });

    expect(value).toEqual({ price: 25 });
    expect(completion.model).toBe('model-1');
    expect(completion.choices[0]!.message.reasoning_content).toBe('It was said twice.');
    expect(completion.usage).toMatchObject({ prompt_tokens: 11, completion_tokens: 7 });

    expect(sent[0]!.headers.get('authorization')).toBe(`Bearer ${KEY}`);
    const { $schema: _, ...schema } = SCHEMA;
    expect(sent[0]!.body).toEqual({
      model: 'model-1',
      messages: QUESTION,
      max_tokens: 900,
      temperature: 0,
      reasoning_effort: 'high',
      response_format: { type: 'json_schema', json_schema: { name: 'response', schema } },
    });
  });

  test('may forget its last bracket, but an answer that was cut off is not taken for a whole one', async () => {
    const forgetful = provider(says({ content: '{"price": 25' }));
    const { value } = await (await proxyOver([forgetful.url])).client.extract(QUESTION, SCHEMA);
    expect(value).toEqual({ price: 25 });
    expect(forgetful.sent).toHaveLength(1);

    const cutOff = provider(says({ content: '{"price": 25' }, 'length'));
    const { code } = await failure((await proxyOver([cutOff.url])).client.extract(QUESTION, SCHEMA));
    expect(code).toBe('structured_output_invalid');
    expect(cutOff.sent).toHaveLength(2);
  });

  test('is not sent an effort nobody configured', async () => {
    const { url, sent } = provider(says({ content: 'About 25 Euro.' }));
    const { client } = await proxyOver([url]);
    await client.chat({ messages: QUESTION, mode: 'fast' });
    expect(sent[0]!.body).not.toHaveProperty('reasoning_effort');
  });

  test('can use tools over several turns', async () => {
    const { url, sent } = provider(calls('lookup', { term: 'price' }), says({ content: 'It costs 25 Euro.' }));
    const { client } = await proxyOver([url]);
    const { completion } = await client.runTools(QUESTION, [LOOKUP], { lookup: async () => ({ price: 25 }) });

    expect(completion.choices[0]!.message.content).toBe('It costs 25 Euro.');
    expect(sent[0]!.body.tool_choice).toBe('auto');
    const [, call, result] = sent[1]!.body.messages;
    expect(call.tool_calls[0].function).toEqual({ name: 'lookup', arguments: '{"term":"price"}' });
    expect(result).toEqual({ role: 'tool', tool_call_id: call.tool_calls[0].id, content: '{"price":25}' });
  });

  test('is told directly when the caller forces a call', async () => {
    const { url, sent } = provider(calls('lookup', { term: 'price' }));
    const { client } = await proxyOver([url]);
    const completion = await client.chat({ messages: QUESTION, tools: [LOOKUP], tool_choice: 'required' });
    expect(completion.choices[0]!.message.tool_calls).toHaveLength(1);
    expect(sent[0]!.body.tool_choice).toBe('required');
    expect(sent[0]!.body).not.toHaveProperty('response_format');
  });

  test('is told what was wrong with a call as the result of that call', async () => {
    const { url, sent } = provider(calls('lookup', { word: 'price' }), calls('lookup', { term: 'price' }));
    const { client } = await proxyOver([url]);
    const completion = await client.chat({ messages: QUESTION, tools: [LOOKUP] });
    expect(completion.meetiq.retries).toBe(1);
    const messages = sent[1]!.body.messages;
    expect(messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'tool']);
    expect(messages[2].content).toContain("must have required property 'term'");
  });

  test('streams its answer in one piece, under its own name', async () => {
    const { url } = provider(refuses(500, 'down'), says({ content: 'never' }));
    const second = provider(says({ content: 'About 25 Euro.' }));
    const { client } = await proxyOver([url, second.url]);
    const chunks = [];
    for await (const chunk of client.stream({ messages: QUESTION })) chunks.push(chunk);
    expect(chunks.map((c) => c.choices[0]!.delta.content ?? '').join('')).toBe('About 25 Euro.');
    expect(chunks.at(-1)!.model).toBe('model-2');
  });
});

describe('messages for a hosted model', () => {
  const round = (term: string) => [
    { role: 'assistant' as const, content: '', tool_calls: [{ function: { name: 'lookup', arguments: { term } } }] },
    { role: 'tool' as const, content: `about ${term}` },
  ];

  test('pair every result with its call, by ids every provider accepts', () => {
    const [, a, resultA, b, resultB] = toHostedMessages([
      { role: 'user', content: 'hi' },
      ...round('x'),
      ...round('y'),
    ]) as any[];
    expect([resultA.tool_call_id, resultB.tool_call_id]).toEqual([a.tool_calls[0].id, b.tool_calls[0].id]);
    expect(a.tool_calls[0].id).not.toBe(b.tool_calls[0].id);
    expect(a.tool_calls[0].id).toMatch(/^[a-zA-Z0-9]{9}$/);
  });

  test('carry a signature on calls only for the provider that wants one', () => {
    const signature = (google: boolean) => (toHostedMessages(round('x'), google)[0] as any).tool_calls[0].extra_content;
    expect(signature(true).google.thought_signature).toBeString();
    expect(signature(false)).toBeUndefined();
  });

  test('replace arguments that are not JSON, which would sink the whole request', () => {
    const call = { function: { name: 'lookup', arguments: '{"term": ' } };
    const [message] = toHostedMessages([{ role: 'assistant', content: '', tool_calls: [call] }]) as any[];
    expect(message.tool_calls[0].function.arguments).toBe('{}');
  });
});

describe('when a model fails', () => {
  test('the next one answers, and the first is left alone for a while', async () => {
    const first = provider(refuses(429, 'slow down', { 'retry-after': '30' }));
    const second = provider(says({ content: 'About 25 Euro.' }));
    const { client, baseUrl } = await proxyOver([first.url, second.url]);

    for (let i = 0; i < 2; i++) expect((await client.chat({ messages: QUESTION })).model).toBe('model-2');
    expect([first.sent.length, second.sent.length]).toEqual([1, 2]);

    const health = await (await fetch(`${baseUrl}/health`)).json();
    expect(health).toMatchObject({
      status: 'ok',
      ollama: { reachable: false },
      upstreams: [
        { model: 'model-1', available: false },
        { model: 'model-2', available: true },
      ],
    });
  });

  test('a request it will not take goes to the next one, but it stays available for others', async () => {
    const first = provider(refuses(400, 'unsupported parameter'), says({ content: 'From the first.' }));
    const second = provider(says({ content: 'From the second.' }));
    const { client } = await proxyOver([first.url, second.url]);
    expect((await client.chat({ messages: QUESTION })).model).toBe('model-2');
    expect((await client.chat({ messages: QUESTION })).model).toBe('model-1');
  });

  test('a short rate limit is waited out when nobody else can answer', async () => {
    const { url, sent } = provider(
      refuses(429, 'slow down', { 'retry-after': '1' }),
      says({ content: 'About 25 Euro.' }),
    );
    const { client } = await proxyOver([url], { maxWaitMs: 3000 });
    expect((await client.chat({ messages: QUESTION })).choices[0]!.message.content).toBe('About 25 Euro.');
    expect(sent).toHaveLength(2);
  });

  test('a long one is reported at once, with the time to come back', async () => {
    const limited = provider(refuses(429, 'daily limit', { 'retry-after': '3600' }));
    const broken = provider(refuses(400, 'no'));
    const { client } = await proxyOver([limited.url, broken.url], { maxWaitMs: 3000 });
    const error = await failure(client.chat({ messages: QUESTION }));
    expect(error).toMatchObject({ status: 429, code: 'rate_limited', retryAfterSeconds: 3600 });
  });

  test('the caller is not shown what the provider said', async () => {
    const { url } = provider(refuses(401, `Incorrect key ${KEY} for organization org_123`));
    const { client } = await proxyOver([url]);
    const error = await failure(client.chat({ messages: QUESTION }));
    expect(error).toMatchObject({ status: 502, code: 'upstream_refused', message: 'model-1 answered with HTTP 401' });
    expect(JSON.stringify(error)).not.toMatch(/secret|org_123/);
  });

  test('a caller who leaves is not kept waiting for', async () => {
    const { url } = provider(refuses(429, 'slow down', { 'retry-after': '2' }));
    const fallback = new FallbackClient(
      [{ model: 'm', client: new HostedClient({ baseUrl: url, model: 'm', apiKey: KEY }, 5000) }],
      createLogger('fatal', 'json'),
      5000,
    );
    const started = Date.now();
    const error = await failure(fallback.chat({ model: '', messages: [], stream: false }, AbortSignal.timeout(100)));
    expect(error.code).toBe('client_closed_request');
    expect(Date.now() - started).toBeLessThan(1500);
  });
});
