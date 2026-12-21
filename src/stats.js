// Статистика воронки опросника.
//   Сайт шлёт события на /api/ev: visit (зашёл), start (начал опрос), q2..q5 (дошёл до шага), lead (заявка — пишет сервер).
//   Одна строка в базе = один посетитель (случайный номер браузера) сделал шаг в этот день; повторы не считаются.
//   Имён, телефонов и IP-адресов здесь нет. Город — примерный, по интернет-подключению (его определяет Cloudflare).
//   /stats — закрытая страница со статистикой (пароль STATS_KEY), каждый вечер в 21:00 по Алматы — отчёт в канал.

import { STATS_PAGE } from './stats-page.js';

export const EVENTS = ['visit', 'start', 'q2', 'q3', 'q4', 'q5', 'lead'];
export const LABELS = {
  visit: 'Зашли на сайт',
  start: 'Начали опрос',
  q2: 'Шаг 2 · бизнес',
  q3: 'Шаг 3 · что автоматизировать',
  q4: 'Шаг 4 · бюджет',
  q5: 'Шаг 5 · контакты',
  lead: 'Оставили заявку',
};
const SID = /^[A-Za-z0-9-]{8,40}$/;

export const almatyDay = (ms = Date.now()) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Almaty' });
const clean = (v, n = 100) => String(v ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);

// Город по интернет-подключению. С мобильного интернета это бывает город оператора (часто Алматы или Астана), а не человека.
const RU = {
  Almaty: 'Алматы', Astana: 'Астана', 'Nur-Sultan': 'Астана', Shymkent: 'Шымкент', Aktobe: 'Актобе', Karaganda: 'Караганда', Qaraghandy: 'Караганда',
  Taraz: 'Тараз', Pavlodar: 'Павлодар', 'Ust-Kamenogorsk': 'Усть-Каменогорск', Oskemen: 'Усть-Каменогорск', Semey: 'Семей', Atyrau: 'Атырау',
  Kostanay: 'Костанай', Qostanay: 'Костанай', Kyzylorda: 'Кызылорда', Oral: 'Уральск', Uralsk: 'Уральск', Petropavl: 'Петропавловск',
  Petropavlovsk: 'Петропавловск', Aktau: 'Актау', Temirtau: 'Темиртау', Turkestan: 'Туркестан', Kokshetau: 'Кокшетау', Taldykorgan: 'Талдыкорган',
  Ekibastuz: 'Экибастуз', Zhezkazgan: 'Жезказган', Rudnyy: 'Рудный', Zhanaozen: 'Жанаозен', Balkhash: 'Балхаш', Kaskelen: 'Каскелен',
  Konaev: 'Конаев', Kapchagay: 'Конаев', Satpayev: 'Сатпаев', Kulsary: 'Кульсары', Aksay: 'Аксай', Stepnogorsk: 'Степногорск',
  Moscow: 'Москва', 'Saint Petersburg': 'Санкт-Петербург', Tashkent: 'Ташкент', Bishkek: 'Бишкек',
};
export function geoCity(request) {
  const cf = (request && request.cf) || {};
  const place = clean(cf.city || cf.region || '', 40);
  if (!place) return '';
  const name = RU[place] || place;
  return cf.country && cf.country !== 'KZ' ? `${name} (${clean(cf.country, 2)})` : name;
}

export async function recordEvent(env, { sid, ev, src, content, campaign, city }, now = Date.now()) {
  if (!env.DB || !SID.test(String(sid || '')) || !EVENTS.includes(ev)) return false;
  try {
    await env.DB.prepare('INSERT OR IGNORE INTO ev (day, sid, ev, src, content, campaign, city) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(almatyDay(now), sid, ev, clean(src, 40), clean(content), clean(campaign), clean(city, 50))
      .run();
    return true;
  } catch (e) {
    console.log('stats error', String(e));
    return false;
  }
}

// POST /api/ev — событие со страницы. Отправляется через navigator.sendBeacon (text/plain), ответ странице не нужен.
export async function handleEvent(request, env, allowed) {
  const origin = request.headers.get('origin');
  if (!origin || !allowed.includes(origin)) return new Response(null, { status: 403 });
  const text = await request.text();
  if (text.length > 2048) return new Response(null, { status: 413 });
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!raw || typeof raw !== 'object' || raw.ev === 'lead') return new Response(null, { status: 400 }); // заявку считает только сервер
  const ok = await recordEvent(env, { ...raw, city: geoCity(request) });
  return new Response(null, { status: ok ? 204 : 400, headers: { 'access-control-allow-origin': origin, vary: 'origin' } });
}

