import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { local,stream,disk,A,at,client } from './support.mjs';
import { start } from '../src/http.mjs';
import { readJson } from '../../tools/catalog.mjs';
import { digest } from '../../tools/practice-core.mjs';
import { replay } from '../../tools/replay.mjs';
import { replayV2 } from '../../tools/replay-v2.mjs';
import { standardPack,registry } from '../src/pack-v2.mjs';
import { applyAttempt,emptyState } from '../src/engine-v2.mjs';

const cases=name=>readJson(new URL('../../data/fixtures/3.5/'+name+'.v2.json',import.meta.url));
const [mixed,spaced]=cases('paths').profiles;
const http=cases('http');
const path='/v2/attempts',profile=mixed.profileId;
const req=i=>mixed.steps[i].request;
const first=req(0);
const actual=async(c,p=profile)=>c.ok('/v2/summary',p);
function persisted(t) {
  const apps=[];
  t.after(async()=>{ for(const app of apps) await app.close(); });
  const filename=disk(t);
  return {filename,open:async options=>{
    const app=await start({filename,...options});
    apps.push(app);
    return client(app.url);
  }};
}
async function send(c,i,p=profile) {
  assert.deepEqual(await c.ok(path,p,req(i)),mixed.steps[i].expected);
}

test('3.5 HTTP 目录和题包原始字节摘要匹配清单，只提供标准题，保留 v1 独立回放',async t=>{
  const c=await local(t);
  const m=await c.ok('/v2/manifest',null);
  assert.deepEqual([m.words,m.senses,m.questions,m.apiVersion,m.packVersion,m.catalogVersion,m.ruleVersion,m.modelVersion],
    [60,120,1800,2,2,1,'1.0.0','1.0.0']);
  assert.deepEqual(m.available,[2]);
  for (const sub of ['catalog','pack']) {
    const body=await (await fetch(c.url+'/v2/'+sub+'?packVersion=2')).text();
    assert.equal(digest(body),m[sub+'Sha256']);
    if(sub==='pack') assert.ok(JSON.parse(body).every(r=>r.purpose==='practice'));
  }
  for(const url of ['/v2/train','/v2/test','/v2/validation','/demo/v2','/demo/v2/events']) {
    assert.equal((await c.call(url,null)).status,404);
  }
  assert.equal((await c.call('/v2/pack?packVersion=9',null)).status,422);
  assert.equal((await c.call('/v2/catalog?packVersion=02',null)).status,400);
  assert.equal((await c.call('/v2/summary',null)).status,400);
  assert.equal((await c.call('/v2/attempts',profile)).status,405);
  const opts={port:Number(new URL(c.url).port),log:()=>{}};
  assert.deepEqual(await replay({...opts,first:true}),{saved:3,duplicates:0,total:3,correct:2});
  assert.deepEqual(await replay(opts),{saved:5,duplicates:3,total:8,correct:7});
  assert.deepEqual(await replay(opts),{saved:0,duplicates:8,total:8,correct:7});
  assert.deepEqual(await replayV2(opts),{saved:6,duplicates:0,total:6,correct:5});
  assert.equal((await replay({...opts,check:true})).correct,7);
});

test('3.5 GET 可重放，字段白名单、跨义、时间、线索、版本、轮次、跳题均先拒绝再落库',async t=>{
  const c=await local(t);
  assert.deepEqual(await c.ok(http.preview.path,profile),http.preview.body);
  assert.deepEqual(await c.ok('/v2/state',profile),emptyState());
  for (const [field,value,expected=field] of [
    ['eventId','bad'],['questionId','Q101'],['questionId',req(2).questionId],
    ['cueIndices',[999]],['cueIndices',[-2]],['cueIndices',[1,1]],['cueIndices',[1,2,3]],
    ['cueIndices',[standardPack().questions.get(first.questionId).targetIndex]],
    ['chosenSense','assume.accept'],['hintUsed',true],['answeredAt','2026-12-01T00:00:00Z'],
    ['answeredAt','2026-11-31T00:00:00Z'],['roundId','other'],['ruleVersion','2'],
    ['predicted','assume.accept','body'],['image','private','body'],['sentence','private','body'],
    ['selection',{...first.selection,photo:'local'},'selection']
  ]) {
    const bad=await c.call(path,profile,{...first,[field]:value});
    assert.equal(bad.status,422,field);
    assert.equal(bad.body.field,expected);
  }
  assert.equal((await c.call(path,profile,{...first,packVersion:15})).body.code,'UNKNOWN_PACK');
  for(const bad of ['wordId=unknown','wordId=interest&wordLevel=L3','targetSense=missing','mode=fixed',
    'questionLevel=Q1','mode=fixed&questionLevel=Q4','wordId=interest&targetSense=assume.accept','packVersion=2']){
    assert.equal((await c.call('/v2/next?'+bad,profile)).status,422,bad);
  }
  assert.equal((await c.call('/v2/next?mode=smart&mode=fixed',profile)).status,400);
  assert.equal((await actual(c)).total,0);
  await send(c,0);
  const mismatch=await c.call('/v2/next?mode=fixed&wordId=interest&questionLevel=Q2&selectedAt='+req(1).selection.selectedAt,profile);
  assert.equal(mismatch.body.code,'ROUND_LOCKED');
  assert.equal((await c.call(path,profile,{...req(1),selection:first.selection})).body.field,'selectedAt');
  assert.equal((await actual(c)).total,1);
});

