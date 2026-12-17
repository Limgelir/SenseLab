// The simulator and the server both run these transitions. No wall clock, random, DB or network reads.
import { ApiError, parseAttempt, utcTimestamp, dueAfter } from './learning.mjs';
import { tokens } from '../../tools/catalog.mjs';

const fail = field => { throw new ApiError(422,'INVALID_ATTEMPT',{field}); };
const byId = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const levels = ['Q1','Q2','Q3'];
export function emptyState() {
  return {lastSequence:0,lastAnsweredAt:null,latestPack:0,rounds:{},progress:{},seen:{}};
}
const blank = () => ({stage:0,reviewAt:null,recent:[],lastSequence:0});
const selectors = ['mode','wordLevel','wordId','targetSense','questionLevel','questionId','selectedAt'];
export function parseSelection(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k=>!selectors.includes(k) || typeof input[k]!=='string' || !input[k])) fail('selection');
  const {mode,wordLevel,questionLevel,questionId,selectedAt} = input;
  if (!utcTimestamp(selectedAt)) fail('selectedAt');
  if (!['smart','fixed','demo'].includes(mode)) fail('mode');
  if (wordLevel && !['L1','L2','L3'].includes(wordLevel)) fail('wordLevel');
  if (mode==='fixed' ? !levels.includes(questionLevel) : !!questionLevel) fail('questionLevel');
  if (mode==='demo' ? !questionId || input.wordId || input.targetSense || wordLevel : !!questionId) fail('questionId');
  return Object.fromEntries(selectors.filter(k=>Object.hasOwn(input,k)).map(k=>[k,input[k]]));
}
export function parseV2(input) {
  if (!input || typeof input!=='object' || Array.isArray(input)) fail('body');
  const {selection,roundId,ruleVersion,...base} = input;
  if (typeof roundId!=='string' || !roundId) fail('roundId');
  if (typeof ruleVersion!=='string' || !ruleVersion) fail('ruleVersion');
  return {...parseAttempt(base),roundId,ruleVersion,selection:parseSelection(selection)};
}

function levelFor(p) {
  const [a,b] = p.recent.slice(-2);
  if (!b) return {level:'Q1',note:'独立记录不足两次，从基础题开始'};
  let i = levels.indexOf(b.level);
  let note = '沿用最近的独立题档';
  if (a.level===b.level && a.pass && b.pass && i<2) {
    i++; note = '同档连续两次独立通过，升一档';
  } else if (a.level===b.level && !a.pass && !b.pass) {
    note = i ? '连续两次未独立通过，降一档' : '先巩固基础，按作答补充对照或提示';
    i = Math.max(0,i-1);
  }
  return {level:levels[i],note};
}

function explain(pack,id,p) {
  const last = p.recent.at(-1);
  const label = pack.senses.get(id).label;
  if (!last) return '初练「'+label+'」';
  if (last.mistake) return '上次把「'+label+'」选成「'+pack.senses.get(last.mistake).label+'」';
  if (!last.pass) return '上次选对「'+label+'」，依据不足';
  return '上次独立通过「'+label+'」';
}

function candidate(pack,state,selection) {
  const {wordId,wordLevel,targetSense,mode,selectedAt} = selection;
  if (wordId && !pack.words.has(wordId)) fail('wordId');
  if (targetSense && !pack.senses.has(targetSense)) fail('targetSense');
  const list = [];
  let matched = false;
  for (const [id,{word:w}] of pack.senses) {
    if ((wordId && wordId!==w.wordId) || (wordLevel && w.wordLevel!==wordLevel) ||
        (targetSense && targetSense!==id)) continue;
    matched = true;
    if (state.rounds[w.wordId]) continue;
    const p = state.progress[id] ?? blank();
    const due = p.reviewAt ? Date.parse(p.reviewAt) : Infinity;
    if (mode==='smart' && p.reviewAt && due>Date.parse(selectedAt)) continue;
    const weakness = p.recent.reduce((n,r)=>n+(r.mistake?2:r.pass?0:1),0);
    list.push({id,p,weakness,due:due<=Date.parse(selectedAt)?due:Infinity});
  }
  if (!matched) fail('filters');
  list.sort((a,b)=>a.due-b.due || b.weakness-a.weakness ||
    a.p.lastSequence-b.p.lastSequence || byId(a.id,b.id));
  return list[0];
}

