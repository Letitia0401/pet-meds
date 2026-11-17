import { buildPushPayload } from '@block65/webcrypto-web-push';
import { uid, nowIso } from './util.js';

// ---------- 推播 ----------
export async function notifyHousehold(env, householdId, { title, body, kind = 'dose', tag }) {
  await env.DB.prepare(
    'INSERT INTO notify_log (id, household_id, title, body, kind, created_at) VALUES (?,?,?,?,?,?)'
  ).bind(uid(), householdId, title, body, kind, nowIso()).run();

  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return { sent: 0, reason: 'no-vapid' };
  const { results: subs } = await env.DB.prepare('SELECT * FROM push_subs WHERE household_id = ?')
    .bind(householdId).all();
  const vapid = {
    subject: env.VAPID_SUBJECT || 'mailto:admin@example.com',
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
  };
  let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      const payload = await buildPushPayload(
        { data: { title, body, tag: tag || kind, url: '/' }, options: { ttl: 3600, urgency: 'high' } },
        { endpoint: s.endpoint, expirationTime: null, keys: { p256dh: s.p256dh, auth: s.auth } },
        vapid,
      );
      const res = await fetch(s.endpoint, payload);
      if (res.status === 404 || res.status === 410) {
        await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(s.endpoint).run();
      } else if (res.ok) sent++;
      else console.log('push failed', res.status, await res.text());
    } catch (e) {
      console.log('push error', e.message);
    }
  }));
  return { sent, total: subs.length };
}

