import { handleTelegram, setupWebhook, statusKeyboard } from './statuses.js';
import { handleEvent, handleStats, recordEvent, dailyReport, geoCity } from './stats.js';

// Сервер опросника: отдаёт страницу из docs/ и принимает заявки на /api/lead,
// пересылая их в Telegram через вашего бота.
// Секреты (задаются командой `npx wrangler secret put ...`, в код не пишутся):
//   BOT_TOKEN — токен бота от @BotFather
//   CHAT_ID   — куда слать заявки: закрытый канал (-100…) или ваш личный чат с ботом
//   CAPI_TOKEN — токен Conversions API из Meta Events Manager (необязательно)
//   TG_WEBHOOK_SECRET — случайная строка: защищает адрес, на который Telegram присылает нажатия кнопок
// Хранилище (wrangler.toml → kv_namespaces): LEADS — данные заявок для кнопок статусов
// Переменная (в wrangler.toml, не секрет):
//   ALLOWED_ORIGINS — сайты, с которых можно слать заявки, через запятую,
//                     например https://имя.github.io — нужно, если страница лежит не на этом сервере
//   PIXEL_ID        — ID пикселя Facebook; вместе с CAPI_TOKEN включает отправку Lead с сервера
//   META_TEST_CODE  — код из вкладки «Тестовые события» (только на время проверки)

const MAX_BODY = 16 * 1024;

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const list = (v, max) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 30).map((x) => x.trim().slice(0, max)) : []);

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export function parseLead(raw) {
  const lead = {
    need: list(raw.need, 60),
    niche: str(raw.niche, 120),
    size: str(raw.size, 30),
    budget: str(raw.budget, 60),
    timing: str(raw.timing, 60),
    auto: list(raw.auto, 60),
    now: list(raw.now, 60),
    wish: str(raw.wish, 1000),
    name: str(raw.name, 60),
    phone: str(raw.phone, 20),
    city: str(raw.city, 40),
    contact: str(raw.contact, 20),
    utm: {},
    page: str(raw.page, 300),
    eventId: str(raw.event_id, 64),
    fbp: str(raw.fbp, 200),
    fbc: str(raw.fbc, 300),
  };
  if (raw.utm && typeof raw.utm === 'object') {
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
      const v = str(raw.utm[k], 100);
      if (v) lead.utm[k] = v;
    }
  }
  if (!/^[A-Za-z0-9-]{8,40}$/.test(lead.eventId)) lead.eventId = '';
  const digits = lead.phone.replace(/\D/g, '');
  if (!lead.name) return { error: 'Нет имени' };
  if (digits.length < 10 || digits.length > 15) return { error: 'Неверный телефон' };
  if (!lead.need.length) return { error: 'Не выбрано, что нужно' };
  lead.digits = digits.length === 10 ? '7' + digits : digits.replace(/^8(?=\d{10}$)/, '7');
  return { lead };
}

// Хэштеги для поиска в канале: нажмёте на #бюджет_бизнес_500_800_тыс — Telegram покажет все такие заявки.
export const tag = (prefix, v) => {
  const slug = String(v).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  return slug ? `#${prefix}${slug}` : '';
};
export function hashtags(l) {
  return [
    '#заявка',
    ...l.need.map((n) => tag('', n)),
    l.budget && tag('бюджет_', l.budget),
    l.size && tag('команда_', l.size),
    l.timing && tag('срок_', l.timing),
  ].filter(Boolean).join(' ');
}

// Понятные названия роликов по метке utm_content. Метки нет в списке — в заявке будет сама метка.
const CREATIVES = new Map([
  ['ves_biznes_v1', 'Крео 1, Весь бизнес на одном экране'],
  ['vyruchka_rastet_v3', 'Крео 2, Выручка растёт'],
  ['zarabotal_vchera_v3', 'Крео 3, Заработал вчера'],
  ['vyruchka_rastet_v2', 'Выручка растёт (декабрь)'],
  ['zarabotal_vchera_v2', 'Заработал вчера (декабрь)'],
  ['poteryal_zayavki_v2', 'Потерял заявки (декабрь)'],
]);
export const creativeName = (content) => CREATIVES.get(content) || content || '';

