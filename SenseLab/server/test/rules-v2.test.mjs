import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { standardPack,registry,compileBundle,bundled } from '../src/pack-v2.mjs';
import { emptyState,selectCard,applyAttempt,reviews } from '../src/engine-v2.mjs';
import { digest,json } from '../../tools/practice-core.mjs';
import { readJson } from '../../tools/catalog.mjs';
import { buildCases } from '../../tools/cases-v2.mjs';

const pack=standardPack(),packs=registry();
const now='2026-12-13T10:00:00Z', demo={demo:true};
const smart={mode:'smart',selectedAt:now};
const fixed={mode:'fixed',wordId:'interest',targetSense:'interest.money',selectedAt:now,questionLevel:'Q3'};
function answer(state,selection,kind='pass',answeredAt=selection.selectedAt) {
  const c=selectCard(packs,state,selection,demo);
  const q=pack.questions.get(c.questionId);
  return applyAttempt(packs,state,{
    sequence:state.lastSequence+1,eventId:randomUUID(),selection,answeredAt,packVersion:c.packVersion,
    ruleVersion:c.ruleVersion,questionId:c.questionId,roundId:c.roundId,hintUsed:c.hintUsed,
    cueIndices:kind==='pass'?q.cueIndices.slice(0,1):[],
    chosenSense:kind==='wrong'?q.choiceIds.find(id=>id!==q.correctSense):q.correctSense
  },demo);
}

test('3.5 全部 1800 个指定首题 × 三条真实分支，确认目标、提示、题档、题号不重复及排期',()=>{
  const ids=new Set(), starts=new Set();
  let paths=0;
  for (const q of pack.rows) {
    ids.add(q.correctSense);
    starts.add(q.questionId);
    for (const [kind,reason] of [['wrong','contrast'],['weak','guided'],['pass','transfer']]) {
      const s=emptyState();
      const a=answer(s,{mode:'demo',questionId:q.questionId,selectedAt:now},kind);
      assert.equal(a.card.questionId,q.questionId);
      assert.equal(a.correct,kind!=='wrong');
      assert.equal(a.reason,reason);
      assert.equal(a.next.role,reason);
      const mid=pack.questions.get(a.nextQuestionId);
      assert.equal(mid.wordId,q.wordId);
      assert.equal(mid.questionLevel,q.questionLevel);
      assert.equal(mid.correctSense===q.correctSense,kind!=='wrong');
      assert.equal(a.next.hintUsed,kind==='weak');
      if (kind==='weak') assert.ok(mid.hint);
      assert.notEqual(a.nextQuestionId,q.questionId);
      const b=kind==='pass'?a:answer(s,smart,'wrong');
      assert.equal(b.reason,'transfer');
      assert.equal(b.next.targetSense,q.correctSense);
      assert.equal(b.next.roundId,a.card.roundId);
      assert.equal(b.next.questionLevel,q.questionLevel);
      const transfer=pack.questions.get(b.nextQuestionId);
      assert.equal(transfer.correctSense,q.correctSense);
      assert.notEqual(transfer.questionId,q.questionId);
      if(kind!=='pass') assert.notEqual(transfer.questionId,mid.questionId);
      assert.equal(transfer.hint,null);
      const end=answer(s,smart);
      assert.ok(end.firstTransfer && end.pass);
      assert.equal(end.reviewAt,'2026-12-14T01:00:00Z');
      assert.notEqual(end.reviewQuestionId,transfer.questionId);
      assert.equal(s.lastSequence,kind==='pass'?2:3);
      assert.deepEqual(s.rounds,{});
      assert.deepEqual(reviews(pack,s).map(r=>r.targetSense),[q.correctSense]);
      paths++;
    }
  }
  assert.deepEqual([ids.size,starts.size,paths],[120,1800,5400]);
});

test('3.5 不经演示入口，120 义 × 三档可独立选取，九种组合每格覆盖 40 个义项',()=>{
  const counts={};
  for(const [id,{word:w}] of pack.senses) for(const level of ['Q1','Q2','Q3']) {
    const opts={mode:'fixed',wordLevel:w.wordLevel,questionLevel:level,selectedAt:now};
    const card=selectCard(packs,emptyState(),{...opts,targetSense:id});
    assert.equal(card.wordLevel,w.wordLevel);
    assert.equal(card.wordId,w.wordId);
    assert.equal(card.questionLevel,level);
    assert.equal(card.targetSense,id);
    const key=w.wordLevel+level;
    counts[key]=(counts[key]??0)+1;
    const first=selectCard(packs,emptyState(),opts);
    assert.deepEqual([first.wordLevel,first.questionLevel],[w.wordLevel,level]);
  }
  assert.equal(Object.keys(counts).length,9);
  assert.ok(Object.values(counts).every(n=>n===40));
});

