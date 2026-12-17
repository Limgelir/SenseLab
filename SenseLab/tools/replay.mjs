// This tool deliberately uses only the public HTTP interface and the frozen stage-one fixtures.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import assert from 'node:assert/strict';

const fixture = filename => JSON.parse(readFileSync(new URL('../data/fixtures/'+filename,import.meta.url),'utf8'));
const paths = fixture('paths.v1.json');
const api = fixture('http.v1.json');
export async function replay({port=8787,first=false,check=false,delay=0,log=console.log}={}) {
  if (!Number.isInteger(port) || port<1 || port>65535) throw new Error('端口无效');
  if (!Number.isInteger(delay) || delay<0 || delay>10000) throw new Error('回放间隔应在 0～10000 毫秒内');
  if (first && check) throw new Error('--check 用于独立验收完整记录，请不要和 --first 同时使用。');
  const base = 'http://127.0.0.1:' + port;
  async function request(path,profile,payload) {
    const headers = profile ? {'X-Profile-ID':profile} : {};
    if (payload) headers['Content-Type']='application/json';
    const res=await fetch(base+path, {
      method:payload?'POST':'GET', headers, body:payload?JSON.stringify(payload):undefined,
      signal:AbortSignal.timeout(4000), redirect:'error'
    });
    const body=await res.json();
    if (!res.ok) throw new Error(`${profile ?? ''} ${path} 返回 ${res.status} ${body.code}。确认端口与演示数据库。`);
    return {body,duplicate:res.headers.get('X-Idempotent-Replay')==='true'};
  }
  log('词境  ' + (check?'只读核对':'脚本模拟') + '  '+base);
  assert.deepEqual((await request('/health')).body,api.health.body);
  const pack=(await request('/v1/pack')).body;
  assert.equal(pack.packVersion,1);
  let saved=0, duplicates=0;
  const rounds=first?1:Math.max(...paths.map(p=>p.steps.length));
  if(!check) for(let i=0;i<rounds;i++) {
    for(const {profileId,steps} of paths) {
      if (!steps[i]) continue;
      const {request:req,expected}=steps[i];
      const {body,duplicate}=await request('/v1/attempts',profileId,req);
      assert.deepEqual(body,expected);
      if(duplicate) duplicates++; else saved++;
      const result=body.correct?(body.cueMatched?'命中依据':'依据待确认'):'词义混淆';
      log(`  ${profileId}  ${req.questionId}  ${result} → ${body.nextQuestionId ?? '次日复习'}  [${duplicate?'已保存过':'新增'}]`);
      if (delay) await pause(delay);
    }
  }
  if (!check) log(`本次新增 ${saved} 条，重复 ${duplicates} 条。`);
  let total=0, correct=0;
  for(const {profileId,steps} of paths) {
    const summary=(await request('/v1/summary',profileId)).body;
    const review=(await request('/v1/review',profileId)).body;
    const n=summary.lastSequence;
    assert.ok(n>0 && (first?n<=steps.length:n===steps.length),profileId+' 记录数与标准样例不符');
    assert.equal(review.lastSequence,n);
    assert.equal(summary.total,n);
    assert.equal(summary.correct,steps.slice(0,n).filter(s=>s.expected.correct).length);
    if (n===steps.length) {
      assert.equal(review.items.length,1);
      assert.equal(review.items[0].nextQuestionId,pack.route.retry);
      assert.equal(review.items[0].reviewAt,steps.at(-1).expected.reviewAt);
      if(profileId==='A'){
        assert.deepEqual(summary,api.summary.body);
        assert.deepEqual(review,api.review.body);
      }
    } else assert.deepEqual(review.items,[]);
    total+=summary.total;
    correct+=summary.correct;
    log(`  ${profileId}  答对 ${summary.correct}/${summary.total}　${review.items[0]?.nextQuestionId ?? '首轮进行中'}`);
  }
  log(`核对通过　共保存 ${total} 条，词义答对 ${correct} 题。`);
  return {saved,duplicates,total,correct};
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  try {
    const {values:args}=parseArgs({options:{
      port:{type:'string',default:'8787'}, first:{type:'boolean'}, check:{type:'boolean'},
      delay:{type:'string', default:'0'}
    }});
    await replay({...args, port:Number(args.port), delay:Number(args.delay)});
  } catch(err) {
    console.error('核对失败。',err.cause?.code==='ECONNREFUSED'?'请先启动配套端口的词境服务。':err.message);
    process.exitCode=1;
  }
}
