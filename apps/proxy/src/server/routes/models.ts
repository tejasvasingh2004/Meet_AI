import { Router } from 'express';
import type { AppContext } from '../app.js';

export function modelsRouter(ctx: AppContext): Router {
  const router = Router();
  const models = ctx.config.UPSTREAMS.map((upstream) => ({
    id: upstream === 'ollama' ? ctx.config.MODEL : upstream.model,
    object: 'model' as const,
    created: ctx.startedAt,
    owned_by: upstream === 'ollama' ? 'ollama' : new URL(upstream.baseUrl).hostname,
  }));

  router.get('/models', (_req, res) => {
    res.json({ object: 'list', data: models });
  });
  // Ids like `vendor/model` have a slash in them, sent as it is or encoded.
  router.get('/models/*', (req, res, next) => {
    const model = models.find((m) => m.id === (req.params as Record<string, string>)['0']);
    if (model) res.json(model);
    else next();
  });
  return router;
}
