// Сервер опросника: отдаёт страницу из docs/ и принимает заявки на /api/lead,
// пересылая их в Telegram через вашего бота.
// Секреты (задаются командой `npx wrangler secret put ...`, в код не пишутся):
//   BOT_TOKEN — токен бота от @BotFather
//   CHAT_ID   — куда слать заявки: закрытый канал (-100…) или ваш личный чат с ботом
// Переменная (в wrangler.toml, не секрет):
//   ALLOWED_ORIGINS — сайты, с которых можно слать заявки, через запятую,
//                     например https://имя.github.io — нужно, если страница лежит не на этом сервере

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
  };
  if (raw.utm && typeof raw.utm === 'object') {
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
      const v = str(raw.utm[k], 100);
      if (v) lead.utm[k] = v;
    }
  }
  const digits = lead.phone.replace(/\D/g, '');
  if (!lead.name) return { error: 'Нет имени' };
  if (digits.length < 10 || digits.length > 15) return { error: 'Неверный телефон' };
  if (!lead.need.length) return { error: 'Не выбрано, что нужно' };
  lead.digits = digits.length === 10 ? '7' + digits : digits.replace(/^8(?=\d{10}$)/, '7');
  return { lead };
}

// Хэштеги для поиска в канале: нажмёте на #бюджет_1_5_3_млн — Telegram покажет все такие заявки.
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

export function formatLead(l) {
  const row = (k, v) => (v ? `<b>${k}:</b> ${esc(v)}\n` : '');
  const utm = Object.entries(l.utm).map(([k, v]) => `${k.replace('utm_', '')}=${v}`).join(', ');
  return (
    `🆕 <b>Заявка с опросника</b>\n\n` +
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

export async function sendToTelegram(env, lead, fetchImpl = fetch) {
  const res = await fetchImpl(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      chat_id: env.CHAT_ID,
      text: formatLead(lead),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: [[{ text: 'Написать в WhatsApp', url: `https://wa.me/${lead.digits}` }]] },
    }),
  });
  const data = await res.json().catch(() => ({}));
  return res.ok && data.ok;
}

async function handleLead(request, env, fetchImpl) {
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
  const sent = await sendToTelegram(env, lead, fetchImpl);
  return sent ? json({ ok: true }) : json({ ok: false, error: 'Telegram не принял заявку' }, 502);
}

export function corsHeaders(request, env) {
  const origin = request.headers.get('origin');
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400', vary: 'origin' };
}

export default {
  async fetch(request, env, ctx, fetchImpl = fetch) {
    const url = new URL(request.url);
    if (url.pathname === '/api/lead') {
      const cors = corsHeaders(request, env);
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
      const res = request.method !== 'POST' ? json({ ok: false, error: 'Только POST' }, 405) : await handleLead(request, env, fetchImpl);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    }
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
  },
};
