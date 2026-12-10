import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { parseLead, formatLead, hashtags } from '../src/worker.js';

const env = { BOT_TOKEN: '123:TEST', CHAT_ID: '42' };
const good = { need: ['CRM-система', 'ИИ-агент'], niche: 'Клиника / медицина', size: '6–20', budget: '700 тыс. – 1,5 млн ₸', timing: 'В течение месяца', auto: ['Оплаты Kaspi'], now: ['1С'], wish: 'Заявки <теряются> & всё', name: 'Айдар', phone: '8 701 123 45 67', city: 'Алматы', contact: 'WhatsApp', utm: { utm_source: 'instagram', evil: 'x' } };
const post = (body, raw) => new Request('https://x.test/api/lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw ?? JSON.stringify(body) });
const tg = (ok = true) => { const calls = []; const f = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ ok }), { status: ok ? 200 : 400 }); }; f.calls = calls; return f; };

test('valid lead goes to Telegram with escaped text and WhatsApp button', async () => {
  const f = tg();
  const r = await worker.fetch(post(good), env, {}, f);
  assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true });
  assert.equal(f.calls.length, 1);
  const { url, body } = f.calls[0];
  assert.equal(url, 'https://api.telegram.org/bot123:TEST/sendMessage');
  assert.equal(body.chat_id, '42');
  assert.match(body.text, /Заявки &lt;теряются&gt; &amp; всё/);
  assert.match(body.text, /\+77011234567/);
  assert.match(body.text, /source=instagram/);
  assert.match(body.text, /<b>Бюджет:<\/b> 700 тыс\. – 1,5 млн ₸/);
  assert.match(body.text, /<b>Сроки:<\/b> В течение месяца/);
  assert.doesNotMatch(body.text, /evil/);
  assert.equal(body.reply_markup.inline_keyboard[0][0].url, 'https://wa.me/77011234567');
});

test('10-digit phone gets 7 prefix', () => { assert.equal(parseLead({ ...good, phone: '701 123 45 67' }).lead.digits, '77011234567'); });
test('rejects missing name / bad phone / empty need', () => {
  assert.ok(parseLead({ ...good, name: ' ' }).error);
  assert.ok(parseLead({ ...good, phone: '123' }).error);
  assert.ok(parseLead({ ...good, need: [] }).error);
});
test('honeypot filled: pretends ok, sends nothing', async () => { const f = tg(); const r = await worker.fetch(post({ ...good, website: 'spam' }), env, {}, f); assert.equal(r.status, 200); assert.equal(f.calls.length, 0); });
test('bad JSON -> 400, GET -> 405, too big -> 413', async () => {
  assert.equal((await worker.fetch(post(null, '{oops'), env, {}, tg())).status, 400);
  assert.equal((await worker.fetch(new Request('https://x.test/api/lead'), env, {}, tg())).status, 405);
  assert.equal((await worker.fetch(post({ ...good, wish: 'x'.repeat(20000) }), env, {}, tg())).status, 413);
});
test('Telegram refuses -> 502', async () => { assert.equal((await worker.fetch(post(good), env, {}, tg(false))).status, 502); });
test('no secrets -> 500', async () => { assert.equal((await worker.fetch(post(good), {}, {}, tg())).status, 500); });
test('long fields are cut', () => { const { lead } = parseLead({ ...good, name: 'a'.repeat(500) }); assert.equal(lead.name.length, 60); assert.ok(formatLead(lead).length < 4096); });

test('hashtags for filtering in the channel', () => {
  const { lead } = parseLead({ ...good, size: '26 и больше', budget: '1,5–3 млн ₸' });
  assert.equal(hashtags(lead), '#заявка #crm_система #ии_агент #бюджет_1_5_3_млн #команда_26_и_больше #срок_в_течение_месяца');
});

test('CORS: allowed site gets headers, others do not', async () => {
  const e = { ...env, ALLOWED_ORIGINS: 'https://me.github.io, https://other.kz/' };
  const pre = await worker.fetch(new Request('https://x.test/api/lead', { method: 'OPTIONS', headers: { origin: 'https://me.github.io' } }), e, {}, tg());
  assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), 'https://me.github.io');
  const r = await worker.fetch(new Request('https://x.test/api/lead', { method: 'POST', headers: { origin: 'https://other.kz', 'content-type': 'application/json' }, body: JSON.stringify(good) }), e, {}, tg());
  assert.equal(r.status, 200); assert.equal(r.headers.get('access-control-allow-origin'), 'https://other.kz');
  const bad = await worker.fetch(new Request('https://x.test/api/lead', { method: 'OPTIONS', headers: { origin: 'https://evil.com' } }), e, {}, tg());
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
});
