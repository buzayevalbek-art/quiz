// Кнопки статусов под заявкой в Telegram-канале. Статус можно менять, кнопки остаются под заявкой.
//   «Созвон»      → согласился на созвон / созвонились: в Facebook уходит Schedule (один раз, только если заявке ≤ 7 дней)
//   «Не ответил»  → 3 касания за 3 дня без ответа: только отметка, в Facebook ничего не уходит
//   «Целевой»     → в Facebook уходит QualifiedLead (один раз на заявку)
//   «Нецелевой»   → ответил, но не подходит / фейк: только отметка, в Facebook ничего не уходит
//   «Сделка»      → если «Целевой» ещё не отправлялся — отправляется; бот просит ответить на заявку суммой,
//                   после ответа в Facebook уходит Purchase с этой суммой (KZT), один раз на заявку.
// Отозвать уже отправленное событие Facebook не даёт. Время события — момент нажатия.
// Под заявкой один блок статуса: он перерисовывается при каждом изменении (текущий статус, что ушло в Facebook, история, хэштег).
// Нажимать могут только администраторы канала. Telegram присылает нажатия на /tg/webhook,
// проверяем секрет TG_WEBHOOK_SECRET. Один раз подключить: POST /tg/setup с заголовком x-setup-key.

import { postCapi } from './worker.js';

const STATUS = {
  q: { name: 'целевой', label: '✅ Целевой', tag: '#статус_целевой', event: 'QualifiedLead' },
  n: { name: 'нецелевой', label: '❌ Нецелевой', tag: '#статус_нецелевой' },
  c: { name: 'созвон', label: '📞 Созвон', tag: '#статус_созвон', event: 'Schedule', maxAgeDays: 7 },
  x: { name: 'не ответил', label: '🔇 Не ответил', tag: '#статус_не_ответил' },
  d: { name: 'сделка', label: '💰 Сделка', tag: '#статус_сделка' },
};

// Текущий статус помечен «•», остальные можно нажать, чтобы поменять.
// Два ряда: сначала «на связи / пропал», потом прежние три. Возвращает ряды кнопок.
export const statusKeyboard = (id, current = '') =>
  [['c', 'x'], ['q', 'n', 'd']].map((row) => row.map((c) => ({ text: (c === current ? '• ' : '') + STATUS[c].label, callback_data: `s:${c}:${id}` })));

const tg = async (env, method, body, fetchImpl) => {
  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return await res.json().catch(() => ({ ok: false }));
  } catch (e) {
    return { ok: false, description: String(e) };
  }
};

