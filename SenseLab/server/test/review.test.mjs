import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { B,at,local } from './support.mjs';
import { dueAfter } from '../src/learning.mjs';

const request=(sequence,questionId,answeredAt,overrides={})=>({
  ...at(B,1), eventId:randomUUID(), sequence, questionId, answeredAt, ...overrides
});
async function learn(c,last={}) {
  await c.answer('B',{...at(B),answeredAt:'2026-12-01T00:30:00Z'});
  return c.answer('B',request(2,'Q103','2026-12-01T00:35:00Z',last));
}

test('香港自然日排期跨月、跨年和闰日，且不依赖服务器时区',()=>{
  assert.equal(dueAfter('2026-12-31T15:59:59.999Z',1),'2027-01-01T01:00:00Z');
  assert.equal(dueAfter('2026-12-31T16:00:00Z',1),'2027-01-02T01:00:00Z');
  assert.equal(dueAfter('2028-02-26T11:00:00Z',3),'2028-02-29T01:00:00Z');
  assert.equal(dueAfter('2026-12-29T09:00:00Z',7),'2027-01-05T01:00:00Z');
});

test('HTTP 连续独立通过，12月1日 → 2日 → 5日 → 12日，之后按7天封顶',async t=>{
  const c=await local(t);
  const result=await learn(c);
  assert.equal(result.reviewAt,'2026-12-02T01:00:00Z');
  const plan=[
    [3,'Q106','02','05','review_3d'],[4,'Q101','05','12','review_7d'],
    [5,'Q103','12','19','review_7d'],[6,'Q106','19','26','review_7d']
  ];
  for (const [seq,id,day,due,reason] of plan) {
    const review=await c.review('B');
    assert.equal(review.items[0].nextQuestionId,id);
    const r=await c.answer('B',request(seq,id,'2026-12-'+day+'T01:00:00Z'));
    assert.equal(r.reason,reason);
    assert.equal(r.nextQuestionId,null);
    assert.equal(r.reviewAt,'2026-12-'+due+'T01:00:00Z');
    assert.equal((await c.review('B')).items[0].reviewAt,r.reviewAt);
  }
  assert.equal((await c.summary('B')).correct,6);
});

test('到期前一毫秒拒绝、错题号拒绝，延迟补交按实际作答日安排',async t=>{
  const c=await local(t);
  await learn(c);
  const planned=await c.review('B');
  const early=await c.post('B',request(3,'Q106','2026-12-02T00:59:59.999Z'));
  assert.equal(early.status,409); assert.equal(early.body.code,'REVIEW_NOT_DUE');
  assert.equal((await c.post('B',request(3,'Q105','2026-12-03T04:00:00Z'))).status,422);
  assert.deepEqual(await c.review('B'),planned);
  const late=await c.answer('B',request(3,'Q106','2026-12-03T04:00:00Z'));
  assert.equal(late.reviewAt,'2026-12-06T01:00:00Z');
});

test('末题错或未指出有效依据，当天推送未见 Q106，不把猜中的词义判错',async t=>{
  for (const patch of [{chosenSense:'interest.hobby'}, {cueIndices:[]}, {cueIndices:[4]}]) {
    const c=await local(t);
    const r=await learn(c,patch);
    assert.equal(r.reason,'today');
    assert.equal(r.reviewAt,'2026-12-01T00:35:00Z');
    assert.equal(r.correct,!patch.chosenSense);
    assert.equal((await c.review('B')).items[0].nextQuestionId,'Q106');
    const retry=await c.answer('B',request(3,'Q106','2026-12-01T00:36:00Z'));
    assert.equal(retry.reviewAt,'2026-12-02T01:00:00Z');
  }
});

test('已进入3天间隔后再错，重置到当天，再通过从1天重新开始',async t=>{
  const c=await local(t);
  await learn(c);
  await c.answer('B',request(3,'Q106','2026-12-02T01:00:00Z'));
  const failTime='2026-12-05T03:00:00Z';
  const fail=await c.answer('B',request(4,'Q101',failTime,{chosenSense:'interest.hobby'}));
  assert.equal(fail.reviewAt,failTime);
  const next=(await c.review('B')).items[0];
  assert.equal(next.nextQuestionId,'Q103');
  assert.equal(next.confusedWith,'interest.hobby');
  const pass=await c.answer('B',request(5,'Q103','2026-12-05T03:00:10Z'));
  assert.equal(pass.reviewAt,'2026-12-06T01:00:00Z');
  assert.equal(pass.reason,'tomorrow');
});
