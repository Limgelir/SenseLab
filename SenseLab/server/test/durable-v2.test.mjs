import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempDisposableSync,readFileSync } from 'node:fs';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { A,B,C,at,client,local } from './support.mjs';
import { start } from '../src/http.mjs';
import { createStore } from '../src/store.mjs';
import { readJson } from '../../tools/catalog.mjs';
import { digest,json } from '../../tools/practice-core.mjs';
import { bundled,standardPack } from '../src/pack-v2.mjs';
import { emptyState } from '../src/engine-v2.mjs';
import { offline } from '../../tools/offline-v2.mjs';
import { emptyLegacy,upgrade } from '../../tools/upgrade.mjs';

const {profiles:[{steps,reviews}]}=readJson(new URL('../../data/fixtures/3.5/paths.v2.json',import.meta.url));
const path='/v2/attempts';
const run=promisify(execFile);
const invoke=async(tool,...args)=>(await run(process.execPath,[
  fileURLToPath(new URL('../../tools/'+tool+'.mjs',import.meta.url)),...args],{windowsHide:true,timeout:15000})).stdout;
function files(t) {
  const dir=mkdtempDisposableSync(join(tmpdir(),'sense-multi-'));
  t.after(()=>dir.remove());
  return {old:join(dir.path,'旧.sqlite'),copy:join(dir.path,'升级 copy.sqlite'),cache:join(dir.path,'模拟 client.sqlite')};
}
function inspect(file,fn) {
  const db=new DatabaseSync(file);
  try {return fn(db);} finally {db.close();}
}
function release() {
  const b=bundled();
  const [a,c]=b.rows.map((q,i)=>[q,i]).filter(([q])=>q.correctSense==='assume.accept' && q.questionLevel==='Q1').map(([,i])=>i);
  [b.rows[a],b.rows[c]]=[b.rows[c],b.rows[a]];
  b.manifest.packVersion=3;
  b.manifest.packSha256=digest(json(b.rows));
  return b;
}
async function processServer(file,task) {
  const child=fork(new URL('../src/main.mjs',import.meta.url),['--port','0','--db',file,'--demo'],
    {silent:true,execArgv:[]});
  const exit=once(child,'exit');
  try {
    const [{url}]=await Promise.race([once(child,'message',{signal:AbortSignal.timeout(12000)}),
      exit.then(()=>{throw new Error('服务进程提前退出');})]);
    return await task(client(url),new URL(url).port);
  } finally {
    if (child.connected) child.send('stop');
    assert.equal((await exit)[0],0);
  }
}

test('3.5 停服时存在未发完的请求仍能退出，同端口重启保留已提交作答且不写入半条记录',{timeout:8000},async t=>{
  const {copy}=files(t);
  const app=await start({filename:copy,demo:true,onError:()=>{}});
  const port=Number(new URL(app.url).port);
  let partial;
  try {
    await client(app.url).ok(path,'MIX',steps[0].request);
    partial=request(app.url+path,{method:'POST',headers:{'X-Profile-ID':'MIX','Content-Type':'application/json'}});
    partial.on('error',()=>{});
    await new Promise(resolve=>partial.write(JSON.stringify(steps[1].request).slice(0,-1),resolve));
    await client(app.url).ok('/health',null);
  } finally {
    await app.close();
    partial?.destroy();
  }
  const next=await start({filename:copy,port});
  try {
    assert.equal((await client(next.url).ok('/v2/summary','MIX')).lastSequence,1);
    assert.deepEqual(await client(next.url).ok(path,'MIX',steps[1].request),steps[1].expected);
  } finally {await next.close();}
});