// Exclude this round before ranking unseen / least recently used items in pack order.
function take(pack,state,card,role,used=[],forced=null) {
  const {targetSense,questionLevel} = card;
  const sense = pack.senses.get(targetSense);
  const id = role==='contrast' ? sense.word.senses.find(s=>s.id!==targetSense).id : targetSense;
  const pool = pack.pools.get(id+'/'+questionLevel);
  const options = pool.filter(q=>q.roles.includes(role) && !used.includes(q.questionId));
  const age = q => state.seen[q.questionId] ?? 0;
  const q = forced ?? options.sort((a,b)=>age(a)-age(b))[0];
  if (!q || !options.includes(q)) fail('questionId');
  return {...card,role,questionId:q.questionId,hintUsed:role==='guided',repeated:age(q)>0,
    notice:age(q)>0 && !forced ? '这组新题已练完' : null};
}
function reviewCard(pack,state,id) {
  const p = state.progress[id];
  const {level,note} = levelFor(p);
  return take(pack,state,{targetSense:id,questionLevel:level,reason:explain(pack,id,p)+' · '+note},'retry');
}

export function reviews(pack,state) {
  return Object.entries(state.progress).filter(([,p])=>p.reviewAt).map(([targetSense,p])=>{
    const {wordId,wordLevel} = pack.senses.get(targetSense).word;
    const q = reviewCard(pack,state,targetSense);
    return {wordId,wordLevel,targetSense,stage:p.stage,reviewAt:p.reviewAt,
      nextQuestionId:q.questionId,questionLevel:q.questionLevel,repeated:q.repeated,
      reason:q.reason,notice:q.notice,packVersion:pack.manifest.packVersion};
  }).sort((a,b)=>Date.parse(a.reviewAt)-Date.parse(b.reviewAt) || byId(a.targetSense,b.targetSense));
}

// GET is a preview. Only the first committed answer opens a persistent round for this word.
export function selectCard(packs,state,raw,{version,demo=false}={}) {
  const selection = parseSelection(raw);
  const {mode,selectedAt,wordId,wordLevel,targetSense,questionLevel,questionId} = selection;
  if (state.lastAnsweredAt && Date.parse(selectedAt)<Date.parse(state.lastAnsweredAt)) fail('selectedAt');
  if (mode==='demo' && !demo) throw new ApiError(403,'DEMO_ONLY');
  const pack = packs.get(version);
  const forced = mode==='demo' ? pack.questions.get(questionId) : null;
  if (mode==='demo' && !forced) fail('questionId');
  const lockWord = wordId || forced?.wordId || pack.senses.get(targetSense)?.word.wordId;
  const pending = Object.values(state.rounds).filter(({card:c})=>
    (!lockWord || lockWord===c.wordId) && (!wordLevel || wordLevel===c.wordLevel) &&
    (!targetSense || targetSense===c.targetSense) &&
    (mode==='smart' || (mode==='fixed' && c.mode==='fixed' && questionLevel===c.questionLevel))
  ).sort((a,b)=>b.updated-a.updated);
  if (pending.length) return pending[0].card;
  if (lockWord && Object.hasOwn(state.rounds,lockWord)) {
    throw new ApiError(409,'ROUND_LOCKED',{lastSequence:state.lastSequence,wordId:lockWord});
  }
  const {packVersion,ruleVersion} = pack.manifest;
  if (packVersion<state.latestPack) throw new ApiError(409,'STALE_PACK',{lastSequence:state.lastSequence});
  const pick = forced ? {id:forced.correctSense,p:state.progress[forced.correctSense]??blank()} :
    candidate(pack,state,selection);
  if (!pick) return null;
  const {id,p,due} = pick;
  const w = pack.senses.get(id).word;
  const {level,note} = levelFor(p);
  const role = Number.isFinite(due) ? 'retry' : 'start';
  const reason = [role==='retry'?'到期复习':mode==='demo'?'指定首题':mode==='fixed'?'专项练习':'智能推荐',
    explain(pack,id,p),mode==='smart'?note:'固定 '+(questionLevel??forced.questionLevel)].join(' · ');
  const card = {roundId:`r${state.lastSequence+1}-${packVersion}-${id}`,packVersion,ruleVersion,
    mode,wordId:w.wordId,wordLevel:w.wordLevel,targetSense:id,questionLevel:questionLevel??forced?.questionLevel??level,reason};
  return take(pack,state,card,role,[],forced);
}

