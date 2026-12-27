import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker from '../src/worker.js';
import { parseSum } from '../src/statuses.js';

const h = (v) => createHash('sha256').update(v).digest('hex');
const ID = 'ev-12345678';
const kv = () => {
  const m = new Map();
  return { m, get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => void m.set(k, v), delete: async (k) => void m.delete(k),
    list: async ({ prefix }) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) };
};
const makeEnv = (over = {}) => ({ BOT_TOKEN: '1:T', CHAT_ID: '-1001', CAPI_TOKEN: 'EAA', PIXEL_ID: '111', TG_WEBHOOK_SECRET: 'sec', LEADS: kv(), ...over });

// Поддельные Telegram и Meta: запоминают все вызовы.
const fake = ({ status = 'administrator' } = {}) => {
  const calls = [];
  const f = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    const method = url.includes('graph.facebook.com') ? 'META' : url.split('/').pop();
    calls.push({ method, body });
    const result = method === 'getChatMember' ? { status } : method === 'getMe' ? { id: 99 } : method === 'sendMessage' ? { message_id: 500 } : true;
    return new Response(JSON.stringify({ ok: true, result }));
  };
  f.calls = calls;
  f.of = (m) => calls.filter((c) => c.method === m);
  return f;
};

const lead = { need: ['CRM-система'], niche: 'Салон', size: '1–3', budget: 'До 300 тыс. ₸', name: 'Айгерим', phone: '87011234567', city: 'Алматы', contact: 'WhatsApp', event_id: ID, page: 'https://me.github.io/quiz/' };
const submit = (env, f) => worker.fetch(new Request('https://x.test/api/lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(lead) }), env, {}, f);
const hook = (env, f, update, secret = 'sec') =>
  worker.fetch(new Request('https://x.test/tg/webhook', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secret }, body: JSON.stringify(update) }), env, {}, f);

const channelMsg = {
  chat: { id: -1001 }, message_id: 77, text: '🆕 Заявка с опросника\n\nИмя: Айгерим\n#заявка',
  entities: [{ type: 'bold', offset: 3, length: 19 }],
  reply_markup: { inline_keyboard: [[{ text: 'Написать в WhatsApp', url: 'https://wa.me/77011234567' }], [{ text: '✅ Целевой', callback_data: `s:q:${ID}` }]] },
};
const press = (code, from = { id: 5, first_name: 'Альбек' }) => ({ callback_query: { id: 'cq1', from, data: `s:${code}:${ID}`, message: channelMsg } });

test('lead: buttons under the message, only hashed data stored for 90 days', async () => {
  const env = makeEnv(); const f = fake();
  assert.equal((await submit(env, f)).status, 200);
  const kb = f.of('sendMessage')[0].body.reply_markup.inline_keyboard;
  assert.equal(kb[0][0].url, 'https://wa.me/77011234567');
  assert.deepEqual(kb.slice(1).map((r) => r.map((b) => b.callback_data)), [[`s:c:${ID}`, `s:x:${ID}`], [`s:q:${ID}`, `s:n:${ID}`, `s:d:${ID}`]]);
  const saved = env.LEADS.m.get('lead:' + ID);
  assert.ok(saved);
  assert.doesNotMatch(saved, /Айгерим|7011234567|Алматы/);
  assert.deepEqual(JSON.parse(saved).user_data.ph, [h('77011234567')]);
});

test('webhook rejects wrong secret', async () => {
  const env = makeEnv(); const f = fake();
  assert.equal((await hook(env, f, press('q'), 'wrong')).status, 403);
  assert.equal(f.calls.length, 0);
});