test('3.5 独立进程先写两个首题，重启续练后再重启，核对逐词到期、跳号拒收及全量重发',async t=>{
  const {copy}=files(t);
  const play=(port,...args)=>invoke('replay-v2','--port',port,...args);
  await processServer(copy,async(c,port)=>{
    assert.match(await play(port,'--first'),/新增 2 条，重复 0 条/);
  });
  await processServer(copy,async(c,port)=>{
    const q=await c.ok('/v2/review','MIX');
    assert.deepEqual(q.pending,[steps[1].expected.next,steps[0].expected.next]);
    assert.match(await play(port),/新增 4 条，重复 2 条/);
  });
  await processServer(copy,async(c,port)=>{
    assert.match(await play(port,'--check'),/独立答对 4\/5/);
    assert.match(await play(port,'--gap'),/409 SEQUENCE_GAP/);
    assert.match(await play(port),/新增 0 条，重复 6 条/);
    assert.deepEqual((await c.ok('/v2/review','MIX')).items,reviews);
    assert.equal((await c.ok('/v2/summary','MIX')).replays,8);
  });
});

test('3.5 离线命令在服务启动前写入六条，重开客户端后按序补交，再同步新增零条',async t=>{
  const {cache,copy}=files(t);
  assert.match(await invoke('replay-v2','--queue',cache),/6 条待同步/);
  await processServer(copy,async(c,port)=>{
    const sync=()=>invoke('replay-v2','--port',port,'--sync',cache);
    assert.match(await sync(),/待同步 0 条/);
    assert.match(await sync(),/新增 0 条，重复 0 条/);
    assert.deepEqual((await c.ok('/v2/review','MIX')).items,reviews);
  });
});

test('3.5 多词跨档案隔离，丢失已提交响应后退出，重启补发第一条只确认，不回退在做题',async t=>{
  const {cache}=files(t);
  const c=await local(t);
  let device=offline(cache,'MIX');
  try {
    for(const item of steps.slice(0,4)) assert.deepEqual(device.save(item.request),item);
    await assert.rejects(device.flush(async(p,req)=>{
      await c.ok(path,p,req);
      throw new Error('模拟丢失 ACK');
    }),/丢失 ACK/);
    assert.equal(device.ack(),0);
    assert.equal(device.pending(),4);
    const current=device.state();
    device.close();
    device=offline(cache,'other');
    assert.equal(device.pending(),0);
    assert.deepEqual(device.state(),emptyState());
    device.close();
    device=offline(cache,'MIX');
    assert.deepEqual(device.state(),current);
    const sent=[];
    const post=async(p,r)=>{
      sent.push(r.sequence);
      const result=await c.call(path,p,r);
      assert.equal(result.headers.get('X-Idempotent-Replay'),r.sequence===1?'true':'false');
      assert.deepEqual(device.state(),current);
      return result.body;
    };
    const a=device.flush(post),b=device.flush(post);
    assert.equal(a,b);
    assert.equal(await a,4);
    assert.deepEqual(sent,[1,2,3,4]);
    assert.equal(device.pending(),0);
    assert.deepEqual(await c.ok('/v2/state','MIX'),current);
    assert.equal((await c.ok('/v2/summary','MIX')).replays,1);
  } finally {device.close();}
});

test('3.5 迟到响应期间再答另一词，旧确认不覆盖本地最新轮次，错误响应停在队首',async t=>{
  const c=await local(t);
  const device=offline(':memory:','MIX');
  try {
    device.save(steps[0].request);
    let release;
    const wait=new Promise(resolve=>{release=resolve;});
    const flush=device.flush(async(p,r)=>{
      if(r.sequence===1) {await wait;return c.ok(path,p,r);}
      return {ackSequence:2};
    });
    device.save(steps[1].request);
    const latest=device.state();
    release();
    await assert.rejects(flush,/不一致/);
    assert.deepEqual(device.state(),latest);
    assert.equal(device.ack(),1);
    assert.equal(device.pending(),1);
    await device.flush((p,r)=>c.ok(path,p,r));
    assert.deepEqual(device.state(),await c.ok('/v2/state','MIX'));
  } finally {device.close();}
});

