import { Router } from 'express';
import type { AppContext } from '../app.js';
import { servedModels } from '../config.js';
import { asyncHandler } from '../middleware.js';
import type { Health } from '../../shared/types.js';

const PROBE_TIMEOUT_MS = 2000;

export function healthRouter(ctx: AppContext): Router {
  const { ollama, fallback, config, queue, supervisor } = ctx;
  const router = Router();

  router.get(
    '/health',
    asyncHandler(async (_req, res) => {
      const [version, running] = await Promise.allSettled([
        ollama?.version(AbortSignal.timeout(PROBE_TIMEOUT_MS)),
        ollama?.ps(AbortSignal.timeout(PROBE_TIMEOUT_MS)),
      ]);
      const ollamaVersion = (version.status === 'fulfilled' && version.value) || null;
      const models = (running.status === 'fulfilled' && running.value) || [];
      const loaded = models.find((m) => m.name === config.MODEL || m.model === config.MODEL);
      const upstreams = fallback?.status();
      const ok = upstreams ? upstreams.some((u) => u.available) : ollamaVersion !== null;

      const health: Health = {
        status: ok ? 'ok' : 'degraded',
        ollama: {
          reachable: ollamaVersion !== null,
          version: ollamaVersion,
          managed: supervisor ? !supervisor.external : false,
          pid: supervisor?.managedPid ?? null,
        },
        model: {
          name: servedModels(config)[0] ?? config.MODEL,
          // A hosted model is always in somebody's memory.
          loaded: !ollama || Boolean(loaded),
          size_vram: loaded?.size_vram ?? null,
          context_length: loaded?.context_length ?? null,
        },
        queue: { waiting: queue.waiting, running: queue.running, concurrency: config.MAX_PARALLEL },
        ...(upstreams ? { upstreams } : {}),
      };
      res.status(ok ? 200 : 503).json(health);
    }),
  );
  return router;
}
