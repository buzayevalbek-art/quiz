import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/worker.js';
import { dailyReport, almatyDay, reportText, query, geoCity } from '../src/stats.js';

// База как в Cloudflare D1, но в памяти (встроенный SQLite из Node).
const d1 = () => {
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../migrations/', import.meta.url);
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(new URL(f, dir), 'utf8'));
  return {
    db,
    prepare: (sql) => ({
      bind: (...a) => ({
        run: async () => db.prepare(sql).run(...a),
        all: async () => ({ results: db.prepare(sql).all(...a).map((r) => ({ ...r })) }),
      }),
    }),
  };
};
const kv = () => { const m = new Map(); return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v), delete: async (k) => void m.delete(k), list: async ({ prefix }) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) }; };
const ORIGIN = 'https://buzayevalbek-art.github.io';
const makeEnv = (o = {}) => ({ BOT_TOKEN: '1:T', CHAT_ID: '-1001', ALLOWED_ORIGINS: ORIGIN, DB: d1(), LEADS: kv(), STATS_KEY: 'pass-123', TG_WEBHOOK_SECRET: 's', ...o });
const tg = () => { const calls = []; const f = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return new Response('{"ok":true,"result":{}}'); }; f.calls = calls; return f; };

const ev = (env, body, origin = ORIGIN) =>
  worker.fetch(new Request('https://w.test/api/ev', { method: 'POST', headers: { 'content-type': 'text/plain', origin }, body: JSON.stringify(body) }), env, {}, tg());
const data = (env, key, qs = '') => worker.fetch(new Request('https://w.test/stats/data' + qs, { headers: { 'x-stats-key': key, 'cf-connecting-ip': '9.9.9.9' } }), env, {}, tg());
const lead = { need: ['CRM-система'], niche: 'Салон', size: '1–3', budget: 'До 300 тыс. ₸', name: 'Айгерим', phone: '87011234567', city: '', contact: 'WhatsApp', page: 'https://x', utm: { utm_source: 'ig', utm_content: 'poteryal_zayavki_v2' } };

test('events: counted once per visitor per day, only from our site, only known steps', async () => {
  const env = makeEnv();
  const a = { sid: 'aaaaaaaa-1', src: 'ig', content: 'vyruchka_rastet_v2' };
  assert.equal((await ev(env, { ...a, ev: 'visit' })).status, 204);
  assert.equal((await ev(env, { ...a, ev: 'visit' })).status, 204); // повтор
  assert.equal((await ev(env, { ...a, ev: 'start' })).status, 204);
  assert.equal((await ev(env, { ...a, ev: 'visit' }, 'https://evil.test')).status, 403);
  assert.equal((await ev(env, { ...a, ev: 'hack' })).status, 400);
  assert.equal((await ev(env, { ...a, ev: 'lead' })).status, 400); // заявки страница сама не добавляет
  assert.equal((await ev(env, { sid: 'bad id!', ev: 'visit' })).status, 400);
  const rows = env.DB.db.prepare('SELECT ev FROM ev ORDER BY ev').all().map((r) => r.ev);
  assert.deepEqual(rows, ['start', 'visit']);
});

test('lead from the quiz is counted by the server with the ad creative', async () => {
  const env = makeEnv();
  const r = await worker.fetch(new Request('https://w.test/api/lead', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ ...lead, sid: 'bbbbbbbb-2' }) }), env, {}, tg());
  assert.equal(r.status, 200);
  const row = env.DB.db.prepare('SELECT * FROM ev').get();
  assert.equal(row.ev, 'lead'); assert.equal(row.sid, 'bbbbbbbb-2'); assert.equal(row.content, 'poteryal_zayavki_v2'); assert.equal(row.src, 'ig');
  assert.equal(row.day, almatyDay());
});

