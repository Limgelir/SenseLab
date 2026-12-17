// Windows reference client. One device, one active sender; SwiftData + actor will replace it on iOS.
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { applyAttempt, emptyState, parseV2, selectCard } from '../server/src/engine-v2.mjs';
import { compileBundle, registry } from '../server/src/pack-v2.mjs';

export function offline(filename,profile,{initial=emptyState(),demo=false}={}) {
  const db=new DatabaseSync(filename);
  const packs=registry();
  const create = `CREATE TABLE IF NOT EXISTS device(
      profile TEXT PRIMARY KEY, state TEXT NOT NULL, ack INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS outbox(
      profile TEXT NOT NULL, sequence INTEGER NOT NULL, event_id TEXT NOT NULL, request TEXT NOT NULL,
      expected TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(profile,sequence),UNIQUE(profile,event_id));
    CREATE TABLE IF NOT EXISTS releases(version INTEGER PRIMARY KEY, data TEXT NOT NULL);`;
  const sql=s=>db.prepare(s);
  function atomic(run) {
    db.exec('BEGIN IMMEDIATE');
    try { const result=run(); db.exec('COMMIT'); return result; }
    catch(e) { if(db.isTransaction) db.exec('ROLLBACK'); throw e; }
  }
  try {
    const id=sql('PRAGMA application_id').get().application_id;
    if (id!==1397050964 && (id || sql('SELECT 1 FROM sqlite_schema LIMIT 1').get())) throw new Error('请另选客户端缓存文件');
    db.exec('PRAGMA application_id=1397050964; PRAGMA synchronous=FULL;'+create);
    sql('INSERT OR IGNORE INTO device VALUES(?,?,?)').run(profile,JSON.stringify(initial),initial.lastSequence);
    for(const row of sql('SELECT data FROM releases ORDER BY version').all()) packs.add(compileBundle(JSON.parse(row.data)));
  } catch(e) { db.close(); throw e; }
  const state=()=>JSON.parse(sql('SELECT state FROM device WHERE profile=?').get(profile).state);
  const pending=()=>sql('SELECT count(*) n FROM outbox WHERE profile=? AND sent=0').get(profile).n;
  const ack=()=>sql('SELECT ack FROM device WHERE profile=?').get(profile).ack;
  const next=selection=>selectCard(packs,state(),selection,{demo});
  function install(bundle) {
    const copy=structuredClone(bundle);
    const pack=compileBundle(copy);
    const version=pack.manifest.packVersion;
    if (version<=packs.get().manifest.packVersion) throw new Error('新题包版本必须递增');
    const trial=registry(packs.versions().map(v=>packs.get(v)));
    trial.add(pack);
    sql('INSERT INTO releases VALUES(?,?)').run(version,JSON.stringify(copy));
    packs.add(pack);
  }
  function save(input) {
    return atomic(()=>{
      const request=parseV2(input);
      const projection=state();
      const expected=applyAttempt(packs,projection,request,{demo});
      sql('INSERT INTO outbox(profile,sequence,event_id,request,expected) VALUES(?,?,?,?,?)')
        .run(profile,request.sequence,request.eventId,JSON.stringify(request),JSON.stringify(expected));
      sql('UPDATE device SET state=? WHERE profile=?').run(JSON.stringify(projection),profile);
      return {request,expected};
    });
  }
  function answer(selection,{chosenSense,cueIndices,answeredAt,eventId=randomUUID()}) {
    const card=next(selection);
    if (!card) throw new Error('当前没有可练题');
    const {packVersion,ruleVersion,roundId,questionId,hintUsed}=card;
    return save({eventId,sequence:state().lastSequence+1,packVersion,ruleVersion,roundId,
      questionId,hintUsed,chosenSense,cueIndices,answeredAt,selection});
  }
  let sender;
  async function drain(send) {
    while(pending()) {
      const row=sql('SELECT * FROM outbox WHERE profile=? AND sent=0 ORDER BY sequence LIMIT 1').get(profile);
      if (row.sequence!==ack()+1) throw new Error('本地队列缺号');
      const response=await send(profile,JSON.parse(row.request));
      if (!isDeepStrictEqual(response,JSON.parse(row.expected))) throw new Error('本地与服务器结果不一致，保留待同步记录');
      // A late ack is never a navigation instruction.
      atomic(()=>{
        sql('UPDATE outbox SET sent=1 WHERE profile=? AND sequence=?').run(profile,row.sequence);
        sql('UPDATE device SET ack=? WHERE profile=?').run(row.sequence,profile);
      });
    }
    return ack();
  }
  return {state,pending,ack,next,install,save,answer,close:()=>db.close(),
    flush(send) { return sender??=drain(send).finally(()=>{sender=undefined;}); }};
}