const almatyTime = (ms = Date.now()) =>
  new Date(ms).toLocaleString('ru-RU', { timeZone: 'Asia/Almaty', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '');

// Кнопки-ссылки (WhatsApp) сохраняем как были.
const linkRows = (markup) => (markup?.inline_keyboard || []).map((row) => row.filter((b) => b.url)).filter((row) => row.length);
const pretty = (n) => Number(n).toLocaleString('ru-RU').replace(/[\s\u00a0\u202f]/g, ' ');
const mark = (r) => (r === 'ok' ? '✓' : r === 'off' ? '(Facebook не подключён)' : r === 'old' ? '— не отправлено, заявке больше 7 дней' : '✗ не принял');

// Где в тексте заявки заканчивается сама заявка и начинается блок статуса.
function baseLength(saved, text) {
  if (Number.isInteger(saved.baseLen)) return saved.baseLen;
  let cut = text.length;
  if (saved.status) for (const st of Object.values(STATUS)) { const i = text.lastIndexOf('\n\n' + st.label); if (i >= 0 && i < cut) cut = i; }
  return cut;
}

export function statusBlock(saved) {
  const st = STATUS[saved.status];
  const lines = ['', '', `${st.label} — ${saved.statusBy || 'админ'}, ${almatyTime(saved.statusAt)}`];
  const m = saved.meta || {};
  const fb = [];
  if (m.q) fb.push(`«Целевой» ${mark(m.q)}`);
  if (m.c) fb.push(`«Созвон» ${mark(m.c)}`);
  if (m.n) fb.push(`«Нецелевой» ${mark(m.n)}`); // заявки, отмеченные до 22.12
  if (m.d) fb.push(`«Сделка» ${mark(m.d)}`);
  if (fb.length) lines.push('Facebook: ' + fb.join(', '));
  if (saved.dealSum) lines.push(`Сумма сделки: ${pretty(saved.dealSum)} ₸`);
  if (saved.status === 'd' && !saved.dealSum) lines.push('↩️ Ответьте на эту заявку суммой сделки, например: 450000');
  const hist = saved.hist || [];
  if (hist.length > 1) lines.push('История: ' + hist.map((h) => `${STATUS[h.c].name} ${almatyTime(h.at)}`).join(' → '));
  lines.push(st.tag);
  return lines.join('\n');
}

// Перерисовать блок статуса под заявкой, сохранив оформление самой заявки и кнопку WhatsApp.
async function renderStatus(env, msg, saved, id, fetchImpl) {
  const full = msg.text || '';
  const base = Math.min(baseLength(saved, full), full.length);
  saved.baseLen = base;
  const body = { chat_id: msg.chat.id, message_id: msg.message_id, text: full.slice(0, base) + statusBlock(saved), disable_web_page_preview: true };
  if (msg.entities) body.entities = msg.entities.filter((e) => e.offset + e.length <= base && e.type !== 'hashtag');
  body.reply_markup = { inline_keyboard: [...linkRows(msg.reply_markup), ...statusKeyboard(id, saved.status)] };
  const r = await tg(env, 'editMessageText', body, fetchImpl);
  if (!r.ok) console.log('edit failed:', r.description);
  return r;
}

const statusEvent = (saved, name, eventId, custom = {}) => ({
  event_name: name,
  event_time: Math.floor(Date.now() / 1000),
  action_source: 'website',
  event_source_url: saved.page || undefined,
  event_id: eventId,
  user_data: saved.user_data,
  custom_data: { content_name: 'Опросник', content_category: saved.budget || undefined, need: saved.need || undefined, ...custom },
});


export async function onCallback(env, cq, fetchImpl) {
  const answer = (text) => tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text, show_alert: false }, fetchImpl);
  const m = /^s:([qndcx]):([A-Za-z0-9-]{8,40})$/.exec(cq.data || '');
  const msg = cq.message;
  if (!m || !msg || String(msg.chat?.id) !== String(env.CHAT_ID)) return answer('Неизвестная кнопка');
  const [, code, id] = m;

  const member = await tg(env, 'getChatMember', { chat_id: msg.chat.id, user_id: cq.from.id }, fetchImpl);
  if (!member.ok || !['creator', 'administrator'].includes(member.result?.status)) return answer('Статус могут ставить только администраторы канала');

  const raw = await env.LEADS.get('lead:' + id);
  if (!raw) return answer('Данные заявки не найдены (хранятся 90 дней)');
  const saved = JSON.parse(raw);
  if (saved.status === code) return answer(code === 'd' && !saved.dealSum ? 'Ответьте на заявку суммой сделки' : 'Уже отмечено: ' + STATUS[code].name);

  const who = [cq.from.first_name, cq.from.last_name].filter(Boolean).join(' ') || 'админ';
  const before = saved.status;
  saved.meta = saved.meta || {};
  if (before === 'q') saved.meta.q = saved.meta.q || 'ok'; // заявки, отмеченные до этой версии
  const send = async (c) => {
    if (saved.meta[c]) return;
    const max = STATUS[c].maxAgeDays;
    if (max && Date.now() - (saved.at || 0) > max * 86400e3) { saved.meta[c] = 'old'; return; } // Meta уже не привяжет к рекламе
    saved.meta[c] = await postCapi(env, statusEvent(saved, STATUS[c].event, `${id}-${c}`), fetchImpl);
  };
  if (code === 'q' || code === 'd') await send('q'); // сделка — это тоже целевой клиент
  if (code === 'c') await send('c');

  saved.status = code;
  saved.statusAt = Date.now();
  saved.statusBy = who;
  saved.hist = saved.hist || (before ? [{ c: before, at: saved.statusAt }] : []);
  saved.hist.push({ c: code, at: saved.statusAt });
  const dealKey = `deal:${msg.chat.id}:${msg.message_id}`;
  if (code === 'd' && !saved.dealSum) await env.LEADS.put(dealKey, id, { expirationTtl: 90 * 86400 });
  else await env.LEADS.delete(dealKey);

  await renderStatus(env, msg, saved, id, fetchImpl);
  await env.LEADS.put('lead:' + id, JSON.stringify(saved), { expirationTtl: 90 * 86400 });
  if (code === 'd' && !saved.dealSum) return answer('Отмечено. Ответьте на заявку суммой');
  return answer((before ? 'Изменено: ' : 'Отмечено: ') + STATUS[code].name);
}