test('stats: password required, funnel and conversion by creative', async () => {
  const env = makeEnv();
  for (let i = 0; i < 10; i++) await ev(env, { sid: `visitor-${i}0`, ev: 'visit', src: 'ig', content: i < 6 ? 'A' : 'B' });
  for (let i = 0; i < 5; i++) await ev(env, { sid: `visitor-${i}0`, ev: 'start', src: 'ig', content: 'A' });
  for (let i = 0; i < 2; i++) await ev(env, { sid: `visitor-${i}0`, ev: 'q5', src: 'ig', content: 'A' });
  await worker.fetch(new Request('https://w.test/api/lead', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ ...lead, sid: 'visitor-00', utm: { utm_source: 'ig', utm_content: 'A' } }) }), env, {}, tg());

  assert.equal((await data(env, 'wrong')).status, 401);
  const r = await data(env, 'pass-123');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const d = await r.json();
  assert.deepEqual(d.funnel, { visit: 10, start: 5, q2: 0, q3: 0, q4: 0, q5: 2, lead: 1 });
  assert.equal(d.conv, 10);
  const A = d.byContent.find((x) => x.k === 'A');
  assert.equal(A.visit, 6); assert.equal(A.lead, 1); assert.equal(A.conv, 16.7);
  assert.equal(d.byDay.length, 1);
});

test('stats: password guessing is stopped after 10 wrong tries', async () => {
  const env = makeEnv();
  for (let i = 0; i < 10; i++) assert.equal((await data(env, 'guess' + i)).status, 401);
  assert.equal((await data(env, 'pass-123')).status, 429);
});

test('stats page itself has no data and is not indexed', async () => {
  const r = await worker.fetch(new Request('https://w.test/stats'), makeEnv(), {}, tg());
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-robots-tag'), 'noindex');
  const html = await r.text();
  assert.match(html, /Статистика/);
  assert.doesNotMatch(html, /pass-123/);
});

test('daily report goes to the channel with funnel and creatives', async () => {
  const env = makeEnv();
  await ev(env, { sid: 'cccccccc-1', ev: 'visit', content: 'zarabotal_vchera_v2' });
  await ev(env, { sid: 'cccccccc-1', ev: 'start', content: 'zarabotal_vchera_v2' });
  const f = tg();
  assert.equal(await dailyReport(env, f), 'ok');
  const msg = f.calls[0].body;
  assert.equal(msg.chat_id, '-1001'); assert.equal(msg.parse_mode, 'HTML');
  assert.match(msg.text, /Зашли на сайт: <b>1<\/b>/);
  assert.match(msg.text, /Начали опрос: <b>1<\/b> \(100% от предыдущего\)/);
  assert.match(msg.text, /zarabotal_vchera_v2: 1 → 0 · 0%/);
  const empty = makeEnv();
  assert.equal(await dailyReport(empty, tg()), 'empty'); // в пустой день не спамим
});

test('report escapes creative names', () => {
  const d = { funnel: { visit: 1, start: 0, q2: 0, q3: 0, q4: 0, q5: 0, lead: 0 }, conv: 0, byContent: [{ k: '<b>x</b>', visit: 1, lead: 0, conv: 0 }] };
  assert.match(reportText(d, 't'), /&lt;b&gt;x&lt;\/b&gt;/);
});

// Запрос с «городом» от Cloudflare (в настоящем сервере это request.cf).
const withCf = (req, cf) => { Object.defineProperty(req, 'cf', { value: cf }); return req; };

test('city: translated to Russian, foreign country marked, empty when unknown', () => {
  assert.equal(geoCity({ cf: { city: 'Aktobe', country: 'KZ' } }), 'Актобе');
  assert.equal(geoCity({ cf: { city: 'Novosibirsk', country: 'RU' } }), 'Novosibirsk (RU)');
  assert.equal(geoCity({ cf: { region: 'Mangystau', country: 'KZ' } }), 'Mangystau');
  assert.equal(geoCity({}), '');
});

