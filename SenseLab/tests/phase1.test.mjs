import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { output, render } from '../tools/build-prototype.mjs';
import { tokens, normalize, lookup, cueToggle, acceptable, canSubmit, decide,
  nextMorning, newLearner, questionState, submit } from '../prototype/flow.mjs';

const json = async name => JSON.parse(await readFile(new URL('../data/' + name,import.meta.url),'utf8'));
const pack = await json('packs/interest.v1.json');
const paths = await json('fixtures/paths.v1.json');
const http = await json('fixtures/http.v1.json');
const start = pack.questions[0];
const first = paths[0].steps[0].request;
const money = 'interest.money', hobby = 'interest.hobby';
const samples = [
  ['Q101',money,'bank loans'], ['Q102',hobby,'music concert'],
  ['Q103',money,'savings earn'], ['Q104',money,'borrowers pay borrow'],
  ['Q105',hobby,'museum exhibition'], ['Q106',money,'lender mortgage']
];

test('题包有六道不重复的原题、两种词义及全部角色', () => {
  assert.equal(pack.packVersion,1);
  assert.equal(pack.word,'interest');
  assert.equal(pack.questions.length,6);
  assert.equal(new Set(pack.questions.map(q=>normalize(q.sentence))).size,6);
  assert.deepEqual(pack.senses.map(s=>[s.id,s.label]), [[hobby,'兴趣'], [money,'利息']]);
  assert.deepEqual(pack.route, {start:'Q101',contrast:'Q102',transfer:'Q103',guided:'Q104',extra:'Q105',retry:'Q106'});
});
test('逐词复核六道题的词义、目标位置、线索和提示', () => {
  for(const [id,sense,words] of samples) {
    const q = lookup(pack,id);
    const list = tokens(q.sentence.toLowerCase());
    assert.equal(list[q.targetIndex],pack.word);
    assert.equal(list.filter(w=>w===pack.word).length,1);
    assert.equal(q.correctSense,sense);
    assert.equal(q.cueIndices.map(i=>list[i]).join(' '),words);
    assert.equal(Boolean(q.hint), id==='Q104');
    assert.ok(q.explanation.length>=20 && q.translation.length>=8);
  }
});
test('校对只容忍空白、大小写、句末标点，实词变化或空文本不匹配', () => {
  const expected = normalize(start.sentence);
  assert.equal(expected, normalize(' THE  bank charges INTEREST on\nstudent loans! '));
  for(const wrong of ['','The bank charges interest on car loans.',start.sentence+' more','The bank. charges interest on student loans.'])
    assert.notEqual(normalize(wrong),expected);
});
test('接口样例覆盖计划的全部路由、档案头和指定状态码', async () => {
  const endpoints = Object.values(http).filter(e=>e.path);
  assert.deepEqual(endpoints.map(e=>e.method+' '+e.path).sort(),[
    'GET /health','GET /v1/pack','POST /v1/attempts','GET /v1/review',
    'GET /v1/summary','GET /demo','GET /demo/events'
  ].sort());
  assert.ok(endpoints.every(e=>e.status===200));
  assert.deepEqual(await json('fixtures/'+http.pack.bodyFile),pack);
  assert.deepEqual(await json('fixtures/'+http.attempt.exampleFile),paths);
  for(const op of ['attempt','review','summary']) assert.equal(http[op].headers['X-Profile-ID'],'A');
  assert.deepEqual(http.errors.map(e=>e.status),[400,409,409,422]);
  assert.equal(http.health.body.packVersion,pack.packVersion);
  assert.equal(http.events.mediaType,'text/event-stream');
});
test('8 条请求按档案有序，事件唯一，不含原句、图像、对错或预定路线', () => {
  const eventIds = new Set();
  assert.deepEqual(paths.map(p=>p.profileId),['A','B','C']);
  for(const {steps} of paths) for(const [i,{request:r}] of steps.entries()) {
    assert.deepEqual(Object.keys(r).sort(), ['answeredAt','chosenSense','cueIndices','eventId','hintUsed','packVersion','questionId','sequence']);
    assert.match(r.eventId,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.equal(eventIds.has(r.eventId),false);
    eventIds.add(r.eventId);
    assert.equal(r.sequence,i+1);
    assert.ok(Date.parse(r.answeredAt)>(i ? Date.parse(steps[i-1].request.answeredAt) : 0));
    assert.equal(r.packVersion,pack.packVersion);
    assert.equal(r.questionId,i ? steps[i-1].expected.nextQuestionId : 'Q101');
  }
  assert.equal(eventIds.size,8);
});
for (const p of paths) {
  const [route,count] = { A:[['Q101','Q102','Q103'],2],B:[['Q101','Q103'],2],C:[['Q101','Q104','Q103'],3]}[p.profileId];
  test('完整路径 '+p.profileId+'、逐字段响应、目标词义和最终日期',()=>{
    const l = newLearner(pack);
    for (const {request:r,expected} of p.steps) {
      assert.deepEqual(decide(pack,r),expected);
      l.round = questionState(r.questionId,pack);
      l.round.draft = {chosenSense:r.chosenSense,cueIndices:r.cueIndices,unsure:false};
      assert.equal(submit(pack,l,false,r.answeredAt),true);
      assert.deepEqual(l.history.at(-1).result,expected);
      assert.equal(expected.targetSense,money);
    }
    assert.deepEqual(l.history.map(x=>x.req.questionId),route);
    assert.equal(l.history.filter(x=>x.result.correct).length,count);
    assert.equal(l.history.at(-1).result.nextQuestionId,null);
    assert.equal(l.history.at(-1).result.reviewAt,'2026-12-14T01:00:00Z');
  });
}
test('穷举 Q101 的 44 种合法回答，三条路径互斥且可达',()=>{
  const positions=[0,1,2,4,5,6];
  const choices=[[],...positions.map(i=>[i]),...positions.flatMap((i,n)=>positions.slice(n+1).map(j=>[i,j]))];
  const counts={Q102:0,Q103:0,Q104:0};
  for (const chosenSense of [money,hobby]) for (const cueIndices of choices) {
    const res=decide(pack,{...first,chosenSense,cueIndices});
    const ref=cueIndices.includes(1)||cueIndices.includes(6);
    const id=chosenSense===hobby?'Q102':ref?'Q103':'Q104';
    assert.equal(res.nextQuestionId,id);
    assert.equal(res.correct,chosenSense===money);
    assert.equal(res.cueMatched,ref);
    counts[id]++;
  }
  assert.deepEqual(counts,{Q102:22,Q103:11,Q104:11});
});
test('Q101 选对但线索不匹配仍计分，空数组与不确定一致',()=>{
  for(const cueIndices of [[],[5]]) {
    const r = decide(pack,{...first,chosenSense:money,cueIndices});
    assert.equal(r.correct,true); assert.equal(r.cueMatched,false);
    assert.equal(r.reason,'guided'); assert.equal(r.nextQuestionId,'Q104');
  }
});
test('两种中间题即使答错也回到最初目标，避免无限循环',()=>{
  for (const p of [paths[0], paths[2]]) {
    const r=p.steps[1].request;
    const res=decide(pack,{...r,chosenSense:r.chosenSense===money?hobby:money});
    assert.equal(res.correct,false);
    assert.equal(res.nextQuestionId,'Q103');
    assert.equal(res.targetSense,money);
  }
});
test('末题选错或依据不足时今天再练，不能误报次日',()=>{
  const last=paths[1].steps.at(-1).request;
  for(const override of [{cueIndices:[]},{cueIndices:[4]},{chosenSense:hobby}]){
    const res=decide(pack,{...last,...override});
    assert.equal(res.reason,'today'); assert.equal(res.reviewAt,last.answeredAt);
    assert.equal(res.nextQuestionId,null);
  }
});
test('香港自然日、跨年与闰日边界',()=>{
  assert.equal(nextMorning('2026-12-31T15:59:59Z'),'2027-01-01T01:00:00Z');
  assert.equal(nextMorning('2026-12-31T16:00:00Z'),'2027-01-02T01:00:00Z');
  assert.equal(nextMorning('2028-02-28T10:10:00Z'),'2028-02-29T01:00:00Z');
});
test('无效义项、线索、提示、题号或过期版本不能判分',()=>{
  for(const cueIndices of [null,[3],[1,1],[0,1,2],[-1],[7],['1'],[1.5]]) {
    assert.equal(acceptable(pack,start,{...first,cueIndices}),false);
    assert.throws(()=>decide(pack,{...first,cueIndices}));
  }
  for (const wrong of [{chosenSense:'etc'},{questionId:'Q105'},{questionId:'Q777'},{packVersion:2},{hintUsed:true}])
    assert.throws(()=>decide(pack,{...first,...wrong}));
});
test('必须明确选择依据或说不准，选两个后要先撤销',()=>{
  const draft = { chosenSense: money, cueIndices:[], unsure:false };
  assert.equal(canSubmit(pack,start,draft),false);
  const unsure={...draft,unsure:true};
  assert.equal(canSubmit(pack,start,unsure),true);
  const two=cueToggle(cueToggle(unsure,5),1);
  assert.equal(two.unsure,false);
  assert.deepEqual(two.cueIndices,[1,5]);
  assert.equal(cueToggle(two,6),two);
  assert.deepEqual(cueToggle(cueToggle(two,5),6).cueIndices,[1,6]);
});
test('跨档案隔离、禁止跳题和重复计数、单句练习不影响记录',()=>{
  const l=newLearner(pack), other=newLearner(pack);
  const tryAnswer=(solo,id)=>{
    l[solo?'solo':'round']={...questionState(id,pack),draft:{chosenSense:money,cueIndices:[1],unsure:false}};
    return submit(pack,l,solo,first.answeredAt);
  };
  assert.equal(tryAnswer(false,'Q103'),false);
  assert.equal(tryAnswer(false,'Q101'),true);
  assert.equal(submit(pack,l,false,first.answeredAt),false);
  assert.equal(tryAnswer(false,'Q101'),false);
  assert.equal(tryAnswer(true,'Q106'),true);
  assert.equal(l.history.length,1); assert.equal(other.history.length,0);
});
test('选项左右位置改变时仍按词义标识判分',()=>{
  const orders=[0,.9].map(n=>questionState('Q101',pack,()=>n).order);
  assert.deepEqual(orders[0],orders[1].toReversed());
  for(const order of orders) assert.equal(decide(pack,{...first,chosenSense:order.find(s=>s===money)}).correct,true);
});
test('面板、复习与统计样例和 A 档案事件一致',()=>{
  const a=paths[0].steps, res=http.summary.body;
  assert.equal(res.total,a.length);
  assert.equal(res.correct,a.filter(x=>x.expected.correct).length);
  for(const row of res.bySense){
    const attempts=a.filter(x=>!x.request.hintUsed && lookup(pack,x.request.questionId).correctSense===row.sense);
    assert.equal(row.independentTotal,attempts.length);
    assert.equal(row.independentCorrect,attempts.filter(x=>x.expected.correct).length);
  }
  const last=http.review.body;
  assert.equal(last.lastSequence,a.length);
  assert.equal(last.items[0].reviewAt,a.at(-1).expected.reviewAt);
  assert.equal(last.items[0].nextQuestionId,pack.route.retry);
  assert.equal(http.events.data.nextQuestionId,a[0].expected.nextQuestionId);
  assert.equal(http.events.data.reason,a[0].expected.reason);
});
test('发布的 HTML 与源码和题包逐字一致，没有外链依赖或预录路径',async()=>{
  const built=(await readFile(output,'utf8')).replaceAll('\r\n','\n');
  assert.equal(built,await render(),'请运行 node tools/build-prototype.mjs');
  assert.doesNotMatch(built,/<script[^>]+src=|<link |@import |fetch\(|__PACK__|paths\.v1\.json|localStorage/);
  assert.deepEqual(JSON.parse(built.match(/id="pack">([^<]+)<\/script>/)[1]),pack);
});