const LBL = { c: '📞 Созвон', x: '🔇 Не ответил', q: '✅ Целевой', n: '❌ Нецелевой', d: '💰 Сделка' };
const KB = (cur) => [[{ text: 'Написать в WhatsApp', url: 'https://wa.me/77011234567' }], ...[['c', 'x'], ['q', 'n', 'd']].map((row) => row.map((c) => ({ text: (c === cur ? '• ' : '') + LBL[c], callback_data: `s:${c}:${ID}` })))];
// Сообщение в канале после редактирования ботом — для следующего нажатия.
const after = (edit) => ({ ...channelMsg, text: edit.text, entities: edit.entities, reply_markup: edit.reply_markup });
const pressOn = (msg, code) => ({ callback_query: { id: 'cq', from: { id: 5, first_name: 'Альбек' }, data: `s:${code}:${ID}`, message: msg } });

test('«Целевой»: QualifiedLead to Meta, status block, buttons stay with mark, same press ignored', async () => {
  const env = makeEnv(); const f = fake();
  await submit(env, fake());
  assert.equal((await hook(env, f, press('q'))).status, 200);
  const meta = f.of('META');
  assert.equal(meta.length, 1);
  const e = meta[0].body.data[0];
  assert.equal(e.event_name, 'QualifiedLead'); assert.equal(e.event_id, `${ID}-q`);
  assert.deepEqual(e.user_data.ph, [h('77011234567')]);
  const edit = f.of('editMessageText')[0].body;
  assert.equal(edit.message_id, 77);
  assert.match(edit.text, /#заявка\n\n✅ Целевой — Альбек, .*\nFacebook: «Целевой» ✓\n#статус_целевой$/);
  assert.deepEqual(edit.entities, channelMsg.entities);
  assert.deepEqual(edit.reply_markup.inline_keyboard, KB('q'));
  assert.equal(f.of('answerCallbackQuery')[0].body.text, 'Отмечено: целевой');
  const f2 = fake(); await hook(env, f2, pressOn(after(edit), 'q'));
  assert.equal(f2.of('META').length, 0); assert.equal(f2.of('editMessageText').length, 0);
  assert.equal(f2.of('answerCallbackQuery')[0].body.text, 'Уже отмечено: целевой');
});

test('status can be changed: целевой → нецелевой → целевой, each Facebook event only once, one status block', async () => {
  const env = makeEnv(); await submit(env, fake());
  const f1 = fake(); await hook(env, f1, press('q'));
  const f2 = fake(); await hook(env, f2, pressOn(after(f1.of('editMessageText')[0].body), 'n'));
  assert.equal(f2.of('META').length, 0); // «Нецелевой» в Facebook не уходит
  const e2 = f2.of('editMessageText')[0].body;
  assert.equal((e2.text.match(/#статус_/g) || []).length, 1);
  assert.match(e2.text, /❌ Нецелевой — Альбек.*\nFacebook: «Целевой» ✓\nИстория: целевой .* → нецелевой .*\n#статус_нецелевой$/);
  assert.ok(e2.text.startsWith(channelMsg.text + '\n\n❌'));
  assert.deepEqual(e2.reply_markup.inline_keyboard, KB('n'));
  assert.equal(f2.of('answerCallbackQuery')[0].body.text, 'Изменено: нецелевой');
  const f3 = fake(); await hook(env, f3, pressOn(after(e2), 'q'));
  assert.equal(f3.of('META').length, 0); // «Целевой» уже уходил — повторно не шлём
  assert.match(f3.of('editMessageText')[0].body.text, /История: целевой .* → нецелевой .* → целевой .*\n#статус_целевой$/);
});

test('only channel admins can set a status', async () => {
  const env = makeEnv(); await submit(env, fake());
  const f = fake({ status: 'member' });
  await hook(env, f, press('q'));
  assert.equal(f.of('META').length, 0); assert.equal(f.of('editMessageText').length, 0);
  assert.match(f.of('answerCallbackQuery')[0].body.text, /администратор/);
});

test('«Нецелевой» and «Не ответил»: only a mark, nothing to Meta', async () => {
  const env = makeEnv(); await submit(env, fake());
  const f = fake(); await hook(env, f, press('n'));
  assert.equal(f.of('META').length, 0);
  const e = f.of('editMessageText')[0].body;
  assert.match(e.text, /❌ Нецелевой — Альбек, [^\n]*\n#статус_нецелевой$/);
  const g = fake(); await hook(env, g, pressOn(after(e), 'x'));
  assert.equal(g.of('META').length, 0);
  assert.match(g.of('editMessageText')[0].body.text, /🔇 Не ответил — Альбек.*\nИстория: нецелевой .* → не ответил .*\n#статус_не_ответил$/);
  assert.deepEqual(g.of('editMessageText')[0].body.reply_markup.inline_keyboard, KB('x'));
});

test('«Созвон»: Schedule to Meta once, with event time of the press and lead user data', async () => {
  const env = makeEnv(); await submit(env, fake());
  const t0 = Math.floor(Date.now() / 1000);
  const f = fake(); await hook(env, f, press('c'));
  const meta = f.of('META');
  assert.equal(meta.length, 1);
  const e = meta[0].body.data[0];
  assert.equal(e.event_name, 'Schedule'); assert.equal(e.event_id, `${ID}-c`);
  assert.ok(e.event_time >= t0); assert.deepEqual(e.user_data.ph, [h('77011234567')]);
  const ed = f.of('editMessageText')[0].body;
  assert.match(ed.text, /📞 Созвон — Альбек.*\nFacebook: «Созвон» ✓\n#статус_созвон$/);
  assert.deepEqual(ed.reply_markup.inline_keyboard, KB('c'));
  const g = fake(); await hook(env, g, pressOn(after(ed), 'x'));
  const k = fake(); await hook(env, k, pressOn(after(g.of('editMessageText')[0].body), 'c'));
  assert.equal(k.of('META').length, 0); // повторно Schedule не шлём
});

test('«Созвон» on a lead older than 7 days: not sent to Meta, says why', async () => {
  const env = makeEnv(); await submit(env, fake());
  const s = JSON.parse(env.LEADS.m.get('lead:' + ID)); s.at = Date.now() - 8 * 86400e3; env.LEADS.m.set('lead:' + ID, JSON.stringify(s));
  const f = fake(); await hook(env, f, press('c'));
  assert.equal(f.of('META').length, 0);
  assert.match(f.of('editMessageText')[0].body.text, /Facebook: «Созвон» — не отправлено, заявке больше 7 дней/);
});

test('«Сделка» after «Целевой» + reply with sum → Purchase in KZT once, reply removed', async () => {
  const env = makeEnv(); await submit(env, fake());
  const f0 = fake(); await hook(env, f0, press('q'));
  const f = fake(); await hook(env, f, pressOn(after(f0.of('editMessageText')[0].body), 'd'));
  assert.equal(f.of('META').length, 0); // «Целевой» уже отправлен
  const dealMsg = after(f.of('editMessageText')[0].body);
  assert.match(dealMsg.text, /Ответьте на эту заявку суммой/);
  assert.equal(env.LEADS.m.get('deal:-1001:77'), ID);

  const bad = fake();
  await hook(env, bad, { channel_post: { chat: { id: -1001 }, message_id: 90, text: 'скоро', reply_to_message: dealMsg } });
  assert.equal(bad.of('META').length, 0); assert.match(bad.of('sendMessage')[0].body.text, /Не понял сумму/);

  const g = fake();
  await hook(env, g, { channel_post: { chat: { id: -1001 }, message_id: 91, text: '450 000 тг', reply_to_message: dealMsg } });
  const e = g.of('META')[0].body.data[0];
  assert.equal(e.event_name, 'Purchase'); assert.equal(e.event_id, `${ID}-d`);
  assert.equal(e.custom_data.value, 450000); assert.equal(e.custom_data.currency, 'KZT');
  const t = g.of('editMessageText')[0].body.text;
  assert.match(t, /💰 Сделка — Альбек.*\nFacebook: «Целевой» ✓, «Сделка» ✓\nСумма сделки: 450 000 ₸\nИстория: целевой .* → сделка .*\n#статус_сделка$/);
  assert.doesNotMatch(t, /Ответьте на эту заявку/);
  assert.deepEqual(g.of('editMessageText')[0].body.reply_markup.inline_keyboard, KB('d'));
  assert.equal(g.of('deleteMessage')[0].body.message_id, 91);
  assert.equal(env.LEADS.m.has('deal:-1001:77'), false);

  const again = fake();
  await hook(env, again, { channel_post: { chat: { id: -1001 }, message_id: 92, text: '1000', reply_to_message: dealMsg } });
  assert.equal(again.calls.length, 0); // повторный ответ по закрытой сделке игнорируется
});

test('«Сделка» straight away also sends «Целевой»', async () => {
  const env = makeEnv(); await submit(env, fake());
  const f = fake(); await hook(env, f, press('d'));
  assert.deepEqual(f.of('META').map((c) => c.body.data[0].event_name), ['QualifiedLead']);
  assert.equal(f.of('answerCallbackQuery')[0].body.text, 'Отмечено. Ответьте на заявку суммой');
});

test('other channel posts are ignored', async () => {
  const env = makeEnv(); const f = fake();
  await hook(env, f, { channel_post: { chat: { id: -1001 }, message_id: 5, text: 'Привет' } });
  assert.equal(f.calls.length, 0);
});

test('setup: protected by key, registers webhook with secret', async () => {
  const env = makeEnv(); const f = fake();
  assert.equal((await worker.fetch(new Request('https://x.test/tg/setup', { method: 'POST', headers: { 'x-setup-key': 'no' } }), env, {}, f)).status, 403);
  const r = await worker.fetch(new Request('https://x.test/tg/setup', { method: 'POST', headers: { 'x-setup-key': 'sec' } }), env, {}, f);
  assert.equal(r.status, 200);
  const sw = f.of('setWebhook')[0].body;
  assert.equal(sw.url, 'https://x.test/tg/webhook'); assert.equal(sw.secret_token, 'sec');
  assert.deepEqual(sw.allowed_updates, ['callback_query', 'channel_post']);
});

test('parseSum', () => {
  assert.equal(parseSum('450000'), 450000);
  assert.equal(parseSum('1 250 000 ₸'), 1250000);
  assert.equal(parseSum('99,5'), 99.5);
  assert.equal(parseSum('сто'), 0);
  assert.equal(parseSum('-5'), 0);
});

const submitFrom = (env, f, ip, phone) =>
  worker.fetch(new Request('https://x.test/api/lead', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify({ ...lead, event_id: undefined, phone }) }), env, {}, f);

test('spam limit: 5 leads per hour from one address, then 429 and nothing sent', async () => {
  const env = makeEnv(); const f = fake();
  for (let i = 0; i < 5; i++) assert.equal((await submitFrom(env, f, '1.2.3.4', `870100000${10 + i}`)).status, 200);
  const r = await submitFrom(env, f, '1.2.3.4', '87019999999');
  assert.equal(r.status, 429);
  assert.equal(f.of('sendMessage').length, 5);
  assert.equal((await submitFrom(env, f, '5.6.7.8', '87019999999')).status, 200); // другой адрес проходит
  const keys = [...env.LEADS.m.keys()].join(' ');
  assert.doesNotMatch(keys, /1\.2\.3\.4|7019999999/); // адрес и номер не хранятся открыто
});

test('spam limit: same phone — 2 per day, third looks accepted but is not posted', async () => {
  const env = makeEnv(); const f = fake();
  for (const ip of ['1.1.1.1', '2.2.2.2']) assert.equal((await submitFrom(env, f, ip, '87011234567')).status, 200);
  const r = await submitFrom(env, f, '3.3.3.3', '+7 701 123 45 67');
  assert.equal(r.status, 200); assert.equal((await r.json()).ok, true);
  assert.equal(f.of('sendMessage').length, 2);
});

test('old lead marked «Целевой» before: reply «кнопки» brings buttons back, then «Сделка» works', async () => {
  const env = makeEnv(); await submit(env, fake());
  // Так заявка выглядела по старым правилам: статус дописан, кнопок статусов нет.
  const saved = JSON.parse(env.LEADS.m.get('lead:' + ID)); saved.status = 'q'; saved.statusAt = Date.now();
  env.LEADS.m.set('lead:' + ID, JSON.stringify(saved));
  const oldText = '🆕 Заявка с опросника\n\nИмя: Айгерим\nТелефон: +77011234567\n#заявка';
  const old = { chat: { id: -1001 }, message_id: 77, text: oldText + '\n\n✅ Целевой — Альбек, 15.12 10:05 · отправлено в Facebook\n#статус_целевой',
    reply_markup: { inline_keyboard: [[{ text: 'Написать в WhatsApp', url: 'https://wa.me/77011234567' }]] } };
  const f = fake();
  await hook(env, f, { channel_post: { chat: { id: -1001 }, message_id: 95, text: 'Кнопки', reply_to_message: old } });
  const edit = f.of('editMessageText')[0].body;
  assert.ok(edit.text.startsWith(oldText + '\n\n✅ Целевой'));
  assert.equal((edit.text.match(/#статус_/g) || []).length, 1);
  assert.match(edit.text, /Facebook: «Целевой» ✓/);
  assert.deepEqual(edit.reply_markup.inline_keyboard, KB('q'));
  assert.equal(f.of('deleteMessage')[0].body.message_id, 95);
  assert.equal(f.of('META').length, 0);
  const g = fake(); await hook(env, g, pressOn({ ...old, text: edit.text, reply_markup: edit.reply_markup }, 'd'));
  assert.equal(g.of('META').length, 0); // «Целевой» уже был отправлен раньше
  assert.match(g.of('editMessageText')[0].body.text, /Ответьте на эту заявку суммой/);
});

test('«кнопки» on an unknown message: polite answer, nothing changed', async () => {
  const env = makeEnv(); const f = fake();
  await hook(env, f, { channel_post: { chat: { id: -1001 }, message_id: 96, text: 'кнопки', reply_to_message: { chat: { id: -1001 }, message_id: 5, text: 'Привет' } } });
  assert.equal(f.of('editMessageText').length, 0);
  assert.match(f.of('sendMessage')[0].body.text, /Не нашёл данные/);
});

test('creative line stays after every status button', async () => {
  const env = makeEnv(); const f = fake();
  await worker.fetch(new Request('https://x.test/api/lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...lead, utm: { utm_source: 'ig', utm_content: 'ves_biznes_v1' } }) }), env, {}, f);
  const sent = f.of('sendMessage')[0].body;
  const text = sent.text.replace(/<[^>]+>/g, ''); // Telegram возвращает текст без разметки
  const LINE = 'Ролик: Крео 1, Весь бизнес на одном экране\n';
  assert.ok(text.includes(LINE));
  const at = text.indexOf('Ролик:');
  let msg = { chat: { id: -1001 }, message_id: 77, text, entities: [{ type: 'bold', offset: at, length: 6 }], reply_markup: sent.reply_markup };
  for (const c of ['c', 'x', 'q', 'n', 'd']) {
    const g = fake(); await hook(env, g, pressOn(msg, c));
    const e = g.of('editMessageText')[0].body;
    assert.ok(e.text.startsWith(text + '\n\n'), c);
    assert.equal(e.text.split('Ролик:').length, 2);
    assert.deepEqual(e.entities, [{ type: 'bold', offset: at, length: 6 }]);
    msg = { ...msg, text: e.text, entities: e.entities, reply_markup: e.reply_markup };
  }
});