test('3.5 本地缓存事务中断，答案和待发状态一起回滚，重复事件 ID 不能占用另一序号',t=>{
  const {cache}=files(t);
  const d=offline(cache,'MIX');
  try {
    inspect(cache,db=>db.exec(`CREATE TRIGGER bad_save BEFORE UPDATE ON device
      BEGIN SELECT RAISE(ABORT,'test fail'); END`));
    assert.throws(()=>d.save(steps[0].request),/test fail/);
    assert.deepEqual(d.state(),emptyState());
    assert.equal(d.pending(),0);
    inspect(cache,db=>db.exec('DROP TRIGGER bad_save'));
    d.save(steps[0].request);
    assert.throws(()=>d.save({...steps[1].request,eventId:steps[0].request.eventId}),/UNIQUE/);
    assert.equal(d.pending(),1);
    assert.equal(d.state().lastSequence,1);
  } finally {d.close();}
});

test('3.5 实际 v1 表副本升级，A/B/C 原始快照与序号完整，可回退原文件并重放，旧事件幂等',async t=>{
  const {old,copy}=files(t);
  await invoke('upgrade','--empty-v1',old);
  await processServer(old,async(c,port)=>{
    assert.equal((await c.call('/v2/manifest',null)).body.code,'UPGRADE_COPY_REQUIRED');
    assert.match(await invoke('replay','--port',port),/共保存 8 条，词义答对 7 题/);
  });
  const bytes=digest(readFileSync(old));
  assert.match(await invoke('upgrade','--source',old,'--target',copy),/events: 8/);
  assert.equal(digest(readFileSync(old)),bytes);
  assert.throws(()=>upgrade(old,copy),{code:'EEXIST'});
  assert.throws(()=>upgrade(old,old),{code:'EEXIST'});
  await processServer(copy,async(c,port)=>{
    assert.match(await invoke('replay','--port',port,'--check'),/共保存 8 条/);
    for (const profile of [A,B,C]) {
      const id=profile.profileId;
      const s=await c.ok('/v2/summary',id);
      assert.equal(s.lastSequence,profile.steps.length);
      assert.equal(s.correct,(await c.summary(id)).correct);
      assert.equal((await c.ok('/v2/review',id)).items[0].reviewAt,(await c.review(id)).items[0].reviewAt);
      assert.equal((await c.ok('/v2/history',id)).items[0].questionId,standardPack().manifest.legacyMap.Q101);
    }
    const initial=await c.ok('/v2/state','A');
    const d=offline(':memory:','A',{initial});
    try {
      const selection={mode:'smart',selectedAt:'2026-12-14T01:00:00Z'};
      const card=d.next(selection);
      const q=standardPack().questions.get(card.questionId);
      const {request,expected}=d.answer(selection,{chosenSense:q.correctSense,cueIndices:[q.cueIndices[0]],answeredAt:selection.selectedAt});
      assert.equal(request.sequence,4);
      assert.equal(expected.stage,2);
      assert.equal(expected.reviewAt,'2026-12-17T01:00:00Z');
      assert.equal((await c.call(path,'A',{...request,eventId:at(A).eventId})).body.code,'EVENT_CONFLICT');
      assert.deepEqual(await c.ok(path,'A',request),expected);
      assert.equal((await c.ok('/v2/summary','A')).total,4);
      assert.deepEqual(await c.answer('A',at(A)),A.steps[0].expected);
      assert.equal((await c.post('A',{...at(A),sequence:4,eventId:request.eventId})).body.code,'PROFILE_ON_V2');
    } finally {d.close();}
    assert.match(await invoke('replay','--port',port),/新增 0 条，重复 8 条/);
  });
  assert.equal(digest(readFileSync(old)),bytes);
  await processServer(old,async(c,port)=>{
    assert.match(await invoke('replay','--port',port,'--check'),/共保存 8 条/);
    assert.equal((await c.call('/v2/manifest',null)).status,409);
  });
});