export function formatLead(l) {
  const row = (k, v) => (v ? `<b>${k}:</b> ${esc(v)}\n` : '');
  const utm = Object.entries(l.utm).map(([k, v]) => `${k.replace('utm_', '')}=${v}`).join(', ');
  return (
    `🆕 <b>Заявка с опросника</b>\n\n` +
    row('Ролик', creativeName(l.utm.utm_content)) +
    row('Имя', l.name) +
    row('Телефон', '+' + l.digits) +
    row('Город', l.city) +
    row('Связь', l.contact) +
    '\n' +
    row('Нужно', l.need.join(', ')) +
    row('Ниша', l.niche) +
    row('Команда', l.size) +
    row('Бюджет', l.budget) +
    row('Сроки', l.timing) +
    row('Автоматизировать', l.auto.join(', ')) +
    row('Сейчас ведут в', l.now.join(', ')) +
    row('Подробнее', l.wish) +
    (utm ? '\n' + row('Реклама', utm) : '') +
    '\n' + esc(hashtags(l))
  ).trim();
}

export const waButton = (digits) => [{ text: 'Написать в WhatsApp', url: `https://wa.me/${digits}` }];

export async function sendToTelegram(env, lead, fetchImpl = fetch) {
  const keyboard = [waButton(lead.digits)];
  if (env.LEADS && lead.eventId) keyboard.push(...statusKeyboard(lead.eventId));
  const res = await fetchImpl(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      chat_id: env.CHAT_ID,
      text: formatLead(lead),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: keyboard },
    }),
  });
  const data = await res.json().catch(() => ({}));
  return res.ok && data.ok;
}

// ---------- Conversions API (Meta) ----------
const sha256 = async (v) => {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
};

export async function buildUserData(lead, request) {
  const first = lead.name.toLowerCase().split(/\s+/)[0] || '';
  const city = lead.city.toLowerCase().replace(/[^\p{L}]/gu, '');
  const user_data = {
    ph: [await sha256(lead.digits)],
    country: [await sha256('kz')],
    client_ip_address: request.headers.get('cf-connecting-ip') || undefined,
    client_user_agent: request.headers.get('user-agent') || undefined,
  };
  if (first) user_data.fn = [await sha256(first)];
  if (city) user_data.ct = [await sha256(city)];
  if (lead.fbp) user_data.fbp = lead.fbp;
  if (lead.fbc) user_data.fbc = lead.fbc;
  return user_data;
}

export async function buildCapiEvent(lead, request, now = Date.now(), user_data) {
  user_data = user_data || (await buildUserData(lead, request));
  const event = {
    event_name: 'Lead',
    event_time: Math.floor(now / 1000),
    action_source: 'website',
    event_source_url: lead.page || undefined,
    user_data,
    custom_data: { content_name: 'Опросник', content_category: lead.budget || undefined, need: lead.need.join(', ') },
  };
  if (lead.eventId) event.event_id = lead.eventId; // тот же ID, что у пикселя — Facebook не посчитает заявку дважды
  return event;
}

export async function sendCapi(env, lead, request, fetchImpl = fetch, user_data) {
  return postCapi(env, await buildCapiEvent(lead, request, Date.now(), user_data), fetchImpl);
}

