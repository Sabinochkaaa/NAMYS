import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { route } from '../lib/openapi.js';
import { clientKey, hit } from '../lib/ratelimit.js';
import { V1 } from './common.js';

/*
 * NAMYS RELIEF — серверный прокси для генерации изображения вымышленного персонажа.
 * Изолирован от модулей обращений: не читает и не пишет БД, ничего не сохраняет, не логирует описания.
 * Ключ провайдера хранится только в окружении сервера (RELIEF_AI_KEY), в браузер не попадает.
 * Совместим с OpenAI Images API (POST /v1/images/generations); другой провайдер — через RELIEF_AI_URL.
 * Если ключ не задан, эндпоинт честно отвечает 503 not_configured, а интерфейс показывает демо-режим.
 */
const AI_URL = process.env.RELIEF_AI_URL ?? 'https://api.openai.com/v1/images/generations';
const AI_KEY = process.env.RELIEF_AI_KEY;
const AI_MODEL = process.env.RELIEF_AI_MODEL ?? 'gpt-image-1';

// признаки попытки изобразить реального человека или должностное лицо
const REAL_ROLE = /(фото|photo|реальн|real person|celebrity|знаменит|президент|премьер|министр|аким|депутат|судья|прокурор|полицейск|начальник|чиновник|руководител|директор|minister|president|senator|judge|politician|officer|ceo)/iu;
// «Имя Фамилия» с типичными окончаниями фамилий (рус./каз.) — регистр важен, поэтому без флага i
const REAL_NAME = /\p{Lu}\p{Ll}+\s+\p{Lu}\p{Ll}+(ов|ев|ёв|ин|ова|ева|ина|ский|ская|ұлы|қызы|uly|kyzy)(?!\p{L})/u;
const looksReal = (t: string) => REAL_ROLE.test(t) || REAL_NAME.test(t);

const STYLES: Record<string, string> = {
  soft: 'soft plush 3D toy render, pastel colors, studio lighting',
  clay: 'claymation style 3D figure, matte clay texture, warm light',
  toon: 'clean cartoon 3D character, cel-shaded, bright colors',
};

export async function reliefRoutes(app: FastifyInstance) {
  route(app, { method: 'GET', url: `${V1}/relief/ai`, tag: 'Relief (игра)', summary: 'Подключена ли генерация изображений', auth: 'none' }, async () => ({
    enabled: Boolean(AI_KEY), provider: AI_KEY ? new URL(AI_URL).hostname : null,
  }));

  const GenIn = z.object({
    description: z.string().min(3).max(400),
    style: z.enum(['soft', 'clay', 'toon']),
    consent: z.literal(true),
  });
  route(app, { method: 'POST', url: `${V1}/relief/generate`, tag: 'Relief (игра)', summary: 'Сгенерировать изображение вымышленного персонажа (ничего не сохраняется)', auth: 'none', body: GenIn },
    async (req, reply, b) => {
      if (looksReal(b.description)) return reply.code(422).send({ error: 'real_person' });
      if (!AI_KEY) return reply.code(503).send({ error: 'not_configured' });
      if (!hit(clientKey(req.ip, 'relief'), 10, 3600_000)) return reply.code(429).send({ error: 'rate_limited' });
      const prompt = `Original fictional cartoon character for a stress-relief game, full body, front view, friendly, cute chibi proportions, `
        + `${STYLES[b.style]}, plain light background, no text, no logos. It must not resemble any real person, celebrity, `
        + `official or existing copyrighted character. Description: ${b.description.replace(/\s+/g, ' ').slice(0, 400)}`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 90_000);
      try {
        const res = await fetch(AI_URL, {
          method: 'POST',
          signal: ctrl.signal,
          headers: { authorization: `Bearer ${AI_KEY}`, 'content-type': 'application/json' },
          body: JSON.stringify({ model: AI_MODEL, prompt, size: '1024x1024', n: 1, ...(AI_MODEL.startsWith('dall-e') ? { response_format: 'b64_json' } : {}) }),
        });
        if (!res.ok) {
          // текст ошибки провайдера может содержать описание пользователя — не логируем и не пересылаем
          return reply.code(res.status === 400 ? 422 : 502).send({ error: res.status === 400 ? 'rejected_by_provider' : 'provider_error' });
        }
        const j = await res.json() as { data?: { b64_json?: string }[] };
        const img = j.data?.[0]?.b64_json;
        if (!img) return reply.code(502).send({ error: 'provider_error' });
        return { image: `data:image/png;base64,${img}`, generatedBy: new URL(AI_URL).hostname };
      } catch {
        return reply.code(504).send({ error: 'provider_timeout' });
      } finally {
        clearTimeout(timer);
      }
    }, { bodyLimit: 4000 });
}
