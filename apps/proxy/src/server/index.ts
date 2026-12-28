import { existsSync } from 'node:fs';
import { createApp } from './app.js';
import { loadConfig, servedModels } from './config.js';
import { FallbackClient } from './core/fallback.js';
import { HostedClient } from './core/hosted.js';
import { startKeepAwake } from './core/keepawake.js';
import { HttpOllamaClient } from './core/ollama.js';
import { OllamaSupervisor, preloadModel } from './core/supervisor.js';
import { createLogger } from './util/logger.js';

// Bun loads .env itself; under Node we do it here. Existing environment values win.
if (typeof process.loadEnvFile === 'function' && existsSync('.env')) process.loadEnvFile('.env');

const config = loadConfig();
const log = createLogger(config.LOG_LEVEL, config.LOG_FORMAT);
const usesOllama = config.UPSTREAMS.includes('ollama');
const ollama = new HttpOllamaClient(config.OLLAMA_BASE_URL, config.UPSTREAM_TIMEOUT_MS);
const supervisor = usesOllama && config.OLLAMA_MANAGED ? new OllamaSupervisor(config, ollama, log) : undefined;
/** Ollama on its own, the default, is asked directly. */
const fallback =
  usesOllama && config.UPSTREAMS.length === 1
    ? undefined
    : new FallbackClient(
        config.UPSTREAMS.map((upstream) =>
          upstream === 'ollama'
            ? { model: config.MODEL, client: ollama }
            : { model: upstream.model, client: new HostedClient(upstream, config.UPSTREAM_TIMEOUT_MS) },
        ),
        log,
      );

const SHUTDOWN_GRACE_MS = 15_000;

async function startOllama(): Promise<void> {
  if (supervisor) await supervisor.start();
  else log.info({ url: config.OLLAMA_BASE_URL }, 'OLLAMA_MANAGED=false; using external Ollama');
  if (config.OLLAMA_PRELOAD) await preloadModel(ollama, config, log);
}

async function main(): Promise<void> {
  if (usesOllama) {
    await startOllama().catch((err: unknown) => {
      if (!fallback) throw err;
      log.warn({ err }, 'Ollama is not available; the hosted models answer until it is');
    });
  }

  const { app, ctx } = createApp({
    config,
    client: fallback ?? ollama,
    log,
    ...(usesOllama ? { ollama } : {}),
    ...(fallback ? { fallback } : {}),
    ...(supervisor ? { supervisor } : {}),
  });
  const stopKeepAwake = usesOllama ? startKeepAwake(ollama, config, ctx.queue, log) : () => undefined;
  const server = app.listen(config.PORT, () => {
    log.info(
      {
        port: config.PORT,
        model: servedModels(config).join(', '),
        mode: config.DEFAULT_MODE,
        ...(usesOllama ? { num_ctx: config.NUM_CTX, num_gpu: config.NUM_GPU } : {}),
      },
      'qwen-proxy listening',
    );
  });

  const shutdown = (signal: string) => {
    log.info({ signal }, 'shutting down');
    const force = setTimeout(() => process.exit(1), SHUTDOWN_GRACE_MS).unref();
    stopKeepAwake();
    server.close(async () => {
      await supervisor?.stop();
      clearTimeout(force);
      process.exit(0);
    });
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch(async (err) => {
  log.fatal({ err }, 'startup failed');
  await supervisor?.stop();
  process.exit(1);
});