test('3.5 指定首题仅在显式演示模式的 MIX 可用，六题映射保持题干和支持词',async t=>{
  const on=await local(t,{demo:true}),off=await local(t);
  const questionId=standardPack().manifest.legacyMap.Q101;
  const query='/v2/next?mode=demo&questionId='+questionId;
  assert.equal((await off.call(query,profile)).status,403);
  assert.equal((await on.call(query,'A')).status,403);
  const {selection,card}=await on.ok(query,profile);
  assert.equal(card.questionId,questionId);
  const demoReq={...first,selection,questionId,answeredAt:selection.selectedAt};
  assert.equal((await off.call(path,profile,demoReq)).status,403);
  assert.equal((await on.ok(path,profile,demoReq)).reason,'contrast');
  const [row]=(await on.ok('/v2/history',profile)).items;
  assert.equal(row.sentence,'The bank charges interest on student loans.');
  assert.deepEqual(row.reference,['bank','loans']);
});

test('3.5 请求和响应逐条对照，跨词乱序/同 ID 异内容/同序号异 ID 与跳号不改变统计',async t=>{
  const c=await local(t);
  for(let i=0;i<=6;i++) {
    for (const sample of http.errors.filter(e=>e.after===i)) {
      const before=await actual(c);
      const bad=await c.call(path,profile,sample.request);
      assert.equal(bad.status,sample.status);
      assert.deepEqual(bad.body,sample.expected);
      assert.deepEqual(await actual(c),before);
    }
    if(i===0) assert.deepEqual((await c.call(path,profile,req(1))).body,{code:'SEQUENCE_GAP',lastSequence:0});
    if(i===1) assert.deepEqual((await c.call(path,profile,{...first,eventId:randomUUID()})).body,{code:'EVENT_CONFLICT',lastSequence:1});
    if(i<6) {
      const step=mixed.steps[i];
      const preview=await c.ok('/v2/next?'+new URLSearchParams(step.request.selection),profile);
      assert.deepEqual(preview,{lastSequence:i,selection:step.request.selection,card:step.expected.card});
      await send(c,i);
    }
  }
  assert.deepEqual((await c.ok('/v2/review',profile)).items,mixed.reviews);
});

test('3.5 混合档案按词、义、词档、题档守恒，支持词和混淆可定位到原题',async t=>{
  const c=await local(t);
  for(let i=0;i<6;i++) await send(c,i);
  const s=await actual(c);
  assert.deepEqual([s.words,s.senses,s.questions,s.total,s.correct,s.independentTotal,s.independentCorrect,s.hints,
    s.independentPass,s.firstPassed,s.firstTransfers,s.replays],[2,3,6,6,5,5,4,1,3,2,2,0]);
  for(const group of [s.bySense,s.byWord,s.byWordLevel,s.byQuestionLevel]) {
    for(const key of ['total','correct','independentCorrect','independentPass','hints','firstTransfers']) {
      assert.equal(group.reduce((n,r)=>n+r[key],0),s[key]);
    }
  }
  assert.deepEqual(s.byWordLevel.map(x=>[x.id,x.independentCorrect,x.independentTotal]),[['L1',2,3],['L3',2,2]]);
  assert.deepEqual(s.byQuestionLevel.map(x=>[x.id,x.hints]),[['Q3',0],['Q1',1]]);
  assert.deepEqual(s.confusions,[{from:'interest.money',to:'interest.hobby',answer:'利息',choice:'兴趣',count:1,independent:1}]);
  const {items}=await c.ok('/v2/history',profile);
  assert.deepEqual(items[0].reference,['bonds']);
  assert.equal(items[0].choice,'兴趣');
  assert.equal(items[2].targetSense,'interest.money');
  assert.equal(items[2].correctSense,'interest.hobby');
  assert.deepEqual(items[5].cues,['duties']);
  assert.doesNotMatch(JSON.stringify(items),/eventId|request_json|answeredAt/);
});