test('3.5 迁移遇到未完旧轮次时先补交 v1，禁止丢掉对照题或重新从一号开始',t=>{
  const {old,copy}=files(t);
  emptyLegacy(old);
  const base=createStore(old);
  try {base.submit('A',at(A));} finally {base.close();}
  assert.deepEqual(upgrade(old,copy),{profiles:1,events:1,correct:0,reviews:0,unfinished:1});
  const store=createStore(copy);
  try {
    assert.throws(()=>store.multi.stateFor('A'),e=>e.body.code==='FINISH_V1_ROUND' && e.body.nextQuestionId==='Q102');
    for(const step of A.steps.slice(1)) assert.deepEqual(store.submit('A',step.request).response,step.expected);
    assert.equal(store.multi.stateFor('A').lastSequence,3);
    assert.equal(store.multi.review('A').items[0].stage,1);
    assert.equal(store.multi.summary('A').correct,2);
  } finally {store.close();}
});

test('3.5 真实切换题包顺序，待发旧首题和旧轮次仍按原包，只有新轮次切换，服务和客户端重启保留两版',async t=>{
  const {cache,copy}=files(t),b=release();
  const d=offline(cache,'MIX');
  const sel=steps[1].request.selection;
  try {
    d.save(steps[0].request);
    d.install(b);
    const card=d.next(sel);
    assert.notEqual(card.questionId,steps[1].request.questionId);
    assert.equal(card.packVersion,3);
    d.answer(sel,{chosenSense:'assume.accept',cueIndices:[],answeredAt:steps[1].request.answeredAt});
    assert.equal(d.next(steps[2].request.selection).packVersion,2);
  } finally {d.close();}
  let app=await start({filename:copy,releases:[b]});
  await app.close();
  app=await start({filename:copy});
  const c=client(app.url),again=offline(cache,'MIX');
  try {
    const info=await c.ok('/v2/manifest',null);
    assert.deepEqual(info.available,[2,3]);
    assert.equal(info.packVersion,3);
    assert.equal((await c.ok('/v2/manifest?packVersion=2',null)).packSha256,standardPack().manifest.packSha256);
    const current=again.state();
    assert.equal(current.rounds.interest.card.packVersion,2);
    assert.equal(current.rounds.assume.card.packVersion,3);
    const versions=[];
    await again.flush((p,r)=>{versions.push(r.packVersion);return c.ok(path,p,r);});
    assert.deepEqual(versions,[2,3]);
    const next=await c.ok('/v2/next?'+new URLSearchParams(steps[2].request.selection),'MIX');
    assert.equal(next.card.packVersion,2);
    assert.deepEqual(again.save(steps[2].request),steps[2]);
    await again.flush((p,r)=>c.ok(path,p,r));
    assert.deepEqual(again.state(),await c.ok('/v2/state','MIX'));
    assert.equal((await c.call(path,'MIX',{...steps[4].request,sequence:4,
      selection:{mode:'smart',wordId:'issue',selectedAt:steps[4].request.selection.selectedAt}})).body.code,'STALE_PACK');
    assert.deepEqual(await c.ok(path,'MIX',steps[0].request),steps[0].expected);
    assert.equal((await c.ok('/v2/summary','MIX')).total,3);
  } finally {again.close();await app.close();}
});

test('3.5 错误摘要、重复版本和损坏的新增包不污染缓存、已保存记录或服务归档',async t=>{
  const {copy,cache}=files(t);
  const store=createStore(copy);
  try {store.multi.submit('MIX',steps[0].request);} finally {store.close();}
  const d=offline(cache,'MIX');
  try {
    const b=release();
    b.rows[0].sentence='corrupted';
    assert.throws(()=>d.install(b),/摘要/);
    assert.equal(d.next(steps[0].request.selection).packVersion,2);
    assert.throws(()=>d.install(bundled()),/递增/);
    b.manifest.packVersion=4;
    await assert.rejects(start({filename:copy,releases:[release(),b]}),/摘要/);
    assert.throws(()=>offline(copy,'MIX'),/客户端缓存/);
  } finally {d.close();}
  const restored=createStore(copy);
  try {
    assert.deepEqual(restored.multi.packs.versions(),[2]);
    assert.equal(restored.multi.summary('MIX').total,1);
  } finally {restored.close();}
});
