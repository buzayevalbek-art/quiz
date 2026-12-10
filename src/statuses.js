// Кнопки статусов под заявкой в Telegram-канале.
//   «Целевой»   → в Facebook уходит событие QualifiedLead
//   «Нецелевой» → только отметка в канале, в Facebook ничего не уходит
//   «Сделка»    → бот просит ответить на заявку суммой; после ответа в Facebook уходит Purchase с этой суммой (KZT)
// Нажимать могут только администраторы канала. Telegram присылает нажатия на /tg/webhook,
// проверяем секрет TG_WEBHOOK_SECRET. Один раз подключить: POST /tg/setup с заголовком x-setup-key.

import { postCapi } from './worker.js';

const STATUS = {
  q: { name: 'целевой', label: '✅ Целевой', tag: '#статус_целевой', event: 'QualifiedLead' },
  n: { name: 'нецелевой', label: '❌ Нецелевой', tag: '#статус_нецелевой' },
  d: { name: 'сделка', label: '💰 Сделка', tag: '#статус_сделка' },
};

export const statusKeyboard = (id) => [
  { text: STATUS.q.label, callback_data: `s:q:${id}` },
  { text: STATUS.n.label, callback_data: `s:n:${id}` },
  { text: STATUS.d.label, callback_data: `s:d:${id}` },
];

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

// Оставляем только кнопки-ссылки (WhatsApp): кнопки статусов после выбора убираем.
const linkRows = (markup) => (markup?.inline_keyboard || []).map((row) => row.filter((b) => b.url)).filter((row) => row.length);

// Дописать строку в конец сообщения, сохранив его оформление (жирный текст, хэштеги).
async function appendToMessage(env, msg, extra, fetchImpl) {
  const text = (msg.text || '') + extra;
  const body = { chat_id: msg.chat.id, message_id: msg.message_id, text, disable_web_page_preview: true };
  if (msg.entities) body.entities = msg.entities;
  const rows = linkRows(msg.reply_markup);
  if (rows.length) body.reply_markup = { inline_keyboard: rows };
  return tg(env, 'editMessageText', body, fetchImpl);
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

const metaNote = (r) => (r === 'ok' ? 'отправлено в Facebook' : r === 'off' ? 'Facebook не подключён' : 'Facebook не принял — см. логи');

export async function onCallback(env, cq, fetchImpl) {
  const answer = (text) => tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text, show_alert: false }, fetchImpl);
  const m = /^s:([qnd]):([A-Za-z0-9-]{8,40})$/.exec(cq.data || '');
  const msg = cq.message;
  if (!m || !msg || String(msg.chat?.id) !== String(env.CHAT_ID)) return answer('Неизвестная кнопка');
  const [, code, id] = m;

  const member = await tg(env, 'getChatMember', { chat_id: msg.chat.id, user_id: cq.from.id }, fetchImpl);
  if (!member.ok || !['creator', 'administrator'].includes(member.result?.status)) return answer('Статус могут ставить только администраторы канала');

  const raw = await env.LEADS.get('lead:' + id);
  if (!raw) return answer('Данные заявки не найдены (хранятся 90 дней)');
  const saved = JSON.parse(raw);
  if (saved.status) return answer('Статус уже стоит');

  const who = [cq.from.first_name, cq.from.last_name].filter(Boolean).join(' ') || 'админ';
  const st = STATUS[code];
  let note = '';
  if (code === 'q') note = ' · ' + metaNote(await postCapi(env, statusEvent(saved, st.event, `${id}-q`), fetchImpl));
  if (code === 'd') note = '\n↩️ Ответьте на эту заявку суммой сделки, например: 450000';

  saved.status = code;
  saved.statusAt = Date.now();
  await env.LEADS.put('lead:' + id, JSON.stringify(saved), { expirationTtl: 90 * 86400 });
  if (code === 'd') await env.LEADS.put(`deal:${msg.chat.id}:${msg.message_id}`, id, { expirationTtl: 90 * 86400 });

  await appendToMessage(env, msg, `\n\n${st.label} — ${who}, ${almatyTime()}${note}\n${st.tag}`, fetchImpl);
  return answer(code === 'd' ? 'Отмечено. Ответьте на заявку суммой' : 'Отмечено: ' + st.name);
}

export const parseSum = (text) => {
  const t = String(text || '').replace(/[\s ]/g, '').replace(/(тг|тенге|₸|kzt)$/i, '');
  if (!/^\d{1,12}([.,]\d{1,2})?$/.test(t)) return 0;
  return Number(t.replace(',', '.'));
};

export async function onChannelPost(env, post, fetchImpl) {
  const orig = post.reply_to_message;
  if (!orig || String(post.chat?.id) !== String(env.CHAT_ID)) return;
  const key = `deal:${post.chat.id}:${orig.message_id}`;
  const id = await env.LEADS.get(key);
  if (!id) return;
  const sum = parseSum(post.text);
  if (!sum) {
    await tg(env, 'sendMessage', { chat_id: post.chat.id, reply_to_message_id: post.message_id, text: 'Не понял сумму. Ответьте на заявку только числом, например: 450000' }, fetchImpl);
    return;
  }
  const raw = await env.LEADS.get('lead:' + id);
  if (!raw) return;
  const saved = JSON.parse(raw);
  const r = await postCapi(env, statusEvent(saved, 'Purchase', `${id}-d`, { value: sum, currency: 'KZT' }), fetchImpl);
  saved.dealSum = sum;
  await env.LEADS.put('lead:' + id, JSON.stringify(saved), { expirationTtl: 90 * 86400 });
  await env.LEADS.delete(key);
  const pretty = sum.toLocaleString('ru-RU').replace(/ /g, ' ');
  await appendToMessage(env, orig, `\nСумма сделки: ${pretty} ₸ · ${metaNote(r)}`, fetchImpl);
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
