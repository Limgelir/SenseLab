import { readFileSync,mkdtempSync,unlinkSync,rmdirSync,existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { start } from '../src/http.mjs';

const file = name => JSON.parse(readFileSync(new URL('../../data/'+name,import.meta.url),'utf8'));
export const [A,B,C]=file('fixtures/paths.v1.json');
export const contract=file('fixtures/http.v1.json');
export const pack=file('packs/interest.v1.json');
export const at=(path,i=0)=>path.steps[i].request;

export function disk(t) {
  const dir=mkdtempSync(join(tmpdir(),'senselab-test-'));
  const db=join(dir,'验收 data.sqlite');
  t.after(()=>{
    // Only the disposable files created for this test.
    for(const suffix of ['','-shm','-wal','-journal']) if(existsSync(db+suffix)) unlinkSync(db+suffix);
    rmdirSync(dir);
  });
  return db;
}

export function client(url) {
  async function call(path,profile,payload,options={}) {
    const headers={};
    if(profile!==null) headers['X-Profile-ID']=profile;
    if(payload!==undefined) headers['Content-Type']='application/json';
    const res=await fetch(url+path,{
      method:payload!==undefined?'POST':'GET', body:payload!==undefined?JSON.stringify(payload):undefined,
      signal:AbortSignal.timeout(4000),...options,headers:{...headers,...options.headers}
    });
    return {status:res.status,headers:res.headers,body:await res.json()};
  }
  async function ok(path,profile,payload) {
    const response=await call(path,profile,payload);
    assert.equal(response.status,200,JSON.stringify(response.body));
    return response.body;
  }
  const post=(p,req)=>call('/v1/attempts',p,req);
  const answer=(p,req)=>ok('/v1/attempts',p,req);
  const summary=p=>ok('/v1/summary',p);
  const review=p=>ok('/v1/review',p);
  return {url,call,ok,post,answer,summary,review};
}
export async function local(t,options={}) {
  const app=await start({filename:':memory:',...options});
  t.after(()=>app.close());
  return client(app.url);
}

export async function stream(url,path='/demo/events') {
  const controller = new AbortController();
  const res=await fetch(url+path,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])});
  assert.equal(res.status,200);
  assert.match(res.headers.get('content-type'),/^text\/event-stream/);
  const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer='';
  async function read(type) {
    for(;;) {
      const end=buffer.indexOf('\n\n');
      if(end<0) {
        const part=await reader.read();
        if (part.done) throw new Error('SSE 过早关闭');
        buffer+=part.value;
        continue;
      }
      const raw=buffer.slice(0,end);
      buffer=buffer.slice(end+2);
      if(!raw.startsWith('event:')) continue;
      const [event,data]=raw.split('\n');
      assert.equal(event,'event: '+type);
      return JSON.parse(data.slice(6));
    }
  }
  return {read,close:()=>controller.abort()};
}