test('city: stored with steps and lead, shown in stats and export but not in the lead message', async () => {
  const env = makeEnv();
  const f = tg();
  const evReq = (sid, ev, city) => withCf(new Request('https://w.test/api/ev', { method: 'POST', headers: { origin: ORIGIN }, body: JSON.stringify({ sid, ev, content: 'A' }) }), { city, country: 'KZ' });
  await worker.fetch(evReq('dddddddd-1', 'visit', 'Shymkent'), env, {}, f);
  await worker.fetch(evReq('dddddddd-2', 'visit', 'Almaty'), env, {}, f);
  const leadReq = withCf(new Request('https://w.test/api/lead', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ ...lead, sid: 'dddddddd-1', event_id: 'ev-dddddddd' }) }), { city: 'Shymkent', country: 'KZ' });
  assert.equal((await worker.fetch(leadReq, env, {}, f)).status, 200);
  const msg = f.calls.find((c) => c.url.includes('sendMessage')).body.text;
  assert.doesNotMatch(msg, /Город|Шымкент|примерно/);
  assert.equal((await (await leadsReq(env, 'pass-123')).json()).leads[0].city, 'Шымкент'); // в выгрузке город остаётся
  const d = await (await data(env, 'pass-123')).json();
  assert.deepEqual(d.byCity.map((r) => [r.k, r.visit, r.lead]), [['Шымкент', 1, 1], ['Алматы', 1, 0]]);
  assert.match(reportText(d, 't'), /Заявки по городам<\/b> \(примерно\): Шымкент — 1/);
});

const leadsReq = (env, key, qs = '') => worker.fetch(new Request('https://w.test/stats/leads' + qs, { headers: { 'x-stats-key': key, 'cf-connecting-ip': '9.9.9.9' } }), env, {}, tg());

test('leads export: password required, full UTM, status and sum, no name or phone; CSV too', async () => {
  const env = makeEnv();
  const longTerm = '30-50//KZ вся страна//Бизнес//Stories+Reels//' + 'x'.repeat(40);
  const body = { ...lead, event_id: 'ev-aaaaaaaa', sid: 'cccccccc-3', utm: { utm_source: 'ig', utm_medium: 'paid', utm_campaign: 'CRM//Казахстан широкая//Сайт//20$//19.12', utm_content: 'zarabotal_vchera_v2', utm_term: longTerm } };
  await worker.fetch(new Request('https://w.test/api/lead', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify(body) }), env, {}, tg());
  const k = 'lead:ev-aaaaaaaa'; const s = JSON.parse(env.LEADS.m.get(k)); s.status = 'd'; s.dealSum = 400000; s.statusAt = Date.now(); env.LEADS.m.set(k, JSON.stringify(s));
  // старая заявка: только обрезанная ссылка
  env.LEADS.m.set('lead:old-12345678', JSON.stringify({ page: 'https://q/?utm_source=ig&utm_campaign=CRM%2F%2F15.12&utm_term=30-50%2F%2FKZ+%D0%B2%D1', budget: 'До 300 тыс. ₸', need: 'CRM-система', status: 'q', at: Date.now() - 1000 }));
  assert.equal((await leadsReq(env, 'wrong')).status, 401);
  const r = await (await leadsReq(env, 'pass-123')).json();
  assert.equal(r.leads.length, 2);
  const [old, cur] = r.leads;
  assert.equal(old.utm_campaign, 'CRM//15.12'); assert.equal(old.utm_term, '30-50//KZ в'); assert.equal(old.status, 'целевой'); assert.equal(old.utm_content, '');
  assert.equal(cur.utm_content, 'zarabotal_vchera_v2'); assert.equal(cur.utm_term, longTerm.slice(0, 100));
  assert.equal(cur.status, 'сделка'); assert.equal(cur.deal_sum, 400000); assert.equal(cur.sid, 'cccccccc-3'); assert.equal(cur.budget, 'До 300 тыс. ₸');
  const all = JSON.stringify(r);
  assert.doesNotMatch(all, /Айгерим|7011234567|Салон/);
  const csv = await leadsReq(env, 'pass-123', '?format=csv');
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  const bytes = new Uint8Array(await csv.clone().arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]); // чтобы Excel открыл кириллицу
  const text = await csv.text();
  assert.match(text, /^time,utm_source,/); assert.match(text, /zarabotal_vchera_v2/);
  assert.equal((await (await leadsReq(env, 'pass-123', '?from=2000-01-01&to=2000-01-02')).json()).leads.length, 0);
  for (const [c, name] of [['c', 'созвон'], ['x', 'не ответил']]) {
    const v = JSON.parse(env.LEADS.m.get(k)); v.status = c; env.LEADS.m.set(k, JSON.stringify(v));
    assert.equal((await (await leadsReq(env, 'pass-123')).json()).leads[1].status, name);
  }
});
