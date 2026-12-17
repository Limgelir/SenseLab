import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { A,B,C,at,contract,local,pack } from './support.mjs';
import { preparePack } from '../src/learning.mjs';
import { decide as prototypeDecision } from '../../prototype/flow.mjs';
import { replay } from '../../tools/replay.mjs';

test('HTTP health、题包与初始空档案，不开演示时不提供面板',async t=>{
  const c=await local(t);
  assert.deepEqual(await c.ok('/health',null),contract.health.body);
  assert.deepEqual(await c.ok('/v1/pack',null),pack);
  assert.deepEqual(await c.summary('A'),{lastSequence:0,total:0,correct:0,bySense:[],confusions:[]});
  assert.deepEqual(await c.review('A'),{lastSequence:0,items:[]});
  for(const route of ['/demo','/demo/events','/missing']) assert.equal((await c.call(route,null)).status,404);
});

test('坏题包提前失败，重复题号、位置、路由或引导角色均不可用',()=>{
  for(const change of [
    p=>p.questions[0].id='Q102', p=>p.questions[0].cueIndices=[3],
    p=>p.questions[0].targetIndex=1, p=>p.route.transfer='Q400',
    p=>p.questions[3].hint='', p=>p.questions[1].correctSense='interest.money'
  ]) {
    const invalid=structuredClone(pack);change(invalid);
    assert.throws(()=>preparePack(invalid));
  }
});

test('三个档案八次真实请求，逐字段匹配第一阶段冻结的响应、复习、统计',async t=>{
  const c=await local(t);
  for(const path of [A,B,C]) {
    for(const {request,expected} of path.steps) {
      const r=await c.post(path.profileId,request);
      assert.equal(r.status,200);
      assert.equal(r.headers.get('x-idempotent-replay'),'false');
      assert.deepEqual(r.body,expected);
    }
  }
  assert.deepEqual(await c.summary('A'),contract.summary.body);
  assert.deepEqual(await c.review('A'),contract.review.body);
  const b=await c.summary('B'), cc=await c.summary('C');
  assert.deepEqual([b.total,b.correct,cc.total,cc.correct],[2,2,3,3]);
  assert.deepEqual(cc.bySense,[{sense:'interest.money',independentTotal:2,independentCorrect:2}]);
  assert.equal((await c.review('C')).items[0].confusedWith,null);
});

test('首题 44 种合法组合与离线原型一致，同一事件可独立用于不同档案',async t=>{
  const c=await local(t);
  const possible=[0,1,2,4,5,6];
  const cues=[[],...possible.map(i=>[i]),...possible.flatMap((i,n)=>possible.slice(n+1).map(j=>[i,j]))];
  const counts={Q102:0,Q103:0,Q104:0};
  let i=0;
  for (const {id} of pack.senses) for(const cueIndices of cues) {
    const req={...at(A),chosenSense:id,cueIndices};
    const body=await c.answer('run-'+i++,req);
    assert.deepEqual(body,prototypeDecision(pack,req));
    counts[body.nextQuestionId]++;
  }
  assert.deepEqual(counts,{Q102:22,Q103:11,Q104:11});
});

test('交换身份不能改变分流，首题选对但说不准仍计分',async t=>{
  const c=await local(t);
  assert.equal((await c.answer('A',at(B))).nextQuestionId,'Q103');
  assert.equal((await c.answer('B',at(A))).nextQuestionId,'Q102');
  assert.equal((await c.answer('C',{...at(B),cueIndices:[]})).nextQuestionId,'Q104');
  assert.equal((await c.summary('C')).correct,1);
});

test('错误义项与混淆方向按当前题记录，对照题答错仍以利息为目标',async t=>{
  const c=await local(t);
  await c.answer('A',at(A));
  const result=await c.answer('A',{...at(A,1),chosenSense:'interest.money'});
  assert.deepEqual([result.correct,result.targetSense,result.nextQuestionId],[false,'interest.money','Q103']);
  await c.answer('A',at(A,2));
  assert.equal((await c.summary('A')).confusions.length,2);
  assert.deepEqual(await c.review('A'),contract.review.body);
});