const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);

export async function query(env, from, to) {
  const q = (sql) => env.DB.prepare(sql).bind(from, to).all().then((r) => r.results || []);
  const [funnel, byContent, bySrc, byDay, byCity] = await Promise.all([
    q('SELECT ev, COUNT(DISTINCT sid) AS n FROM ev WHERE day BETWEEN ? AND ? GROUP BY ev'),
    q('SELECT content AS k, ev, COUNT(DISTINCT sid) AS n FROM ev WHERE day BETWEEN ? AND ? GROUP BY content, ev'),
    q('SELECT src AS k, ev, COUNT(DISTINCT sid) AS n FROM ev WHERE day BETWEEN ? AND ? GROUP BY src, ev'),
    q('SELECT day AS k, ev, COUNT(DISTINCT sid) AS n FROM ev WHERE day BETWEEN ? AND ? GROUP BY day, ev'),
    q('SELECT city AS k, ev, COUNT(DISTINCT sid) AS n FROM ev WHERE day BETWEEN ? AND ? GROUP BY city, ev'),
  ]);
  const f = Object.fromEntries(EVENTS.map((e) => [e, 0]));
  for (const r of funnel) f[r.ev] = r.n;
  const pivot = (rows) => {
    const m = new Map();
    for (const r of rows) {
      if (!m.has(r.k)) m.set(r.k, Object.fromEntries(EVENTS.map((e) => [e, 0])));
      m.get(r.k)[r.ev] = r.n;
    }
    return [...m].map(([k, v]) => ({ k, ...v, conv: pct(v.lead, v.visit) }));
  };
  return {
    from,
    to,
    funnel: f,
    conv: pct(f.lead, f.visit),
    byContent: pivot(byContent).sort((a, b) => b.visit - a.visit),
    bySrc: pivot(bySrc).sort((a, b) => b.visit - a.visit),
    byDay: pivot(byDay).sort((a, b) => (a.k < b.k ? -1 : 1)),
    byCity: pivot(byCity).sort((a, b) => b.lead - a.lead || b.visit - a.visit),
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

// Простая защита от подбора пароля: не больше 10 неверных попыток в час с одного адреса.
async function tooManyTries(env, request, failed) {
  if (!env.LEADS) return false;
  const ip = request.headers.get('cf-connecting-ip') || 'x';
  const key = 'rl:stats:' + ip.replace(/[^0-9a-f.:]/gi, '').slice(0, 45);
  const n = Number((await env.LEADS.get(key)) || 0);
  if (failed) await env.LEADS.put(key, String(n + 1), { expirationTtl: 3600 });
  return n >= 10;
}

export async function handleStats(request, env) {
  const url = new URL(request.url);
  const secure = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' };
  if (url.pathname === '/stats') return new Response(STATS_PAGE, { headers: { 'content-type': 'text/html; charset=utf-8', ...secure } });
  // /stats/data
  const send = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...secure } });
  if (!env.STATS_KEY || !env.DB) return send({ error: 'Статистика ещё не настроена' }, 503);
  if (await tooManyTries(env, request, false)) return send({ error: 'Слишком много попыток, подождите час' }, 429);
  if (request.headers.get('x-stats-key') !== env.STATS_KEY) {
    await tooManyTries(env, request, true);
    return send({ error: 'Неверный пароль' }, 401);
  }
  const today = almatyDay();
  const from = DAY.test(url.searchParams.get('from') || '') ? url.searchParams.get('from') : today;
  const to = DAY.test(url.searchParams.get('to') || '') ? url.searchParams.get('to') : today;
  if (url.pathname === '/stats/leads') {
    const rows = await leadRows(env, from, to);
    if (url.searchParams.get('format') !== 'csv') return send({ from, to, leads: rows });
    const cell = (v) => { const t = String(v ?? ''); return /[",;\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
    const csv = '\ufeff' + [LEAD_COLS.join(','), ...rows.map((r) => LEAD_COLS.map((c) => cell(r[c])).join(','))].join('\n');
    return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="leads-${from}-${to}.csv"`, ...secure } });
  }
  return send(await query(env, from, to));
}

// Выгрузка заявок для аналитики рекламы: без имён и телефонов (их на сервере и нет — только хэши).
const LEAD_COLS = ['time', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'budget', 'need', 'city', 'status', 'deal_sum', 'status_time', 'sid'];
const STATUS_NAME = { q: 'целевой', n: 'нецелевой', d: 'сделка', c: 'созвон', x: 'не ответил' };
const almatyTimeFull = (ms) => (ms ? new Date(ms + 5 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : '');

// Старые заявки хранили только ссылку (обрезанную до 300 символов) — достаём метки из неё, сколько сохранилось.
function utmOf(saved) {
  if (saved.utm && Object.keys(saved.utm).length) return saved.utm;
  const out = {};
  try {
    const q = (saved.page || '').split('?')[1] || '';
    for (const part of q.split('&')) {
      const [k, v = ''] = part.split('=');
      if (!/^utm_/.test(k)) continue;
      let t = v.replace(/\+/g, ' ');
      for (;;) { try { out[k] = decodeURIComponent(t); break; } catch { t = t.replace(/%[0-9A-Fa-f]{0,2}$/, ''); if (!/%/.test(t)) { out[k] = t; break; } } } // обрезанная метка — сколько уцелело
    }
  } catch {}
  return out;
}

export async function leadRows(env, from, to) {
  if (!env.LEADS?.list) return [];
  const rows = [];
  let cursor;
  do {
    const page = await env.LEADS.list({ prefix: 'lead:', cursor });
    for (const k of page.keys) {
      let s;
      try { s = JSON.parse(await env.LEADS.get(k.name)); } catch { continue; }
      if (!s?.at) continue;
      const time = almatyTimeFull(s.at);
      const day = time.slice(0, 10);
      if (day < from || day > to) continue;
      const u = utmOf(s);
      rows.push({
        at: s.at, time, utm_source: u.utm_source || '', utm_medium: u.utm_medium || '', utm_campaign: u.utm_campaign || '',
        utm_content: u.utm_content || '', utm_term: u.utm_term || '', budget: s.budget || '', need: s.need || '',
        city: s.geo || '', status: STATUS_NAME[s.status] || '', deal_sum: s.dealSum || '', status_time: almatyTimeFull(s.statusAt), sid: s.sid || '',
      });
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return rows.sort((a, b) => a.at - b.at).map(({ at, ...r }) => r);
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function reportText(d, title) {
  const f = d.funnel;
  const line = (e, prev) => `${LABELS[e]}: <b>${f[e]}</b>` + (prev ? ` (${pct(f[e], f[prev])}% от предыдущего)` : '');
  const lines = [
    `📊 <b>${title}</b>`,
    '',
    line('visit'),
    line('start', 'visit'),
    line('q5', 'start'),
    line('lead', 'q5'),
    '',
    `Конверсия сайта: <b>${d.conv}%</b> (заявки / зашли)`,
  ];
  const top = d.byContent.filter((r) => r.k && r.visit).slice(0, 6);
  if (top.length) {
    lines.push('', '<b>По роликам</b> (зашли → заявки):');
    for (const r of top) lines.push(`${esc(r.k)}: ${r.visit} → ${r.lead} · ${r.conv}%`);
  }
  const cities = (d.byCity || []).filter((r) => r.lead).map((r) => `${esc(r.k || 'не определён')} — ${r.lead}`);
  if (cities.length) lines.push('', `<b>Заявки по городам</b> (примерно): ${cities.join(', ')}`);
  return lines.join('\n');
}

export async function dailyReport(env, fetchImpl = fetch, now = Date.now()) {
  if (!env.DB || !env.BOT_TOKEN || !env.CHAT_ID) return 'off';
  const day = almatyDay(now);
  const d = await query(env, day, day);
  if (!d.funnel.visit && !d.funnel.lead) return 'empty';
  const [y, m, dd] = day.split('-');
  const res = await fetchImpl(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: env.CHAT_ID, text: reportText(d, `Статистика за ${dd}.${m}.${y}`) + '\n#статистика', parse_mode: 'HTML', disable_notification: true }),
  }).catch(() => null);
  return res && res.ok ? 'ok' : 'error';
}
