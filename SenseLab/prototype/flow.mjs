// Reference behaviour for the stage-one prototype. No storage or network dependency.
export const tokens = s => s.match(/[a-z]+/gi) ?? [];
export const normalize = s => s.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.?!。！？]+$/, '').trim();
export const lookup = (pack, id) => pack.questions.find(q => q.id === id);
export const emptyChoice = () => ({ chosenSense: null, cueIndices: [], unsure: false });

export function cueToggle(draft, index) {
  const chosen = draft.cueIndices;
  if (chosen.includes(index)) return { ...draft, cueIndices: chosen.filter(i => i !== index) };
  if (chosen.length >= 2) return draft;
  return { ...draft, unsure: false, cueIndices: [...chosen, index].sort((a, b) => a - b) };
}

export function acceptable(pack, q, choice) {
  if (!q || !pack.senses.some(s => s.id === choice.chosenSense)) return false;
  const cues = choice.cueIndices;
  if (!Array.isArray(cues) || cues.length > 2 || new Set(cues).size !== cues.length) return false;
  const size = tokens(q.sentence).length;
  return cues.every(i => Number.isInteger(i) && i >= 0 && i < size && i !== q.targetIndex);
}

export function canSubmit(pack, q, draft) {
  return acceptable(pack, q, draft) && (draft.unsure === (draft.cueIndices.length === 0));
}

export function assess(pack, q, choice) {
  if (!acceptable(pack, q, choice)) throw new Error('无效词义或线索位置');
  return {
    correct: choice.chosenSense === q.correctSense,
    cueMatched: choice.cueIndices.some(i => q.cueIndices.includes(i))
  };
}

// Stage-one contract: the Hong Kong study day starts at UTC+8. Next review is 09:00 local.
export function nextMorning(iso) {
  const date = new Date(Date.parse(iso) + 8 * 3600000);
  date.setUTCDate(date.getUTCDate() + 1);
  date.setUTCHours(1, 0, 0, 0);
  return date.toISOString().replace('.000Z', 'Z');
}

export function decide(pack, req) {
  const route = pack.route, q = lookup(pack, req.questionId);
  if (!q || req.packVersion !== pack.packVersion ||
      ![route.start, route.guided, route.contrast, route.transfer].includes(q.id)) {
    throw new Error('不是本轮题目或题包版本不符');
  }
  if (req.hintUsed !== (q.id === route.guided)) throw new Error('提示状态不符');
  const result = assess(pack, q, req);
  const supported = result.correct && result.cueMatched;
  let reason = 'transfer';
  if (q.id === route.start) reason = !result.correct ? 'contrast' : supported ? 'transfer' : 'guided';
  if (q.id === route.transfer) reason = supported ? 'tomorrow' : 'today';
  const reviewAt = reason === 'tomorrow' ? nextMorning(req.answeredAt)
    : reason === 'today' ? req.answeredAt : null;
  return { ackSequence: req.sequence, ...result, targetSense: lookup(pack, route.start).correctSense,
    nextQuestionId: reviewAt ? null : route[reason], reason, reviewAt };
}

// A learner is a separate in-memory workspace. The decision never sees the profile name.
export function newLearner(pack) {
  return { screen: 'home', text: lookup(pack, pack.route.start).sentence, enhanced: false,
    round: null, solo: null, history: [], order: [], detail: null };
}

export function questionState(id, pack, random = Math.random) {
  const order = pack.senses.map(s => s.id);
  if (random() < 0.5) order.reverse();
  return { id, order, draft: emptyChoice(), record: null };
}

export function submit(pack, learner, solo, now) {
  const state = solo ? learner.solo : learner.round;
  if (!state || state.record || !canSubmit(pack, lookup(pack, state.id), state.draft)) return false;
  const previous = learner.history.at(-1);
  if (!solo && state.id !== (previous ? previous.result.nextQuestionId : pack.route.start)) return false;
  const req = {
    sequence: learner.history.length + 1, packVersion: pack.packVersion, questionId: state.id,
    chosenSense: state.draft.chosenSense, cueIndices: [...state.draft.cueIndices],
    hintUsed: state.id === pack.route.guided, answeredAt: now
  };
  const result = solo ? assess(pack, lookup(pack, state.id), req) : decide(pack, req);
  state.record = { req, result };
  if (!solo) learner.history.push(state.record);
  return true;
}