test('3.5 智能首次同分按 ID，指定单词不改题档，查询不产生作答或进度',()=>{
  const s=emptyState();
  const c=selectCard(packs,s,smart);
  assert.equal(c.targetSense,'account.banking');
  assert.equal(c.questionLevel,'Q1');
  assert.deepEqual(selectCard(packs,s,{...smart}),c);
  assert.deepEqual(s,emptyState());
  assert.equal(selectCard(packs,s,{...smart,wordId:'assume'}).wordId,'assume');
});

test('3.5 最近三个无提示窗口，错义优先于弱依据，过期样本不挤占新词',()=>{
  const s=emptyState();
  const good={level:'Q1',pass:true,mistake:null};
  const wrong={...good,pass:false,mistake:'interest.hobby'};
  const weak={...good,pass:false};
  s.lastSequence=4;
  s.progress['interest.money']={stage:0,reviewAt:null,lastSequence:4,recent:[wrong]};
  s.progress['assume.accept']={stage:0,reviewAt:null,lastSequence:2,recent:[weak]};
  const a=selectCard(packs,s,smart);
  assert.equal(a.targetSense,'interest.money');
  assert.match(a.reason,/上次把「利息」选成「兴趣」/);
  assert.equal(a.questionLevel,'Q1');
  answer(s,smart);
  answer(s,smart);
  assert.match(selectCard(packs,s,smart).reason,/依据不足/);
  answer(s,fixed);answer(s,smart);
  assert.deepEqual(s.progress['interest.money'].recent.map(r=>r.pass),[true,true,true]);
  delete s.progress['interest.money'].reviewAt;
  delete s.progress['assume.accept'];
  assert.equal(selectCard(packs,s,smart).targetSense,'account.banking');
});

test('3.5 连续两次通过升档，连续错义或线索不足降档，带提示不进入窗口，固定档不随表现变动',()=>{
  const s=emptyState(), target={...smart,targetSense:fixed.targetSense};
  answer(s,target);answer(s,smart);
  assert.equal(selectCard(packs,s,target),null);
  assert.equal(reviews(pack,s)[0].questionLevel,'Q2');
  const r=answer(s,fixed,'weak');
  assert.equal(r.next.questionLevel,'Q3');
  const before=structuredClone(s.progress[fixed.targetSense].recent);
  const guided=answer(s,smart);
  assert.equal(guided.card.hintUsed,true);
  assert.equal(guided.pass,false);
  assert.deepEqual(s.progress[fixed.targetSense].recent,before);
  assert.equal(answer(s,smart,'wrong').stage,0);
  const retry=selectCard(packs,s,smart);
  assert.equal(retry.questionLevel,'Q2');
  assert.match(retry.reason,/降一档/);
  assert.equal(selectCard(packs,s,fixed).questionLevel,'Q3');
  answer(s,smart,'wrong');answer(s,smart,'weak');
  assert.equal(selectCard(packs,s,smart).questionLevel,'Q1');
});

test('3.5 跨词锁定模式与轮次，智能先续最近一轮，再到期复习，明确切词能继续旧进度',()=>{
  const s=emptyState();
  answer(s,{...smart,wordId:'account'});answer(s,smart,'wrong');
  const a=answer(s,fixed,'wrong');
  const b=answer(s,{...smart,wordId:'assume'},'weak');
  assert.deepEqual(selectCard(packs,s,smart),b.next);
  assert.deepEqual(selectCard(packs,s,{...smart,wordId:'interest'}),a.next);
  assert.throws(()=>selectCard(packs,s,{...fixed,questionLevel:'Q2'}),{message:'ROUND_LOCKED'});
  const transfer=answer(s,{...smart,wordId:'interest'});
  assert.equal(transfer.next.mode,'fixed');
  assert.equal(transfer.next.roundId,a.card.roundId);
  answer(s,smart);answer(s,smart);answer(s,smart);
  assert.equal(selectCard(packs,s,smart).wordId,'account');
  assert.equal(selectCard(packs,s,smart).role,'retry');
});

