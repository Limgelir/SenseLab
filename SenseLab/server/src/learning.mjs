import { readFileSync } from 'node:fs';

export class ApiError extends Error {
  constructor(status, code, details = {}) {
    super(code);
    this.status = status;
    this.body = { code, ...details };
  }
}
const invalid = field => { throw new ApiError(422, 'INVALID_ATTEMPT', { field }); };
const tokens = s => s.toLowerCase().match(/[a-z]+/g) ?? [];

export function preparePack(data) {
  const { packVersion, questions, senses, route } = data;
  const byId = new Map(questions.map(q => [q.id, q]));
  const labels = new Map(senses.map(s => [s.id, s.label]));
  const ids = ['start','contrast','guided','transfer','retry','extra'].map(k => route[k]);
  if (!Number.isSafeInteger(packVersion) || packVersion < 1 || byId.size !== questions.length ||
      labels.size !== senses.length || new Set(ids).size !== ids.length || ids.some(id => !byId.has(id))) {
    throw new Error('题包版本、题号或路径引用错误');
  }
  for (const q of questions) {
    const words = tokens(q.sentence);
    if (!labels.has(q.correctSense) || words[q.targetIndex] !== data.word ||
        !q.cueIndices.length || new Set(q.cueIndices).size !== q.cueIndices.length ||
        q.cueIndices.some(i => !Number.isInteger(i) || !words[i] || i === q.targetIndex)) {
      throw new Error('题包标注错误 ' + q.id);
    }
  }
  const target = byId.get(route.start).correctSense;
  if (!byId.get(route.guided).hint || byId.get(route.contrast).correctSense === target ||
      [route.transfer,route.retry,route.guided].some(id => byId.get(id).correctSense !== target)) {
    throw new Error('引导题、对照题或迁移题的角色错误');
  }
  const reviews = questions.filter(q => q.correctSense === target && !q.hint);
  if (reviews.length < 2 || !reviews.includes(byId.get(route.retry))) throw new Error('缺少独立复习题');
  return { data, byId, labels, route, reviews, target };
}

export const v1 = preparePack(JSON.parse(readFileSync(new URL('../../data/packs/interest.v1.json', import.meta.url), 'utf8')));

const fields = ['eventId','sequence','packVersion','questionId','chosenSense','cueIndices','hintUsed','answeredAt'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function utcTimestamp(value) {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,19) === value.slice(0,19);
}

// Whitelist the wire fields before any persistence. Key order is irrelevant to retries.
export function parseAttempt(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('body');
  if (Object.keys(input).some(k => !fields.includes(k))) invalid('body');
  for (const k of fields) if (!Object.hasOwn(input,k)) invalid(k);
  if (typeof input.eventId !== 'string' || !uuid.test(input.eventId)) invalid('eventId');
  if (!Number.isSafeInteger(input.sequence) || input.sequence < 1) invalid('sequence');
  if (!Number.isSafeInteger(input.packVersion) || input.packVersion < 1) invalid('packVersion');
  if (typeof input.questionId !== 'string') invalid('questionId');
  if (typeof input.chosenSense !== 'string') invalid('chosenSense');
  if (typeof input.hintUsed !== 'boolean') invalid('hintUsed');
  if (!utcTimestamp(input.answeredAt)) invalid('answeredAt');
  const cues = input.cueIndices;
  if (!Array.isArray(cues) || cues.length > 2 || cues.some(i => !Number.isSafeInteger(i) || i < 0) ||
      new Set(cues).size !== cues.length) invalid('cueIndices');
  const req = Object.fromEntries(fields.map(k => [k, input[k]]));
  req.eventId = req.eventId.toLowerCase();
  req.cueIndices = [...cues].sort((a,b) => a-b);
  return req;
}

// Hong Kong study days use UTC+8. Compute in UTC so the server's local zone has no effect.
export function dueAfter(iso, days) {
  const hongKong = new Date(Date.parse(iso) + 8 * 3_600_000);
  hongKong.setUTCDate(hongKong.getUTCDate() + days);
  hongKong.setUTCHours(1, 0, 0, 0);
  return hongKong.toISOString().replace('.000Z','Z');
}

export function decide(pack, req, session, progress) {
  const { route, target } = pack;
  if (req.packVersion !== pack.data.packVersion ||
      (session && req.packVersion !== session.pack_version)) invalid('packVersion');
  const q = pack.byId.get(req.questionId);
  if (!q || q.id !== (session?.next_question ?? route.start)) invalid('questionId');
  if (!pack.labels.has(req.chosenSense)) invalid('chosenSense');
  if (req.hintUsed !== Boolean(q.hint)) invalid('hintUsed');
  const length = tokens(q.sentence).length;
  if (req.cueIndices.some(i => i === q.targetIndex || i >= length)) invalid('cueIndices');
  if (session && Date.parse(req.answeredAt) < Date.parse(session.last_answered_at)) invalid('answeredAt');

  const review = session?.phase === 'review';
  if (review && Date.parse(req.answeredAt) < Date.parse(progress.review_at)) {
    throw new ApiError(409, 'REVIEW_NOT_DUE', { reviewAt:progress.review_at, lastSequence:session.last_sequence });
  }
  const correct = q.correctSense === req.chosenSense;
  const cueMatched = req.cueIndices.some(i => q.cueIndices.includes(i));
  const pass = correct && cueMatched && !req.hintUsed;
  let stage = progress?.stage ?? 0;
  let reason, nextQuestionId = null, reviewAt = null;
  if (review || q.id === route.transfer) {
    stage = pass ? Math.min(3, stage + 1) : 0;
    const days = [0,1,3,7][stage];
    reason = ['today','tomorrow','review_3d','review_7d'][stage];
    reviewAt = days ? dueAfter(req.answeredAt, days) : req.answeredAt;
  } else {
    reason = q.id !== route.start ? 'transfer' : !correct ? 'contrast' : cueMatched ? 'transfer' : 'guided';
    nextQuestionId = route[reason];
  }
  return {
    q, stage, response: {
      ackSequence: req.sequence, correct, cueMatched, targetSense:target, nextQuestionId, reason, reviewAt
    }
  };
}

// Last seen is measured by the committed sequence, never by the user's clock.
export function nextReview(pack, lastSeen, current) {
  const recent = new Map(lastSeen.map(r => [r.question_id, r.seq]));
  const candidates = pack.reviews.filter(q => q.id !== current);
  const score = id => recent.get(id) ?? (id === pack.route.retry ? -1 : 0);
  candidates.sort((a,b) => score(a.id) - score(b.id));
  return candidates[0].id;
}
