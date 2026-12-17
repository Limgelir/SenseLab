import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import { randomUUID } from 'node:crypto';
import { start } from '../src/http.mjs';
import { disk, client, A,B,C,at,contract,local,stream } from './support.mjs';

async function childServer(filename) {
  const child=fork(new URL('../src/main.mjs',import.meta.url),['--port','0','--db',filename,'--demo'],
    {silent:true,execArgv:[]});
  let errors='';
  child.stderr.on('data',message=>{errors+=message;});
  const exit=once(child,'exit');
  try {
    const [{url}]=await Promise.race([
      once(child,'message',{signal:AbortSignal.timeout(8000)}),
      exit.then(()=>{throw new Error('进程提前结束 '+errors);})
    ]);
    return {
      ...client(url),
      async stop(){
        child.send('stop');
        const [code]=await exit;
        assert.equal(code,0,errors);
      }
    };
  } catch(err) {
    if(child.connected) child.disconnect();
    throw err;
  }
}
function inspect(filename,action) {
  const db=new DatabaseSync(filename);
  try { return action(db); } finally { db.close(); }
}

test('重启两个独立 Node 进程，恢复未完成轮次与已到期队列，旧响应保持原值',{timeout:20000},async t=>{
  const filename=disk(t);
  const before=await childServer(filename);
  try {
    for(const step of A.steps) await before.answer('A',step.request);
    await before.answer('B',at(B));
  } finally {await before.stop();}
  const after=await childServer(filename);
  try {
    assert.deepEqual(await after.review('A'),contract.review.body);
    assert.deepEqual(await after.summary('A'),contract.summary.body);
    const retry=await after.post('A',at(A));
    assert.deepEqual(retry.body,A.steps[0].expected);
    assert.equal(retry.headers.get('x-idempotent-replay'),'true');
    assert.deepEqual(await after.answer('B',at(B,1)),B.steps[1].expected);
    const due=await after.answer('A',{...at(A,2),questionId:'Q106',sequence:4,cueIndices:[1],
      eventId:randomUUID(),answeredAt:'2026-12-14T01:00:00Z'});
    assert.equal(due.reviewAt,'2026-12-17T01:00:00Z');
  } finally {await after.stop();}
  inspect(filename,db=>{
    assert.equal(db.prepare('SELECT count(*) n FROM attempts').get().n,6);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  });
});

test('客户端在响应头后放弃读取，原请求重发返回相同快照，只保留一次',async t=>{
  const c=await local(t);
  await new Promise((resolve,reject)=>{
    const req=request(c.url+'/v1/attempts',{method:'POST',headers:{'X-Profile-ID':'A','Content-Type':'application/json'}},res=>{
      res.destroy();
      if(res.statusCode!==200) reject(new Error('未保存'));
      else resolve();
    });
    req.once('error',reject);
    req.end(JSON.stringify(at(A)));
  });
  const retry=await c.post('A',at(A));
  assert.equal(retry.headers.get('x-idempotent-replay'),'true');
  assert.deepEqual(retry.body,A.steps[0].expected);
  assert.equal((await c.summary('A')).total,1);
});

test('真实 SQLite 触发器中止事务最后一步，三表均回滚，面板不出现幽灵记录',async t=>{
  const filename=disk(t), errors=[];
  const app=await start({filename,demo:true,onError:e=>errors.push(e.message)});
  const c=client(app.url);
  let feed;
  try {
    await c.answer('B',at(B));
    const initial=await c.summary('B');
    feed=await stream(c.url);
    assert.equal((await feed.read('snapshot')).savedCount,1);
    inspect(filename,db=>db.exec(`CREATE TRIGGER fail_last BEFORE UPDATE ON sessions
      BEGIN SELECT RAISE(ABORT,'test-only simulated storage failure'); END`));
    const rejected=await c.post('B',at(B,1));
    assert.equal(rejected.status,500);
    assert.deepEqual(rejected.body,{code:'STORAGE_ERROR'});
    assert.deepEqual(await c.summary('B'),initial);
    assert.deepEqual(await c.review('B'),{lastSequence:1,items:[]});
    assert.match(errors[0],/test-only/);
    inspect(filename,db=>{
      assert.equal(db.prepare('SELECT count(*) AS n FROM attempts').get().n,1);
      assert.equal(db.prepare('SELECT stage FROM sense_state').get().stage,0);
      assert.equal(db.prepare('SELECT next_question FROM sessions').get().next_question,'Q103');
      db.exec('DROP TRIGGER fail_last');
    });
    await c.answer('A',at(A));
    const packet=await feed.read('attempt');
    assert.equal(packet.profileId,'A'); assert.equal(packet.savedCount,2);
    await feed.read('snapshot');
    assert.deepEqual(await c.answer('B',at(B,1)),B.steps[1].expected);
    assert.equal((await feed.read('attempt')).savedCount,3);
  } finally {
    feed?.close();
    await app.close();
  }
});

test('SSE 初始快照、仅提交后推送、隐藏其他档案、断开重连补齐快照',async t=>{
  const c=await local(t,{demo:true});
  const html=await (await fetch(c.url+'/demo')).text();
  assert.match(html,/练习观察台/);
  let feed=await stream(c.url);
  try {
    assert.equal((await feed.read('snapshot')).savedCount,0);
    await c.answer('A',at(A));
    assert.deepEqual(await feed.read('attempt'),contract.events.data);
    const snap=await feed.read('snapshot');
    assert.equal(snap.profiles[0].next,'Q102');
    assert.deepEqual(snap.events[0].cues,['student']);
    await c.answer('A',at(A));
    await c.answer('private',at(C));
    assert.equal((await c.post('A',at(A,2))).status,409);
    await c.answer('B',at(B));
    const signal=await feed.read('attempt');
    assert.equal(signal.profileId,'B');
    assert.equal(signal.savedCount,2);
    feed.close();
    await c.answer('C',at(C));
    feed=await stream(c.url);
    const next=await feed.read('snapshot');
    assert.deepEqual(next.profiles.map(p=>p.next),['Q102','Q103','Q104']);
    assert.equal(next.savedCount,3);
    assert.doesNotMatch(JSON.stringify(next),/private|eventId|request_json|answeredAt/);
  } finally {feed.close();}
});

test('识别并拒绝已有的无关数据库，原表数据不变',async t=>{
  const filename=disk(t);
  inspect(filename,db=>db.exec('CREATE TABLE other (id INTEGER); INSERT INTO other VALUES (9)'));
  await assert.rejects(start({filename}),/无法使用此数据库/);
  inspect(filename,db=>assert.equal(db.prepare('SELECT id FROM other').get().id,9));
});