function remember(state,q,req,correct,pass) {
  state.lastSequence = req.sequence;
  state.lastAnsweredAt = req.answeredAt;
  state.seen[q.questionId] = req.sequence;
  const p = state.progress[q.correctSense] ??= blank();
  if (!req.hintUsed) {
    p.lastSequence = req.sequence;
    p.recent = [...p.recent,{level:q.questionLevel,pass,mistake:correct?null:req.chosenSense}].slice(-3);
  }
}

// Called on a private, uncommitted copy. No input score, next ID or schedule is trusted.
export function applyAttempt(packs,state,raw,{demo=false}={}) {
  const req = parseV2(raw);
  if (req.sequence!==state.lastSequence+1) throw new ApiError(409,
    req.sequence<=state.lastSequence?'EVENT_CONFLICT':'SEQUENCE_GAP',{lastSequence:state.lastSequence});
  if (Date.parse(req.answeredAt)<Date.parse(req.selection.selectedAt)) fail('answeredAt');
  const pack = packs.get(req.packVersion);
  const card = selectCard(packs,state,req.selection,{version:req.packVersion,demo});
  if (!card) throw new ApiError(409,'NO_QUESTION',{lastSequence:state.lastSequence});
  for (const key of ['packVersion','ruleVersion','roundId','questionId','hintUsed']) {
    if (req[key]!==card[key]) fail(key);
  }
  const q = pack.questions.get(req.questionId);
  if (!q.choiceIds.includes(req.chosenSense)) fail('chosenSense');
  const words = tokens(q.sentence);
  if (req.cueIndices.some(i=>!words[i] || i===q.targetIndex)) fail('cueIndices');
  const {wordId,role,targetSense} = card;
  const correct = q.correctSense===req.chosenSense;
  const cueMatched = req.cueIndices.some(i=>q.cueIndices.includes(i));
  const pass = correct && cueMatched && !req.hintUsed;
  const firstTransfer = role==='transfer' && !card.repeated;
  const used = [...(state.rounds[wordId]?.used??[]),q.questionId];
  remember(state,q,req,correct,pass);
  state.latestPack = Math.max(state.latestPack,card.packVersion);
  const p = state.progress[targetSense];
  let next = null, reviewAt = null, reason, reviewQuestionId = null;
  if (role==='transfer' || role==='retry') {
    delete state.rounds[wordId];
    if (!pass) {
      p.stage=0; p.reviewAt=req.answeredAt; reason='today';
    } else if (p.reviewAt && Date.parse(req.answeredAt)<Date.parse(p.reviewAt)) {
      reason='keep_due';
    } else {
      p.stage = Math.min(p.stage+1,3);
      p.reviewAt=dueAfter(req.answeredAt,[0,1,3,7][p.stage]);
      reason=['','tomorrow','review_3d','review_7d'][p.stage];
    }
    reviewAt=p.reviewAt;
    reviewQuestionId=reviewCard(pack,state,targetSense).questionId;
  } else {
    reason = role!=='start' ? 'transfer' : !correct ? 'contrast' : !cueMatched ? 'guided' : 'transfer';
    const label = id=>pack.senses.get(id).label;
    const why = reason==='contrast' ? `刚把「${label(targetSense)}」选成「${label(req.chosenSense)}」，对照另一义` :
      reason==='guided' ? '词义正确，依据不足，先看提示' :
      (role==='start' ? '已找到依据' : '回到「'+label(targetSense)+'」')+'，换句独立判断';
    next=take(pack,state,{...card,reason:why},reason,used);
    state.rounds[wordId]={card:next,used,updated:req.sequence};
  }
  return {ackSequence:req.sequence,card,correct,cueMatched,pass,firstTransfer,
    targetSense,nextQuestionId:next?.questionId??null,next,reason,reviewAt,reviewQuestionId,stage:p.stage};
}

export function importLegacy(pack,records,schedules) {
  const state = emptyState();
  for (const {request:req,response:r} of records) {
    const q = pack.questions.get(pack.manifest.legacyMap[req.questionId]);
    remember(state,q,req,r.correct,r.correct && r.cueMatched && !req.hintUsed);
  }
  for (const {sense,stage,review_at} of schedules) {
    Object.assign(state.progress[sense],{stage,reviewAt:review_at});
  }
  return state;
}
