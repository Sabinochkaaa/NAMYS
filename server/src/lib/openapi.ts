import type { FastifyInstance, FastifyReply, FastifyRequest, RouteShorthandOptions } from 'fastify';
import { z } from 'zod';

/**
 * Маршруты регистрируются через route(): одна и та же zod-схема валидирует запрос
 * и попадает в OpenAPI (GET /api/v1/openapi.json). Документация не расходится с кодом.
 */
type Auth = 'none' | 'reporter' | 'upload' | 'staff' | 'staff-password';
interface Def {
  method: 'GET' | 'POST' | 'DELETE';
  url: string;
  tag: string;
  summary: string;
  auth: Auth;
  body?: z.ZodType;
  multipart?: boolean;
  permission?: string;
  stepUp?: boolean;
}
const registry: Def[] = [];

export function route<B extends z.ZodType | undefined>(
  app: FastifyInstance,
  def: Def & { body?: B },
  handler: (req: FastifyRequest, reply: FastifyReply, body: B extends z.ZodType ? z.infer<B> : undefined) => unknown,
  opts: RouteShorthandOptions = {},
) {
  registry.push(def);
  app.route({
    ...opts,
    method: def.method,
    url: def.url,
    handler: async (req, reply) => {
      let body: unknown = undefined;
      if (def.body) {
        const p = def.body.safeParse(req.body);
        if (!p.success) return reply.code(400).send({ error: 'invalid', fields: p.error.issues.map((i) => i.path.join('.')).slice(0, 10) });
        body = p.data;
      }
      return handler(req, reply, body as never);
    },
  });
}

export function openapiDocument(version: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const d of registry) {
    const p = d.url.replace(/:(\w+)/g, '{$1}');
    const params = [...d.url.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    const security =
      d.auth === 'none' ? [] :
      d.auth === 'reporter' ? [{ reporterToken: [] }] :
      d.auth === 'upload' ? [{ uploadToken: [] }] :
      [{ staffSession: [] }];
    (paths[p] ??= {})[d.method.toLowerCase()] = {
      tags: [d.tag],
      summary: d.summary,
      description: [
        d.permission ? `Право: \`${d.permission}\`.` : '',
        d.stepUp ? 'Требуется повторное подтверждение (step-up) не старше 5 минут.' : '',
        d.auth === 'staff-password' ? 'Сессия после пароля, до второго фактора.' : '',
      ].filter(Boolean).join(' ') || undefined,
      parameters: params.length ? params : undefined,
      security,
      requestBody: d.body
        ? { required: true, content: { 'application/json': { schema: z.toJSONSchema(d.body, { unrepresentable: 'any' }) } } }
        : d.multipart ? { required: true, content: { 'multipart/form-data': { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } } } }
        : undefined,
      responses: {
        200: { description: 'OK' },
        400: { description: 'Ошибка валидации: { error, fields }' },
        ...(d.auth !== 'none' ? { 401: { description: 'Нет или истекла авторизация' }, 403: { description: 'Нет права' } } : {}),
        404: { description: 'Не найдено (в том числе при отсутствии прав — существование дела не раскрывается)' },
        429: { description: 'Превышен лимит попыток' },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'NAMYS API',
      version,
      description: 'Публичный API заявителя и API сотрудников. Тела обращений, сообщений и заметок передаются только в зашифрованном виде (base64).',
    },
    servers: [{ url: '/' }],
    components: {
      securitySchemes: {
        reporterToken: { type: 'http', scheme: 'bearer', description: 'Токен заявителя (30 минут), выдаётся по коду и секретной фразе' },
        uploadToken: { type: 'apiKey', in: 'header', name: 'x-upload-token' },
        staffSession: { type: 'apiKey', in: 'cookie', name: 'namys_staff', description: 'HttpOnly, SameSite=Strict, плюс заголовок x-namys: 1 на изменяющих запросах' },
      },
    },
    paths,
  };
}
