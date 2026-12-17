import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { readJson } from './catalog.mjs';
import { digest } from './practice-core.mjs';
import { offline } from './offline-v2.mjs';

const fixture=name=>readJson(new URL('../data/fixtures/3.5/'+name+'.v2.json',import.meta.url));
const paths=fixture('paths');
const {profileId,steps,reviews}=paths.profiles[0];
const errors=fixture('http').errors;

export async function replayV2({port=8787,delay=0,first,check,gap,queue,sync,log=console.log}={}) {
  if (!Number.isInteger(port) || port<1 || port>65535 || !Number.isInteger(delay) || delay<0 || delay>10000) {
    throw new Error('请检查端口与间隔毫秒数');
  }
  if ([first,check,gap,queue,sync].filter(Boolean).length>1) throw new Error('请选择一种回放操作');
  if (queue) {
    const client=offline(queue,profileId);
    try {
      for (const {request,expected} of steps.slice(client.state().lastSequence)) {
        assert.deepEqual(client.save(request).expected,expected);
      }
      assert.equal(client.pending(),6,'请使用新的离线缓存');
      log('未发网络请求。MIX 已保存 6 题，6 条待同步。');
      return {pending:client.pending()};
    } finally { client.close(); }
  }
  const url='http://127.0.0.1:'+port+'/v2/';
  const headers={'X-Profile-ID':profileId,'Content-Type':'application/json'};
  async function call(path,req,status=200) {
    const res=await fetch(url+path,{method:req?'POST':'GET',headers,body:req?JSON.stringify(req):undefined,
      signal:AbortSignal.timeout(8000),redirect:'error'});
    const text=await res.text();
    assert.equal(res.status,status,path+' 返回 '+res.status+' '+text.slice(0,90));
    return {body:JSON.parse(text),text,replay:res.headers.get('X-Idempotent-Replay')==='true'};
  }
  const manifest=(await call('manifest?packVersion=2')).body;
  assert.equal(manifest.packSha256,paths.packSha256);
  assert.equal(manifest.ruleVersion,paths.ruleVersion);
  for (const name of ['catalog','pack']) {
    assert.equal(digest((await call(name+'?packVersion=2')).text),manifest[name+'Sha256']);
  }
  let saved=0,duplicates=0;
  async function send(profile,request) {
    assert.equal(profile,profileId);
    const {body,replay}=await call('attempts',request);
    assert.deepEqual(body,steps[request.sequence-1].expected);
    if (replay) duplicates++; else saved++;
    log(`#${request.sequence} ${body.card.wordId} ${body.card.wordLevel}/${body.card.questionLevel} ${request.questionId} → ${body.nextQuestionId??body.reviewAt}  ${replay?'已保存过':'新增'}`);
    if (delay) await wait(delay);
    return body;
  }
  if (gap) {
    const before=(await call('summary')).body;
    assert.equal(before.lastSequence,6,'请先完成 MIX 六条回放');
    const bad=errors.at(-1);
    assert.deepEqual((await call('attempts',bad.request,bad.status)).body,bad.expected);
    assert.deepEqual((await call('summary')).body,before);
    log('409 SEQUENCE_GAP，lastSequence=6，统计未变。');
  } else if (sync) {
    const client=offline(sync,profileId);
    try {
      assert.equal(client.state().lastSequence,6,'请先用 --queue 生成 6 条离线作答');
      assert.equal(await client.flush(send),6);
      assert.deepEqual((await call('state')).body,client.state());
      log('本地与服务器状态一致，待同步 '+client.pending()+' 条。');
    } finally { client.close(); }
  } else if (!check) {
    for (const {request} of steps.slice(0,first?2:6)) await send(profileId,request);
  }
  const s=(await call('summary')).body, r=(await call('review')).body;
  const n=first?2:6;
  assert.equal(s.lastSequence,n);
  assert.equal(s.total,n);
  assert.equal(s.correct,n-1);
  assert.equal(s.words,2);
  assert.equal(s.independentTotal,first?2:5);
  assert.equal(s.independentCorrect,first?1:4);
  assert.equal(s.hints,first?0:1);
  assert.equal(r.lastSequence,n);
  assert.deepEqual(r.pending,first?[steps[1].expected.next,steps[0].expected.next]:[]);
  assert.deepEqual(r.items,first?[]:reviews);
  if (!first) {
    assert.equal(s.firstTransfers,2);
    assert.equal(s.firstPassed,2);
    assert.deepEqual(s.byWord.map(w=>[w.id,w.correct,w.total]),[['interest',2,3],['assume',3,3]]);
  }
  for (const q of [...r.pending,...r.items]) log(`${q.targetSense}  ${q.questionId??q.nextQuestionId}  ${q.reviewAt??q.reason}`);
  if (!gap && !check) log(`本次新增 ${saved} 条，重复 ${duplicates} 条。`);
  log(`核对通过  MIX  答对 ${s.correct}/${s.total}  独立答对 ${s.independentCorrect}/${s.independentTotal}  提示 ${s.hints} 次  累计重发 ${s.replays} 次`);
  return {saved,duplicates,total:s.total,correct:s.correct};
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  try {
    const {values:a}=parseArgs({options:{
      port:{type:'string',default:'8787'},delay:{type:'string',default:'0'},first:{type:'boolean'},
      check:{type:'boolean'},gap:{type:'boolean'},queue:{type:'string'},sync:{type:'string'}
    }});
    await replayV2({...a,port:Number(a.port),delay:Number(a.delay)});
  } catch(e) {
    console.error('核对失败。',e.cause?.code==='ECONNREFUSED'?'请检查服务与端口。':e.message);
    process.exitCode=1;
  }
}