test('3.5 两个独立 SQLite 连接并发同一请求 20 次，只产生一个事件，按档案隔离',async t=>{
  const {open}=persisted(t);
  const a=await open(),b=await open();
  const calls=Array.from({length:20},(_,i)=>(i%2?a:b).call(path,profile,{...first,eventId:i%2?first.eventId:first.eventId.toUpperCase()}));
  const out=await Promise.all(calls);
  assert.equal(out.filter(r=>r.headers.get('X-Idempotent-Replay')==='false').length,1);
  for(const r of out) assert.deepEqual(r.body,mixed.steps[0].expected);
  await send(b,0,'another');
  assert.equal((await actual(b)).total,1);
  assert.equal((await actual(a)).replays,19);
  assert.equal((await actual(a,'another')).replays,0);
  await send(a,1);
  const retry=await b.call(path,profile,Object.fromEntries(Object.entries(first).reverse()));
  assert.equal(retry.headers.get('X-Idempotent-Replay'),'true');
  assert.deepEqual(retry.body,mixed.steps[0].expected);
  assert.equal((await actual(b)).lastSequence,2);
  assert.equal((await actual(b)).replays,20);
});

test('3.5 同一序号两份不同请求并发，只允许一份生效',async t=>{
  const c=await local(t);
  const out=await Promise.all([c.call(path,profile,first),
    c.call(path,profile,{...first,eventId:randomUUID(),chosenSense:'interest.money'})]);
  assert.deepEqual(out.map(r=>r.status).sort(),[200,409]);
  assert.equal((await actual(c)).total,1);
  const r=out.find(r=>r.status===200).body;
  assert.deepEqual((await c.ok('/v2/review',profile)).pending,[r.next]);
});

test('3.5 复习对照在实际 HTTP 与本地同规则运行，独立时间序列和重发原始响应保持一致',async t=>{
  const c=await local(t),state=emptyState(),packs=registry();
  const id=spaced.profileId;
  for(const {request,expected} of spaced.steps){
    assert.deepEqual(applyAttempt(packs,state,request),expected);
    assert.deepEqual(await c.ok(path,id,request),expected);
    assert.deepEqual(await c.ok('/v2/state',id),state);
  }
  assert.deepEqual((await c.ok('/v2/review',id)).items,spaced.reviews);
  for(const {request,expected} of spaced.steps) assert.deepEqual(await c.ok(path,id,request),expected);
  assert.equal((await actual(c,id)).replays,6);
  assert.equal((await actual(c)).total,0);
});

test('3.5 SSE 只推 MIX 已提交的记录，失败事务、重发和其他档案不产生新作答，重连可补齐',async t=>{
  const {filename,open}=persisted(t),errors=[];
  const c=await open({demo:true,onError:e=>errors.push(e.message)});
  const db=new DatabaseSync(filename);
  let feed=await stream(c.url,'/demo/v2/events');
  try {
    assert.equal((await feed.read('snapshot')).savedCount,0);
    await send(c,0,'secret');
    await c.answer('A',at(A));
    await send(c,0);
    assert.equal((await feed.read('attempt')).sequence,1);
    assert.equal((await feed.read('snapshot')).savedCount,1);
    db.exec(`CREATE TRIGGER abort_projection BEFORE UPDATE ON v2_profiles
      BEGIN SELECT RAISE(ABORT,'projection failed'); END`);
    const before=await actual(c),state=await c.ok('/v2/state',profile);
    assert.equal((await c.call(path,profile,req(1))).status,500);
    assert.match(errors[0],/projection failed/);
    assert.deepEqual(await actual(c),before);
    assert.deepEqual(await c.ok('/v2/state',profile),state);
    assert.equal(db.prepare('SELECT count(*) n FROM v2_attempts WHERE profile_id=?').get(profile).n,1);
    db.exec('DROP TRIGGER abort_projection');
    await send(c,0);
    const dup=await feed.read('snapshot');
    assert.equal(dup.summary.replays,1);
    assert.equal(dup.savedCount,1);
    await send(c,1);
    assert.equal((await feed.read('attempt')).sequence,2);
    const two=await feed.read('snapshot');
    assert.equal(two.queue.pending.length,2);
    feed.close();
    for(let i=2;i<6;i++) await send(c,i);
    feed=await stream(c.url,'/demo/v2/events');
    const snap=await feed.read('snapshot');
    assert.equal(snap.savedCount,6);
    assert.deepEqual(snap.queue.items,mixed.reviews);
    assert.doesNotMatch(JSON.stringify(snap),/secret|eventId|answeredAt|request_json|Q101/);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  } finally {feed.close(); db.close();}
});