export const parseSum = (text) => {
  const t = String(text || '').replace(/[\s ]/g, '').replace(/(тг|тенге|₸|kzt)$/i, '');
  if (!/^\d{1,12}([.,]\d{1,2})?$/.test(t)) return 0;
  return Number(t.replace(',', '.'));
};

const hex = async (v) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)))].map((b) => b.toString(16).padStart(2, '0')).join('');

// Найти заявку по сообщению в канале: по кнопкам под ним, а если их уже нет — по номеру телефона (сравниваем зашифрованный номер).
async function findLead(env, msg) {
  for (const row of msg.reply_markup?.inline_keyboard || []) for (const b of row) {
    const m = /^s:[qndcx]:([A-Za-z0-9-]{8,40})$/.exec(b.callback_data || '');
    if (m) return m[1];
  }
  const ph = /Телефон:\s*\+?(\d{10,15})/.exec(msg.text || '');
  if (!ph || !env.LEADS.list) return '';
  const want = await hex(ph[1]);
  let best = '', bestAt = -1, cursor;
  do {
    const page = await env.LEADS.list({ prefix: 'lead:', cursor });
    for (const k of page.keys) {
      const raw = await env.LEADS.get(k.name);
      try { const v = JSON.parse(raw); if (v.user_data?.ph?.[0] === want && (v.at || 0) > bestAt) { best = k.name.slice(5); bestAt = v.at || 0; } } catch {}
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return best;
}

// Ответ «кнопки» на старую заявку возвращает под неё кнопки статусов (у заявок, отмеченных до смены правил, они исчезли).
async function restoreButtons(env, post, fetchImpl) {
  const orig = post.reply_to_message;
  const id = await findLead(env, orig);
  const raw = id && (await env.LEADS.get('lead:' + id));
  console.log('restore buttons:', raw ? 'lead found' : 'lead not found', 'phone line:', /Телефон:/.test(orig.text || ''));
  if (!raw) {
    await tg(env, 'sendMessage', { chat_id: post.chat.id, reply_to_message_id: post.message_id, text: 'Не нашёл данные этой заявки (они хранятся 90 дней)' }, fetchImpl);
    return;
  }
  const saved = JSON.parse(raw);
  if (saved.status) {
    saved.meta = saved.meta || {};
    if (saved.status === 'q') saved.meta.q = saved.meta.q || 'ok'; // по старым правилам «Целевой» уже уходил в Facebook
    if (saved.dealSum) saved.meta.d = saved.meta.d || 'ok';
    await renderStatus(env, orig, saved, id, fetchImpl);
  } else {
    await tg(env, 'editMessageReplyMarkup', { chat_id: post.chat.id, message_id: orig.message_id, reply_markup: { inline_keyboard: [...linkRows(orig.reply_markup), ...statusKeyboard(id)] } }, fetchImpl);
  }
  await env.LEADS.put('lead:' + id, JSON.stringify(saved), { expirationTtl: 90 * 86400 });
  await tg(env, 'deleteMessage', { chat_id: post.chat.id, message_id: post.message_id }, fetchImpl);
}

export async function onChannelPost(env, post, fetchImpl) {
  const orig = post.reply_to_message;
  if (!orig || String(post.chat?.id) !== String(env.CHAT_ID)) return;
  const key = `deal:${post.chat.id}:${orig.message_id}`;
  const id = await env.LEADS.get(key);
  if (!id) {
    console.log('channel reply, text length', (post.text || '').length, 'is «кнопки»:', /^\s*кнопки\s*$/i.test(post.text || ''));
    if (/^\s*кнопки\s*$/i.test(post.text || '')) await restoreButtons(env, post, fetchImpl);
    return;
  }
  const sum = parseSum(post.text);
  if (!sum) {
    await tg(env, 'sendMessage', { chat_id: post.chat.id, reply_to_message_id: post.message_id, text: 'Не понял сумму. Ответьте на заявку только числом, например: 450000' }, fetchImpl);
    return;
  }
  const raw = await env.LEADS.get('lead:' + id);
  if (!raw) return;
  const saved = JSON.parse(raw);
  saved.meta = saved.meta || {};
  saved.dealSum = sum;
  if (!saved.meta.d) saved.meta.d = await postCapi(env, statusEvent(saved, 'Purchase', `${id}-d`, { value: sum, currency: 'KZT' }), fetchImpl);
  await env.LEADS.delete(key);
  await renderStatus(env, orig, saved, id, fetchImpl);
  await env.LEADS.put('lead:' + id, JSON.stringify(saved), { expirationTtl: 90 * 86400 });
  // Убираем ответ с суммой, чтобы в канале остались только заявки. Нужно право бота «Удаление сообщений».
  await tg(env, 'deleteMessage', { chat_id: post.chat.id, message_id: post.message_id }, fetchImpl);
}

export async function handleTelegram(request, env, fetchImpl = fetch) {
  if (!env.TG_WEBHOOK_SECRET || request.headers.get('x-telegram-bot-api-secret-token') !== env.TG_WEBHOOK_SECRET) {
    return new Response('forbidden', { status: 403 });
  }
  let update;
  try {
    update = await request.json();
  } catch {
    return new Response('ok');
  }
  if (!env.LEADS) return new Response('ok');
  try {
    if (update.callback_query) await onCallback(env, update.callback_query, fetchImpl);
    else if (update.channel_post) await onChannelPost(env, update.channel_post, fetchImpl);
  } catch (e) {
    console.log('webhook error', String(e));
  }
  return new Response('ok'); // всегда 200, иначе Telegram будет повторять одно и то же нажатие
}

export async function setupWebhook(request, env, fetchImpl = fetch) {
  if (!env.TG_WEBHOOK_SECRET || request.headers.get('x-setup-key') !== env.TG_WEBHOOK_SECRET) return new Response('forbidden', { status: 403 });
  const url = new URL('/tg/webhook', request.url).toString();
  const r = await tg(env, 'setWebhook', { url, secret_token: env.TG_WEBHOOK_SECRET, allowed_updates: ['callback_query', 'channel_post'], drop_pending_updates: true }, fetchImpl);
  const me = await tg(env, 'getMe', {}, fetchImpl);
  const rights = me.ok ? await tg(env, 'getChatMember', { chat_id: env.CHAT_ID, user_id: me.result.id }, fetchImpl) : {};
  return new Response(
    JSON.stringify({ webhook: r.ok ? 'ok' : r.description, url, bot_status: rights.result?.status, can_edit: rights.result?.can_edit_messages, can_delete: rights.result?.can_delete_messages }),
    { headers: { 'content-type': 'application/json' } },
  );
}
