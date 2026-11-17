// AI 毛孩照護師：回答家人的照護問題，參考這隻毛孩的基本資料、體重、症狀、就醫和用藥紀錄
// 有 GEMINI_API_KEY 就用 Google Gemini，否則用 Claude（ANTHROPIC_API_KEY）
import Anthropic from '@anthropic-ai/sdk';
import { json, fail, taipei, ymd, addDays } from './util.js';

// 每日上限（避免費用失控）：每個家庭、全部家庭合計
const DAY_CAP_HOUSE = 20;
const DAY_CAP_ALL = 40;
const MAX_TURNS = 10;      // 最多帶最近幾則對話
const MAX_LEN = 600;       // 每則訊息最多幾個字

const SYSTEM = `你是「毛孩照護網」App 裡的 AI 毛孩照護師，幫台灣的家庭照顧狗、貓等寵物。

回答方式：
- 一律用台灣繁體中文，語氣溫暖、像有經驗的寵物照護顧問。
- 簡短實用：先給結論，再列 2～5 個具體做法，每點一行，用「・」開頭。不要用 Markdown 標題或表格。
- 參考下方「毛孩資料」回答，提到資料時要具體（例如體重變化、最近症狀、正在吃的藥）。資料沒有的事不要假設。
- 你不是獸醫，不做確定診斷、不開藥、不建議藥物劑量，也不建議給人用的藥。
- 如果描述可能是緊急狀況（呼吸困難、抽搐、誤食巧克力／葡萄／洋蔥／木糖醇等有毒物、大量出血、無法排尿、腹部脹大、中暑、昏倒、持續嘔吐或拉血），第一句就請家人立刻聯絡獸醫或寵物急診，不要等待。
- 症狀持續或變嚴重時，提醒帶去看獸醫，並建議要跟獸醫說哪些資訊。
- 問題跟寵物照護無關時，簡短說明你只回答毛孩照護的問題。`;

async function bumpUsage(env, h) {
  const day = ymd(taipei());
  const db = env.DB;
  const rows = await db.batch([
    db.prepare(`INSERT INTO api_usage (day, scope, n) VALUES (?, 'ai:all', 1) ON CONFLICT(day, scope) DO UPDATE SET n = n + 1 RETURNING n`).bind(day),
    db.prepare(`INSERT INTO api_usage (day, scope, n) VALUES (?, ?, 1) ON CONFLICT(day, scope) DO UPDATE SET n = n + 1 RETURNING n`).bind(day, 'ai:' + h.id),
  ]);
  if (rows[1].results[0].n > DAY_CAP_HOUSE) throw new Error(`今天已經問了 ${DAY_CAP_HOUSE} 次，明天再來問吧（為了控制費用）`);
  if (rows[0].results[0].n > DAY_CAP_ALL) throw new Error('今天的 AI 提問次數用完了，明天再試');
}

/** 整理這隻毛孩的資料給照護師參考（不含散步路線和位置） */
async function petContext(env, h, pet) {
  const db = env.DB;
  const today = ymd(taipei());
  const [weights, syms, visits, care, meds] = await Promise.all([
    db.prepare('SELECT date, kg FROM weights WHERE pet_id = ? ORDER BY date DESC LIMIT 6').bind(pet.id).all(),
    db.prepare('SELECT at, tags, severity, note FROM symptom_logs WHERE pet_id = ? AND at >= ? ORDER BY at DESC LIMIT 15').bind(pet.id, addDays(today, -30)).all(),
    db.prepare('SELECT date, hospital, reason, diagnosis, next_visit FROM vet_visits WHERE pet_id = ? ORDER BY date DESC LIMIT 3').bind(pet.id).all(),
    db.prepare('SELECT kind, name, date_given, next_due FROM care_records WHERE pet_id = ? ORDER BY date_given DESC LIMIT 10').bind(pet.id).all(),
    db.prepare(`SELECT m.name, m.dose, m.notes, m.schedule_type, m.times, m.end_date, f.unit FROM meds m LEFT JOIN dosage_forms f ON f.id = m.form_id
      WHERE m.pet_id = ? AND m.household_id = ? AND m.active = 1`).bind(pet.id, h.id).all(),
  ]);
  const sev = ['', '輕微', '中等', '嚴重'];
  const kind = { vaccine: '疫苗', deworm: '驅蟲', other: '其他' };
  const lines = [
    `今天日期：${today}`,
    `名字：${pet.name}；種類：${pet.species || '未填'}；生日：${pet.birth || '未填'}`,
    `白天獨處：${pet.alone_hours != null ? pet.alone_hours + ' 小時' : '未填'}`,
    `體重紀錄（新到舊）：${weights.results.map((w) => `${w.date} ${w.kg}kg`).join('、') || '沒有'}`,
    `最近 30 天症狀：${syms.results.map((s) => `${s.at.slice(0, 10)} ${JSON.parse(s.tags).join('/') || '未分類'}（${sev[s.severity] || ''}）${s.note ? '：' + s.note : ''}`).join('；') || '沒有紀錄'}`,
    `最近就醫：${visits.results.map((v) => `${v.date} ${v.hospital || ''} 原因：${v.reason || '—'} 醫囑：${v.diagnosis || '—'}${v.next_visit ? ` 回診 ${v.next_visit}` : ''}`).join('；') || '沒有紀錄'}`,
    `疫苗驅蟲：${care.results.map((c) => `${kind[c.kind] || ''}${c.name} ${c.date_given}${c.next_due ? `（下次 ${c.next_due}）` : ''}`).join('；') || '沒有紀錄'}`,
    `正在吃的藥：${meds.results.filter((m) => !m.end_date || m.end_date >= today).map((m) => `${m.name} 每次 ${m.dose}${m.unit || ''}，${{ daily: '每天', weekly: '每週', monthly: '每月' }[m.schedule_type] || ''} ${JSON.parse(m.times).join('、')}${m.notes ? `（${m.notes}）` : ''}`).join('；') || '沒有'}`,
  ];
  return lines.join('\n');
}