test('3.5 香港零点前后按作答日排期，太早的专项练习不提前升复习阶段',()=>{
  const s=emptyState();
  answer(s,fixed);
  const first=answer(s,smart,'pass','2026-12-13T15:59:59.999Z');
  assert.equal(first.reviewAt,'2026-12-14T01:00:00Z');
  const early={...fixed,selectedAt:'2026-12-13T16:00:00Z'};
  answer(s,early);
  const extra=answer(s,early);
  assert.equal(extra.stage,1);
  assert.equal(extra.reason,'keep_due');
  assert.equal(extra.reviewAt,first.reviewAt);
  const other={...smart,wordId:'assume',selectedAt:early.selectedAt};
  answer(s,other);
  assert.equal(answer(s,other).reviewAt,'2026-12-15T01:00:00Z');
  assert.equal(selectCard(packs,s,{...smart,selectedAt:first.reviewAt}).questionId,reviews(pack,s)[0].nextQuestionId);
});

test('3.5 到期从 1 到 3 到 7 天，再错当天重练，下一次通过重置为 1 天',()=>{
  const s=emptyState();
  answer(s,smart);
  let r=answer(s,smart);
  for(const [date,stage,reason] of [['14',2,'review_3d'],['17',3,'review_7d'],['24',0,'today'],['24',1,'tomorrow']]) {
    assert.equal(r.reviewAt,'2026-12-'+date+'T01:00:00Z');
    r=answer(s,{...smart,selectedAt:r.reviewAt},stage?'pass':'weak');
    assert.equal(r.stage,stage);
    assert.equal(r.reason,reason);
  }
  assert.equal(r.reviewAt,'2026-12-25T01:00:00Z');
});

test('3.5 同一词两个义项分开排期，优先最早到期，复习答错只重置目标义',()=>{
  const s=emptyState();
  answer(s,fixed);answer(s,smart);
  const other={...fixed,targetSense:'interest.hobby',selectedAt:'2026-12-13T17:01:00Z'};
  answer(s,other);answer(s,other);
  const before=reviews(pack,s);
  assert.equal(before.length,2);
  const result=answer(s,{...smart,selectedAt:'2026-12-16T01:00:00Z'},'wrong');
  assert.equal(result.targetSense,'interest.money');
  assert.equal(result.stage,0);
  assert.deepEqual(reviews(pack,s)[0],before[1]);
});

test('3.5 五句耗尽前不重用，之后按最久未见且不重复刚做过的句子，重复迁移排除',()=>{
  const s=emptyState(), seen=new Map();
  let repeated=0;
  for(let i=0;i<12;i++){
    const first=answer(s,fixed);
    const cards=[first.card,first.next];
    assert.notEqual(first.card.questionId,first.nextQuestionId);
    for (const c of cards) {
      const pool=pack.pools.get('interest.money/Q3').filter(q=>q.roles.includes(c.role) &&
        (c.role==='start'||q.questionId!==first.card.questionId));
      const age=q=>seen.get(q.questionId)??0;
      const expected=pool.sort((a,b)=>age(a)-age(b))[0];
      assert.equal(c.questionId,expected.questionId);
      assert.equal(c.notice,seen.has(c.questionId)?'这组新题已练完':null);
      if (seen.has(c.questionId) && c.role==='transfer') repeated++;
      seen.set(c.questionId,2*i+(c.role==='start'?1:2));
    }
    const b=answer(s,smart);
    assert.equal(b.firstTransfer,!b.card.repeated);
  }
  assert.equal(seen.size,5);
  assert.ok(repeated>0);
});

test('3.5 不信任版本、题号、跨词引用或错误题量，重新计算摘要也无法绕过校验',()=>{
  for(const mutate of [
    b=>b.rows[0].questionId=b.rows[1].questionId,
    b=>b.rows[0].choiceIds[0]='assume.accept',
    b=>b.rows[0].purpose='train',
    b=>b.rows.pop(),
    b=>b.manifest.ruleVersion='9.9.9',
    b=>b.manifest.legacyMap.Q101=b.manifest.legacyMap.Q102
  ]) {
    const b=bundled();
    mutate(b);
    b.manifest.packSha256=digest(json(b.rows));
    assert.throws(()=>compileBundle(b));
  }
});

test('3.5 Swift 作答对照与 HTTP 成功失败样例逐字段可复建',()=>{
  const cases=buildCases();
  for (const [name,value] of Object.entries(cases)) {
    assert.deepEqual(readJson(new URL('../../data/fixtures/3.5/'+name,import.meta.url)),value);
  }
  assert.deepEqual(cases['paths.v2.json'].profiles.map(p=>p.steps.length),[6,6]);
});
