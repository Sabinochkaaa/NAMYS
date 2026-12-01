import crypto from 'node:crypto';
import { Bot, InlineKeyboard, webhookCallback } from 'grammy';
import type { FastifyInstance } from 'fastify';
import { config } from '../config.js';
import { q } from '../db.js';
import { unseal } from './secrets.js';

/**
 * Бот только открывает Mini App и (по желанию заявителя) присылает «есть новость»
 * без содержимого. Тексты обращений бот не видит и не хранит (ТЗ 4.6).
 */
let bot: Bot | null = null;

const T = {
  ru: {
    hello:
      'NAMYS — безопасное и анонимное сообщение о коррупции.\n\n' +
      'Мы не узнаем, кто вы: не сохраняем Telegram ID, номер телефона и IP. ' +
      'После отправки вы получите код и секретную фразу — только по ним можно проверить статус.\n\n' +
      'Важно: Telegram знает ваш номер телефона. Для максимальной анонимности откройте сайт в обычном браузере: ' +
      config.publicUrl,
    report: 'Подать обращение',
    status: 'Проверить статус',
    lang: 'Қазақша',
    news: 'По вашему обращению в NAMYS есть новость. Откройте NAMYS и введите код, чтобы прочитать.',
  },
  kk: {
    hello:
      'NAMYS — сыбайлас жемқорлық туралы қауіпсіз әрі жасырын хабарлау.\n\n' +
      'Біз сіздің кім екеніңізді білмейміз: Telegram ID, телефон нөмірі мен IP сақталмайды. ' +
      'Жібергеннен кейін код пен құпия сөз тіркесін аласыз — мәртебені тек солар арқылы тексеруге болады.\n\n' +
      'Маңызды: Telegram сіздің телефон нөміріңізді біледі. Барынша жасырын болу үшін сайтты кәдімгі браузерде ашыңыз: ' +
      config.publicUrl,
    report: 'Өтініш беру',
    status: 'Мәртебені тексеру',
    lang: 'Русский',
    news: 'NAMYS-тегі өтінішіңіз бойынша жаңалық бар. Оқу үшін NAMYS-ті ашып, кодты енгізіңіз.',
  },
};

function keyboard(lang: 'ru' | 'kk') {
  const t = T[lang];
  const base = config.publicUrl;
  return new InlineKeyboard()
    .webApp(t.report, `${base}/report?lang=${lang}`).row()
    .webApp(t.status, `${base}/status?lang=${lang}`).row()
    .text(t.lang, `lang:${lang === 'ru' ? 'kk' : 'ru'}`);
}

export async function initTelegram(app: FastifyInstance) {
  if (!config.telegramToken) {
    app.log.info('telegram: TELEGRAM_BOT_TOKEN not set, bot disabled');
    return;
  }
  bot = new Bot(config.telegramToken);
  bot.command('start', async (ctx) => {
    const lang = ctx.from?.language_code === 'kk' ? 'kk' : 'ru';
    await ctx.reply(T[lang].hello, { reply_markup: keyboard(lang), link_preview_options: { is_disabled: true } });
  });
  bot.callbackQuery(/^lang:(ru|kk)$/, async (ctx) => {
    const lang = ctx.match[1] as 'ru' | 'kk';
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(T[lang].hello, { reply_markup: keyboard(lang), link_preview_options: { is_disabled: true } });
  });
  // На любое другое сообщение не отвечаем содержимым и ничего не сохраняем
  bot.on('message', async (ctx) => {
    const lang = ctx.from?.language_code === 'kk' ? 'kk' : 'ru';
    await ctx.reply(lang === 'kk' ? 'Өтінішті чатқа жазбаңыз. Төмендегі батырманы басыңыз.' : 'Не пишите обращение в чат бота. Нажмите кнопку ниже.', { reply_markup: keyboard(lang) });
  });

  const secret = config.telegramWebhookSecret ?? crypto.createHash('sha256').update(config.telegramToken).digest('hex').slice(0, 32);
  const handler = webhookCallback(bot, 'fastify', { secretToken: secret });
  app.post('/tg/webhook', { config: { rawBody: false } }, handler as any);

  if (config.publicUrl.startsWith('https://')) {
    try {
      await bot.api.setWebhook(`${config.publicUrl}/tg/webhook`, { secret_token: secret, allowed_updates: ['message', 'callback_query'] });
      await bot.api.setChatMenuButton({ menu_button: { type: 'web_app', text: 'NAMYS', web_app: { url: `${config.publicUrl}/` } } });
      app.log.info('telegram: webhook set');
    } catch (e) {
      app.log.warn({ err: (e as Error).message }, 'telegram: webhook setup failed');
    }
  } else {
    await bot.init();
    bot.start({ drop_pending_updates: true }).catch(() => {});
    app.log.info('telegram: long polling (local mode)');
  }
}

/** Проверка подписи initData из Mini App (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app) */
export function verifyInitData(initData: string): { chatId: number } | null {
  if (!config.telegramToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const check = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(config.telegramToken).digest();
  const calc = crypto.createHmac('sha256', secretKey).update(check).digest('hex');
  if (calc.length !== hash.length || !crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(hash))) return null;
  const authDate = Number(params.get('auth_date'));
  if (!authDate || Date.now() / 1000 - authDate > 86400) return null;
  try {
    const user = JSON.parse(params.get('user') ?? '{}');
    if (typeof user.id !== 'number') return null;
    return { chatId: user.id };
  } catch {
    return null;
  }
}

export async function notifyReporter(reportId: string, lang: string) {
  if (!bot) return;
  const r = await q<{ chat_ct: string }>('SELECT chat_ct FROM tg_subscriptions WHERE report_id=$1', [reportId]);
  if (!r.rowCount) return;
  try {
    const chatId = Number(unseal(r.rows[0].chat_ct));
    await bot.api.sendMessage(chatId, T[lang === 'kk' ? 'kk' : 'ru'].news, { reply_markup: keyboard(lang === 'kk' ? 'kk' : 'ru') });
  } catch {
    /* пользователь мог заблокировать бота — не логируем ничего идентифицирующего */
  }
}