/** 目前用哪個 AI：'school' | 'gemini' | 'claude' | null（學校的優先） */
export const aiProvider = (env) => (env.SCHOOL_AI_KEY?.trim() ? 'school' : env.GEMINI_API_KEY ? 'gemini' : env.ANTHROPIC_API_KEY ? 'claude' : null);

// ---------- 學校的 AI 服務（OpenAI 格式的閘道，例如 https://api.ithu.tw/v1） ----------
const schoolBase = (env) => (env.SCHOOL_AI_URL || 'https://api.ithu.tw/v1').replace(/\/+$/, '');
let schoolModel = null; // 自動挑選的模型，Worker 存活期間記住
// 沒指定 SCHOOL_AI_MODEL 時，從學校提供的模型清單依序挑一個適合聊天的
const PREFER = [/gpt-4o-mini/i, /gpt-4\.1-mini/i, /gpt-5[\w.-]*mini/i, /gemini[\w.-]*flash/i, /claude[\w.-]*(haiku|sonnet)/i, /gpt-4o/i, /gpt-4\.1/i, /gpt/i, /gemini/i, /claude/i, /llama|qwen|mistral|gemma|deepseek/i];
const NOT_CHAT = /embed|whisper|tts|audio|image|dall|moderation|realtime|transcribe|search|rerank|vision-only/i;
async function pickSchoolModel(env) {
  if (env.SCHOOL_AI_MODEL) return env.SCHOOL_AI_MODEL;
  if (schoolModel) return schoolModel;
  const res = await fetch(schoolBase(env) + '/models', { headers: { authorization: 'Bearer ' + env.SCHOOL_AI_KEY }, signal: AbortSignal.timeout(15000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`學校 AI 連不上（${res.status} ${(data?.error?.message || '').slice(0, 120)}）`);
  const ids = (data.data || []).map((m) => m.id).filter((id) => id && !NOT_CHAT.test(id));
  if (!ids.length) throw new Error('學校 AI 沒有提供可以聊天的模型');
  schoolModel = PREFER.map((re) => ids.find((id) => re.test(id))).find(Boolean) || ids[0];
  console.log('school models', ids.join(','), '→', schoolModel);
  return schoolModel;
}
async function askSchool(env, system, messages) {
  const model = await pickSchoolModel(env);
  const res = await fetch(schoolBase(env) + '/chat/completions', {
    method: 'POST',
    signal: AbortSignal.timeout(45000),
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.SCHOOL_AI_KEY },
    body: JSON.stringify({ model, max_tokens: 2000, messages: [{ role: 'system', content: system }, ...messages] }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.log('school ai error', res.status, model, JSON.stringify(data).slice(0, 400));
    if (res.status === 401) throw new Error('學校 AI 金鑰不正確或已失效');
    if (res.status === 429) throw new Error('學校 AI 今天的次數用完了，稍後再試');
    schoolModel = null; // 下次重新挑模型
    throw new Error(`學校 AI 暫時連不上（${res.status} ${model}：${(data?.error?.message || '').slice(0, 120)}）`);
  }
  const choice = data.choices?.[0];
  if (choice?.finish_reason === 'content_filter') return '這個問題我沒辦法回答。如果毛孩身體不舒服，請直接聯絡獸醫。';
  return (choice?.message?.content || '').trim();
}

/** Google Gemini（generateContent REST） */
async function askGemini(env, system, messages) {
  const model = env.GEMINI_MODEL || 'gemini-3.8-flash';
  const call = (thinking) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    signal: AbortSignal.timeout(40000),
    headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      generationConfig: { maxOutputTokens: 4096, ...(thinking ? { thinkingConfig: { thinkingLevel: 'low' } } : {}) },
    }),
  });
  let res = await call(true);
  let data = await res.json().catch(() => ({}));
  // 如果這個模型不接受 thinkingLevel 設定，就用預設值再試一次
  if (res.status === 400 && /thinking/i.test(data?.error?.message || '')) {
    res = await call(false);
    data = await res.json().catch(() => ({}));
  }
  // 模型太忙（503）時，改用比較輕量的 Flash-Lite 再試一次
  if (res.status === 503 && !env.GEMINI_MODEL && model !== 'gemini-3.5-flash-lite') {
    return askGemini({ ...env, GEMINI_MODEL: 'gemini-3.5-flash-lite' }, system, messages);
  }
  if (!res.ok) {
    console.log('gemini error', res.status, JSON.stringify(data).slice(0, 400));
    if (res.status === 429) throw new Error('今天 Gemini 的免費次數用完了，明天再試');
    if (res.status === 400 && /API key/i.test(data?.error?.message || '')) throw new Error('Gemini 金鑰不正確，請檢查設定');
    if (res.status === 403) throw new Error('Gemini 金鑰沒有權限，請檢查設定');
    // 把 Google 回的原因（不含金鑰）一起顯示，方便排查
    const why = (data?.error?.status || '') + ' ' + (data?.error?.message || '').slice(0, 160);
    throw new Error(`Gemini 暫時連不上（${res.status} ${why.trim()}）`);
  }
  if (data.promptFeedback?.blockReason) return '這個問題我沒辦法回答。如果毛孩身體不舒服，請直接聯絡獸醫。';
  const cand = data.candidates?.[0];
  const text = (cand?.content?.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join('').trim();
  if (!text && cand?.finishReason && cand.finishReason !== 'STOP') return '這個問題我沒辦法回答。如果毛孩身體不舒服，請直接聯絡獸醫。';
  return text;
}

