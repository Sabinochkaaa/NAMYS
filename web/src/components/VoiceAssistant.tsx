import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n';
import { speak, speechSupported, spellOut, stopSpeech, useA11y } from '../lib/a11y';
import { audioSuspended, has, listen, micSupported, modelAvailable, norm, pick, primeAudio, type Listener } from '../lib/voice';
import { bridge } from '../lib/voiceBridge';
import { CATEGORIES, REGIONS } from '../constants';

/*
 * Голосовой помощник (бета, русский): человек говорит, сайт отвечает голосом и сам заполняет форму.
 * Распознавание — Vosk на устройстве (звук никуда не уходит), ответы — синтез речи браузера.
 * Подаём только в анонимном режиме: контакты голосом не собираем.
 */
type Status = 'checking' | 'nomodel' | 'loading' | 'ready' | 'speaking' | 'error';
class Cancelled extends Error {}

const CAT_WORDS: Record<string, string[]> = {
  bribe: ['взятка', 'взятку', 'взятки', 'взяточник', 'дал денег', 'деньги просили', 'деньги требуют', 'подарок', 'откат', 'на лапу', 'благодарность', 'магарыч', 'конверт'],
  extortion: ['вымогательство', 'вымогают', 'вымогал', 'вымогали', 'заставляют заплатить', 'требуют заплатить', 'угрожают', 'шантаж'],
  abuse: ['злоупотребление полномочиями', 'превышение полномочий', 'злоупотребление', 'превышение', 'произвол', 'давление'],
  conflict: ['конфликт интересов', 'родственник', 'родственники', 'родня', 'кумовство', 'свои люди'],
  misuse_funds: ['нецелевое расходование', 'бюджетные деньги', 'растрата', 'украли деньги', 'воруют', 'хищение', 'присвоили'],
  procurement: ['госзакупки', 'государственные закупки', 'закупки', 'тендер', 'конкурс', 'подрядчик'],
  other: ['другое', 'другая', 'не знаю', 'что то другое', 'не уверен'],
};
const REGION_WORDS: Record<string, string[]> = {
  astana: ['астана', 'нур султан'], almaty_city: ['алматы', 'алма ата'], shymkent: ['шымкент', 'чимкент'],
  abai: ['абайская', 'семей'], akmola: ['акмолинская', 'кокшетау'], aktobe: ['актюбинская', 'актобе'],
  almaty_region: ['алматинская область', 'конаев', 'капчагай'], atyrau: ['атырау', 'атырауская'],
  east_kz: ['восточно казахстанская', 'усть каменогорск'], zhambyl: ['жамбылская', 'тараз'], zhetisu: ['жетысу', 'талдыкорган'],
  west_kz: ['западно казахстанская', 'уральск'], karaganda: ['карагандинская', 'караганда'], kostanay: ['костанайская', 'костанай'],
  kyzylorda: ['кызылординская', 'кызылорда'], mangystau: ['мангистауская', 'актау'], pavlodar: ['павлодарская', 'павлодар'],
  north_kz: ['северо казахстанская', 'петропавловск'], turkestan: ['туркестанская', 'туркестан'], ulytau: ['улытау', 'жезказган'],
  unknown: ['не знаю', 'не уверен', 'не помню'],
};
/* «Подать обращение» говорят по-разному: «помоги написать заявление», «хочу пожаловаться», «балам, помоги»… */
const REPORT_VERBS = ['подать', 'подам', 'подаю', 'написать', 'напиши', 'напишем', 'оставить', 'отправить', 'составить', 'сделать', 'заполнить', 'пожаловаться', 'жалуюсь', 'сообщить', 'сообщу', 'рассказать', 'заявить', 'хочу', 'помоги', 'помогите', 'помочь', 'надо', 'нужно'];
const REPORT_NOUNS = ['обращени', 'заявлени', 'заявк', 'жалоб', 'сообщени', 'коррупц', 'взятк', 'взяточ', 'вымог', 'нарушени', 'анонимк', 'письм', 'форм'];
function wantsReport(a: string) {
  const p = ` ${norm(a)} `;
  const noun = REPORT_NOUNS.some((w) => p.includes(w));
  const verb = REPORT_VERBS.some((w) => p.includes(` ${w}`));
  return noun || (verb && has(a, 'помоги', 'помогите', 'пожаловаться', 'жалуюсь', 'заявить'));
}
const wantsStatus = (a: string) => has(a, 'статус', 'провер', 'ответ', 'узнать');
const GLOBAL = ['повтори', 'еще раз', 'помощь', 'выключи помощник', 'назад', 'пропустить', 'готово', 'дальше', 'стереть', 'отправить', 'согласен', 'согласна', 'да', 'нет', 'не знаю', 'подать обращение', 'проверить статус', 'главная'];
const flat = (o: Record<string, string[]>) => Object.values(o).flat();
const SKIP = ['пропустить', 'пропусти', 'нет', 'не знаю', 'дальше'];
const isSkip = (s: string) => SKIP.some((w) => norm(s) === w || norm(s).startsWith(w + ' '));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function VoiceAssistant() {
  const { t } = useI18n();
  const { set: setPrefs } = useA11y();
  const nav = useNavigate();
  const [status, setStatus] = useState<Status>('checking');
  const [heard, setHeard] = useState('');
  const [prompt, setPrompt] = useState('');
  const [suspended, setSuspended] = useState(false);
  // если браузер «усыпил» звук (iPhone), показываем кнопку — нажатие его будит
  useEffect(() => { const iv = setInterval(() => setSuspended(audioSuspended()), 800); return () => clearInterval(iv); }, []);
  const listener = useRef<Listener | null>(null);
  // навигация и тексты — через ref: эффект запускается один раз и не перезапускается при смене страницы
  const navRef = useRef(nav); navRef.current = nav;
  const tRef = useRef(t); tRef.current = t;

  useEffect(() => {
    const R = { alive: true, speaking: false, waiter: null as null | ((s: string) => void), lastPrompt: '' };
    const t = tRef.current;
    const nav = (to: string) => navRef.current(to);

    const say = (text: string) => new Promise<void>((resolve) => {
      if (!R.alive) return resolve();
      setPrompt(text); R.lastPrompt = text; R.speaking = true; setStatus('speaking');
      let fired = false;
      const done = () => { if (fired) return; fired = true; clearTimeout(guard); setTimeout(() => { R.speaking = false; if (R.alive) setStatus('ready'); resolve(); }, 350); };
      // страховка: если браузер не прислал событие окончания речи
      const guard = setTimeout(done, Math.max(2500, text.length * 85));
      if (!speak(text, 'ru', { onEnd: done })) done();
    });
    const sayCode = (code: string) => new Promise<void>((resolve) => {
      R.speaking = true; setStatus('speaking'); setPrompt(code.split('').join(' '));
      spellOut(code, 'ru');
      const started = Date.now();
      const iv = setInterval(() => {
        if ((!speechSynthesis.speaking && Date.now() - started > 600) || Date.now() - started > 20000) { clearInterval(iv); setTimeout(() => { R.speaking = false; setStatus('ready'); resolve(); }, 350); }
      }, 200);
    });
    const hear = () => new Promise<string>((resolve, reject) => {
      const check = setInterval(() => { if (!R.alive) { clearInterval(check); reject(new Cancelled()); } }, 300);
      R.waiter = (s) => { clearInterval(check); R.waiter = null; resolve(s); };
    });
    /** Вопрос → ответ. Глобальные команды обрабатываются здесь же. */
    const ask = async (text: string, grammar: string[] | null = []): Promise<string> => {
      await say(text);
      listener.current?.setGrammar(grammar === null ? null : [...grammar, ...GLOBAL]);
      for (;;) {
        const a = await hear();
        if (has(a, 'повтори', 'еще раз')) { await say(R.lastPrompt); continue; }
        if (has(a, 'выключи помощник', 'выключить помощник', 'закрой помощник')) { R.alive = false; setPrefs({ voice: false }); throw new Cancelled(); }
        if (has(a, 'помощь', 'что говорить', 'что сказать')) { await say('Команды: «повтори», «назад», «пропустить», «готово», «выключи помощник».'); await say(R.lastPrompt); continue; }
        return a;
      }
    };
    const askG = (text: string) => ask(text, null);
    const tick = () => new Promise((r) => setTimeout(r, 120));
    const waitBridge = async (cond: () => boolean, ms = 8000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) { if (cond()) return true; await tick(); }
      return false;
    };
    const B = () => bridge.current!;

    async function chooseCategory(first = '') {
      // если категория уже прозвучала в первой фразе («у меня вымогали взятку») — не переспрашиваем
      const k0 = first ? pick(first, CAT_WORDS) : null;
      if (k0 && k0 !== 'other') { B().set('category', k0); await say(`Поняла: ${t.categories[k0][0]}.`); return; }
      for (;;) {
        const a = await askG('Что произошло? Скажите одно: взятка, вымогательство, злоупотребление полномочиями, конфликт интересов, нецелевое расходование, госзакупки или другое.');
        const k = pick(a, CAT_WORDS);
        if (k) { B().set('category', k); await say(`Записала: ${t.categories[k][0]}.`); return; }
        await say(`Я услышала «${a}», но не поняла категорию.`);
      }
    }
    async function chooseRegion() {
      for (;;) {
        const a = await ask('В каком регионе это было? Например: Алматы, Астана, Карагандинская область. Если не знаете, скажите «не знаю».', flat(REGION_WORDS));
        let k = pick(a, REGION_WORDS);
        if (k === 'almaty_city' && has(a, 'область', 'области')) k = 'almaty_region';
        if (k && REGIONS.includes(k)) { B().set('region', k); await say(`Записала: ${t.regions[k]}.`); return; }
        await say(`Я услышала «${a}», но не нашла такой регион.`);
      }
    }
    async function freeText(field: string, question: string) {
      const a = await ask(question + ' Или скажите «пропустить».', null);
      if (isSkip(a)) return;
      B().set(field, cap(a));
      await say(`Записала: ${a}.`);
    }
    async function describe() {
      let text = '';
      await say('Теперь опишите, что произошло: где, когда, кто и что сделал. Говорите обычной речью, я записываю. Когда закончите — скажите «готово». Чтобы начать заново — «стереть».');
      listener.current?.setGrammar(null);
      for (;;) {
        const a = await hear();
        if (has(a, 'повтори')) { await say(text ? `Сейчас записано: ${text}` : 'Пока ничего не записано.'); continue; }
        if (has(a, 'стереть', 'заново', 'сначала')) { text = ''; B().set('description', ''); await say('Стёрла. Говорите.'); continue; }
        if (/^(готово|все|всё|конец|закончил|закончила)$/.test(norm(a)) || has(a, 'готово')) {
          if (text.length < 50) { await say('Пока слишком коротко: нужно хотя бы пару предложений. Продолжайте.'); continue; }
          const ok = await ask(`Вот что я записала: ${text}. Скажите «дальше», если всё верно, или «стереть», чтобы продиктовать заново.`);
          listener.current?.setGrammar(null);
          if (has(ok, 'стереть', 'заново')) { text = ''; B().set('description', ''); await say('Стёрла. Говорите.'); continue; }
          return;
        }
        text = text ? `${text}. ${cap(a)}` : cap(a);
        B().set('description', text);
      }
    }
    async function confirmLegal() {
      for (;;) {
        const a = await ask(`Подаём анонимно: контакты не нужны. Последнее: ${t.form.s4.legal} Если согласны, скажите «согласен».`);
        if (has(a, 'согласен', 'согласна', 'да')) { B().set('anonymity', 'anonymous'); B().set('legal', true); return; }
        if (has(a, 'нет', 'не согласен')) { await say('Без согласия отправить нельзя. Вы можете выключить помощника и прочитать правила.'); }
      }
    }
    async function nextStep(to: number) {
      await tick(); await tick();
      B().go(to);
      await waitBridge(() => B().step === to || Object.values(B().errors).some(Boolean), 3000);
      const err = Object.values(B().errors).find(Boolean);
      if (err) { await say(`Не получается перейти дальше: ${err}`); return false; }
      return true;
    }

    async function reportFlow(first = '') {
      nav('/report');
      if (!(await waitBridge(() => !!bridge.current))) { await say('Не удалось открыть форму.'); return; }
      B().start();
      await waitBridge(() => B().started);
      await say('Открыла форму подачи. Отвечайте на вопросы. В любой момент можно сказать «повтори» или «помощь».');
      await chooseCategory(first);
      if (!(await nextStep(2))) return;
      await chooseRegion();
      await freeText('org', 'Какая организация? Например: акимат, школа, поликлиника.');
      await freeText('city', 'Город или район?');
      await freeText('period', 'Когда это было? Например: в марте этого года.');
      await describe();
      await freeText('persons', 'Кто участвовал? Можно назвать должности, имена не обязательны.');
      if (!(await nextStep(3))) return;
      await ask('Фото и документы можно приложить вручную на этом шаге. Чтобы продолжить без файлов, скажите «дальше».');
      if (!(await nextStep(4))) return;
      await confirmLegal();
      if (!(await nextStep(5))) return;
      const d = B().draft;
      for (;;) {
        const a = await ask(`Проверим. Категория: ${t.categories[d.category]?.[0]}. Регион: ${t.regions[d.region]}. ${d.org ? `Организация: ${d.org}.` : ''} Описание: ${d.description}. Скажите «отправить», чтобы отправить обращение.`);
        if (has(a, 'отправ')) break;
        if (has(a, 'назад', 'исправ')) { await say('Чтобы исправить, начните заново: скажите «подать обращение».'); return; }
      }
      await say('Отправляю. Это займёт до минуты, не закрывайте страницу.');
      B().submit();
      if (!(await waitBridge(() => !!B().submitted || !!B().formError, 120000))) { await say('Отправка затянулась. Проверьте интернет.'); return; }
      if (B().formError) { await say(`Ошибка: ${B().formError}`); return; }
      const sub = B().submitted!;
      await say('Обращение отправлено. Сейчас я продиктую код обращения и секретную фразу. Запишите их: без них войти нельзя, и восстановить их невозможно.');
      for (;;) {
        await say('Код обращения:'); await sayCode(sub.code);
        await say(`Секретная фраза: ${sub.phrase}.`);
        const a = await ask('Скажите «повтори», чтобы услышать ещё раз, или «готово».');
        if (!has(a, 'повтори', 'еще')) break;
      }
      await say('Спасибо. Статус обращения можно проверить по коду и фразе на странице «Проверить статус».');
    }

    async function main() {
      setStatus('checking');
      if (!speechSupported()) { setStatus('error'); setPrompt('На этом устройстве нет синтеза речи.'); return; }
      if (!micSupported()) { setStatus('error'); setPrompt('Этот браузер не даёт доступ к микрофону. Если вы открыли ссылку из WhatsApp или Telegram, откройте сайт в Safari или Chrome.'); return; }
      if (!(await modelAvailable())) { setStatus('nomodel'); return; }
      setStatus('loading');
      try {
        listener.current = await listen(
          (text) => { setHeard(text); R.waiter?.(text); },
          (p) => setHeard(p),
          () => R.speaking || speechSynthesis.speaking,
        );
      } catch (e) {
        setStatus('error');
        const name = (e as { name?: string })?.name;
        setPrompt(name === 'NotAllowedError' ? 'Нет разрешения на микрофон. Разрешите доступ к микрофону для этого сайта в настройках браузера и включите помощника снова.' : 'Не удалось запустить распознавание. Откройте сайт в Safari или Chrome и попробуйте снова.');
        return;
      }
      setStatus('ready');
      try {
        await say('Голосовой помощник NAMYS. Звук не покидает ваше устройство. Если рядом люди — говорите тихо.');
        for (;;) {
          const a = await ask('Скажите своими словами, что нужно: например, «помоги написать заявление» или «проверить статус».', null);
          if (wantsReport(a)) { await reportFlow(a); continue; }
          if (wantsStatus(a)) { nav('/status'); await say('Открыла проверку статуса. Код и фразу пока нужно ввести с клавиатуры или экранным чтецом.'); continue; }
          if (has(a, 'главн', 'домой')) { nav('/'); continue; }
          await say(`Я услышала «${a}». Не поняла команду.`);
        }
      } catch (e) {
        if (!(e instanceof Cancelled)) { setStatus('error'); setPrompt('Что-то пошло не так. Выключите и включите помощника снова.'); }
      }
    }
    // для автотестов: подать «распознанную» фразу без микрофона
    (window as unknown as { __namysVoiceInput?: (s: string) => void }).__namysVoiceInput = (s: string) => { setHeard(s); R.waiter?.(s); };
    main();
    return () => { R.alive = false; R.waiter = null; stopSpeech(); listener.current?.stop(); listener.current = null; };
  }, [setPrefs]);

  const label: Record<Status, string> = {
    checking: 'Проверяю…', nomodel: 'Модель распознавания не установлена на сервере', loading: 'Загружаю распознавание речи (≈45 МБ, один раз)…',
    ready: 'Слушаю', speaking: 'Говорю', error: 'Ошибка',
  };
  return (
    <aside className={`voice voice-${status}`} aria-label="Голосовой помощник">
      <div className="voice-top">
        <span className="voice-dot" aria-hidden="true" />
        <b>{label[status]}</b>
        <button type="button" className="voice-x" onClick={() => setPrefs({ voice: false })} aria-label="Выключить голосового помощника">×</button>
      </div>
      {suspended && <button type="button" className="voice-wake" onClick={() => { primeAudio(); setSuspended(false); }}>Нажмите, чтобы говорить</button>}
      {prompt && <p className="voice-prompt">{prompt}</p>}
      {heard && <p className="voice-heard">«{heard}»</p>}
      <p className="voice-note">Звук распознаётся на устройстве и никуда не отправляется.</p>
    </aside>
  );
}
