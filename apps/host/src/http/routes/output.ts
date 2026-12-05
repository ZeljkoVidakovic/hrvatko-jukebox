import { outputModeSchema, outputSelectSchema } from '@hrvatko-jukebox/shared';
import type { FastifyInstance } from 'fastify';
import type { HostContext } from '../../context.js';

export function registerOutputRoutes(app: FastifyInstance, ctx: HostContext): void {
  app.get('/api/outputs', { config: { auth: 'user' } }, async () => ctx.output.view());

  app.put('/api/admin/outputs', { config: { auth: 'admin' } }, async (request) => {
    const body = outputSelectSchema.parse(request.body);
    await ctx.output.select(body.name);
    return ctx.output.view();
  });

  app.put('/api/admin/output-mode', { config: { auth: 'admin' } }, async (request) => {
    const body = outputModeSchema.parse(request.body);
    await ctx.output.setMode(body.mode);
    return ctx.output.view();
  });

  app.post('/api/admin/outputs/refresh', { config: { auth: 'admin' } }, async () => {
    await ctx.output.refresh();
    return ctx.output.view();
  });

  app.post('/api/admin/outputs/test', { config: { auth: 'admin' } }, async () => {
    await ctx.output.testTone();
    return { ok: true };
  });
}