function cleanMessages(list) {
  if (!Array.isArray(list)) return null;
  const msgs = list.slice(-MAX_TURNS)
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role, content: m.content.trim().slice(0, m.role === 'user' ? MAX_LEN : 2000) }));
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') return null;
  return msgs;
}

export async function handleAdvisor(env, url, { h, path, method, body }) {
  const m = path.match(/^\/pets\/([\w-]+)\/advisor$/);
  if (!m || method !== 'POST') return null;
  const pet = await env.DB.prepare('SELECT * FROM pets WHERE id = ? AND household_id = ? AND archived = 0').bind(m[1], h.id).first();
  if (!pet) return fail('找不到這隻毛孩', 404);
  const messages = cleanMessages(body.messages);
  if (!messages) return fail('請輸入問題');

  if (!aiProvider(env)) {
    if (env.DEV === '1') return json({ text: `（本機測試，沒有接 AI）\n收到你問的：「${messages.at(-1).content}」\n・這裡會顯示照護師的回答\n・正式版要設定 ANTHROPIC_API_KEY` });
    return json({ error: '還沒設定 AI 金鑰', disabled: true }, 503);
  }
  try { await bumpUsage(env, h); } catch (e) { return fail(e.message, 429); }

  const system = `${SYSTEM}\n\n【毛孩資料】\n${await petContext(env, h, pet)}`;
  if (aiProvider(env) === 'school') {
    try {
      const text = await askSchool(env, system, messages);
      return json({ text: text || '我暫時想不到好的建議，可以換個方式問問看。' });
    } catch (e) {
      const msg = e?.name === 'TimeoutError' ? '學校 AI 回應太慢，稍後再試' : e.message || '學校 AI 暫時連不上，稍後再試';
      return fail(msg, 502);
    }
  }
  if (aiProvider(env) === 'gemini') {
    try {
      const text = await askGemini(env, system, messages);
      return json({ text: text || '我暫時想不到好的建議，可以換個方式問問看。' });
    } catch (e) {
      const msg = e?.name === 'TimeoutError' ? 'Gemini 回應太慢（超過 40 秒），稍後再試' : e.message || 'Gemini 暫時連不上，稍後再試';
      return fail(msg, 502);
    }
  }

  const model = env.CLAUDE_MODEL || 'claude-opus-5-5';
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 60_000 });
  const params = {
    model,
    max_tokens: 16000,
    output_config: { effort: 'low' }, // 一般照護問答，低思考量就夠，回得快、費用低
    system,
    messages,
  };
  try {
    // Haiku 沒有伺服器端備援；其他模型被安全機制拒答時，自動改用備援模型回答
    const res = /haiku/.test(model)
      ? await client.messages.create(params)
      : await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
    if (res.stop_reason === 'refusal') {
      return json({ text: '這個問題我沒辦法回答。如果毛孩身體不舒服，請直接聯絡獸醫。' });
    }
    const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    return json({ text: text || '我暫時想不到好的建議，可以換個方式問問看。' });
  } catch (e) {
    console.log('advisor error', e?.status, e?.message);
    if (e instanceof Anthropic.AuthenticationError) return fail('AI 金鑰不正確，請檢查設定', 500);
    if (e instanceof Anthropic.RateLimitError) return fail('照護師現在太忙了，等一下再問', 429);
    if (e instanceof Anthropic.BadRequestError) return fail('AI 服務拒絕了這個請求（可能是帳戶餘額不足）', 400);
    if (e instanceof Anthropic.APIError) return fail('AI 服務暫時連不上，稍後再試', 502);
    return fail('AI 服務暫時連不上，稍後再試', 502);
  }
}