// Отправить любое событие в Conversions API. Возвращает 'ok' | 'error' | 'off' (не настроено).
export async function postCapi(env, event, fetchImpl = fetch) {
  if (!env.CAPI_TOKEN || !env.PIXEL_ID) return 'off';
  const body = { data: [event] };
  if (env.META_TEST_CODE) body.test_event_code = env.META_TEST_CODE;
  const ver = env.META_API_VERSION || 'v24.0';
  try {
    const res = await fetchImpl(`https://graph.facebook.com/${ver}/${env.PIXEL_ID}/events?access_token=${encodeURIComponent(env.CAPI_TOKEN)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) console.log('CAPI error', res.status, (await res.text()).slice(0, 500));
    return res.ok ? 'ok' : 'error';
  } catch (e) {
    console.log('CAPI error', String(e));
    return 'error';
  }
}

// Защита от спама: не больше IP_LIMIT заявок в час с одного адреса и PHONE_LIMIT в сутки на один номер.
// Адрес и номер хранятся только в виде хэша и сами удаляются через час/сутки.
export const IP_LIMIT = 5;
export const PHONE_LIMIT = 2;

async function bump(env, key, limit, ttl) {
  try {
    const n = Number((await env.LEADS.get(key)) || 0);
    if (n >= limit) return false;
    await env.LEADS.put(key, String(n + 1), { expirationTtl: ttl });
  } catch (e) {
    console.log('limit error', String(e)); // если хранилище недоступно, заявку не теряем
  }
  return true;
}

async function checkLimits(env, request, lead) {
  if (!env.LEADS) return 'ok';
  const salt = env.TG_WEBHOOK_SECRET || '';
  const ip = request.headers.get('cf-connecting-ip') || '';
  if (ip && !(await bump(env, 'rl:ip:' + (await sha256(salt + ip)).slice(0, 32), IP_LIMIT, 3600))) return 'ip';
  if (!(await bump(env, 'rl:ph:' + (await sha256(salt + lead.digits)).slice(0, 32), PHONE_LIMIT, 86400))) return 'phone';
  return 'ok';
}

async function handleLead(request, env, fetchImpl, ctx) {
  if (!env.BOT_TOKEN || !env.CHAT_ID) return json({ ok: false, error: 'Сервер не настроен' }, 500);
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BODY) return json({ ok: false, error: 'Слишком большой запрос' }, 413);
  let raw;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ ok: false, error: 'Слишком большой запрос' }, 413);
    raw = JSON.parse(text);
  } catch {
    return json({ ok: false, error: 'Неверный формат' }, 400);
  }
  if (!raw || typeof raw !== 'object') return json({ ok: false, error: 'Неверный формат' }, 400);
  // Ловушка для спам-ботов: настоящий человек это поле не видит и не заполняет.
  if (raw.website) return json({ ok: true });
  const { lead, error } = parseLead(raw);
  if (error) return json({ ok: false, error }, 422);
  lead.geo = geoCity(request);
  const limit = await checkLimits(env, request, lead);
  if (limit === 'ip') return json({ ok: false, error: 'Слишком много заявок. Напишите нам в WhatsApp' }, 429);
  if (limit === 'phone') return json({ ok: true }); // повтор с того же номера: человеку «принята», в канал не дублируем
  if (!lead.eventId) lead.eventId = crypto.randomUUID();
  const user_data = await buildUserData(lead, request);
  // Для кнопок статусов: храним только зашифрованные данные для Facebook, открытых имени и телефона тут нет.
  if (env.LEADS) {
    const sid = /^[A-Za-z0-9-]{8,40}$/.test(String(raw.sid || '')) ? String(raw.sid) : '';
    const saved = { user_data, page: lead.page, utm: lead.utm, sid, geo: lead.geo || '', budget: lead.budget, need: lead.need.join(', '), at: Date.now() };
    try { await env.LEADS.put('lead:' + lead.eventId, JSON.stringify(saved), { expirationTtl: 90 * 86400 }); } catch (e) { console.log('KV error', String(e)); }
  }
  const sent = await sendToTelegram(env, lead, fetchImpl);
  // В Facebook отправляем в фоне: заявка не ждёт ответа и не теряется, если Facebook недоступен.
  if (sent) {
    // Заявку в статистику считает сервер: так она точно совпадает с тем, что пришло в канал.
    await recordEvent(env, { sid: raw.sid, ev: 'lead', src: lead.utm.utm_source, content: lead.utm.utm_content, campaign: lead.utm.utm_campaign, city: lead.geo });
    const capi = sendCapi(env, lead, request, fetchImpl, user_data);
    if (ctx && ctx.waitUntil) ctx.waitUntil(capi);
    else await capi;
  }
  return sent ? json({ ok: true }) : json({ ok: false, error: 'Telegram не принял заявку' }, 502);
}

const allowedOrigins = (env) => String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);

export function corsHeaders(request, env) {
  const origin = request.headers.get('origin');
  const allowed = allowedOrigins(env);
  if (!origin || !allowed.includes(origin)) return {};
  return { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400', vary: 'origin' };
}

export default {
  async fetch(request, env, ctx, fetchImpl = fetch) {
    const url = new URL(request.url);
    if (url.pathname === '/api/lead') {
      const cors = corsHeaders(request, env);
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
      const res = request.method !== 'POST' ? json({ ok: false, error: 'Только POST' }, 405) : await handleLead(request, env, fetchImpl, ctx);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    }
    if (url.pathname === '/api/ev') {
      if (request.method === 'POST') return handleEvent(request, env, allowedOrigins(env));
      return new Response(null, { status: request.method === 'OPTIONS' ? 204 : 405, headers: corsHeaders(request, env) });
    }
    if ((url.pathname === '/stats' || url.pathname === '/stats/data' || url.pathname === '/stats/leads') && request.method === 'GET') return handleStats(request, env);
    if (url.pathname === '/tg/webhook' && request.method === 'POST') return handleTelegram(request, env, fetchImpl);
    if (url.pathname === '/tg/setup' && request.method === 'POST') return setupWebhook(request, env, fetchImpl);
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
  },
  // Каждый вечер в 21:00 по Алматы — отчёт за день в канал.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(dailyReport(env));
  },
};