test('缺失档案、错误方法、非法媒体或 JSON、过长请求均不写入',async t=>{
  const c=await local(t);
  const path='/v1/attempts';
  assert.deepEqual((await c.post(null,at(A))).body,contract.errors[0].body);
  assert.equal((await c.post('a b',at(A))).status,400);
  assert.equal((await c.call(path,'A')).status,405);
  for(const [opts,status] of [
    [{headers:{'Content-Type':'text/plain'}},415],
    [{body:'not json'},400], [{body:'x'.repeat(8193)},413],
    [{headers:{Origin:'https://example.invalid'}},403]
  ]) assert.equal((await c.call(path,'A',at(A),opts)).status,status);
  assert.equal((await c.summary('A')).total,0);
});

test('非法 ID、时间、题号、线索、提示和非白名单字段均返回 422，合法请求可继续',async t=>{
  const c=await local(t);
  for (const patch of [{eventId:'bad'},{sequence:0},{sequence:1.2},{packVersion:2},{questionId:'Q104'},
      {questionId:'Q000'}, {chosenSense:'unknown'}, {hintUsed:true},{hintUsed:0},
      {answeredAt:'2026-02-30T08:10:00Z'}, {answeredAt:'2026-12-13T08:10:00'},
      {image:'not accepted'},{correct:true},{expected:42},{profileId:'B'}]) {
    const r=await c.post('A',{...at(A),...patch});
    assert.equal(r.status,422,JSON.stringify(patch));
  }
  for(const cueIndices of [[3],[7],[1,1],[0,1,6],null,[true],[-1],[0.5],['1']]){
    const r=await c.post('A',{...at(A),cueIndices});
    assert.equal(r.status,422);
    assert.deepEqual(r.body,contract.errors[3].body);
  }
  assert.equal((await c.summary('A')).total,0);
  assert.deepEqual(await c.answer('A',at(A)),A.steps[0].expected);
});

test('冲突、缺序、越题、时间倒退不推进进度，补齐缺项后成功',async t=>{
  const c=await local(t);
  await c.answer('A',at(A));
  for (const [req,i] of [[at(A,2),1],[{...at(A),chosenSense:'interest.money'},2],[{...at(A),eventId:randomUUID()},2]]) {
    const r=await c.post('A',req);
    assert.equal(r.status,409);
    assert.deepEqual(r.body,contract.errors[i].body);
  }
  assert.equal((await c.post('A',{...at(A,2),sequence:2})).status,422);
  assert.equal((await c.post('A',{...at(A,1),answeredAt:'2026-12-12T00:00:00Z'})).status,422);
  assert.equal((await c.summary('A')).lastSequence,1);
  await c.answer('A',at(A,1));
  await c.answer('A',at(A,2));
  assert.deepEqual(await c.review('A'),contract.review.body);
});

test('并发重发 16 次，仅 1 个新提交，其余得到同一结果',async t=>{
  const c=await local(t);
  const results=await Promise.all(Array.from({length:16},()=>c.post('B',at(B))));
  assert.equal(results.filter(x=>x.headers.get('x-idempotent-replay')==='false').length,1);
  for (const r of results) assert.deepEqual(r.body,B.steps[0].expected);
  const reordered=Object.fromEntries(Object.entries(at(B)).reverse());
  reordered.cueIndices=[6,1];
  assert.equal((await c.post('B',reordered)).headers.get('x-idempotent-replay'),'true');
  assert.equal((await c.summary('B')).total,1);
});

test('并发不同事件抢同一序号只接受一个',async t=>{
  const c=await local(t);
  const both=await Promise.all([c.post('A',at(A)),c.post('A',at(B))]);
  assert.deepEqual(both.map(r=>r.status).sort(),[200,409]);
  assert.equal((await c.summary('A')).total,1);
});

test('回放工具可运行首题、全量补齐、重复全量和纯读取',async t=>{
  const c=await local(t);
  const run=options=>replay({port:Number(new URL(c.url).port),log:()=>{},...options});
  assert.deepEqual(await run({first:true}),{saved:3,duplicates:0,total:3,correct:2});
  assert.deepEqual(await run({}),{saved:5,duplicates:3,total:8,correct:7});
  assert.deepEqual(await run({}),{saved:0,duplicates:8,total:8,correct:7});
  assert.deepEqual(await run({check:true}),{saved:0,duplicates:0,total:8,correct:7});
});
