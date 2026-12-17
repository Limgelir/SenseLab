import { DatabaseSync } from 'node:sqlite';
import { openSync, closeSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import assert from 'node:assert/strict';
import { createStore } from '../server/src/store.mjs';

export function emptyLegacy(filename) {
  closeSync(openSync(filename,'wx'));
  const db=new DatabaseSync(filename);
  try { db.exec(readFileSync(new URL('../server/migrations/001.sql',import.meta.url),'utf8')); }
  finally { db.close(); }
}

function inspect(db) {
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  return ['attempts','sessions','sense_state'].map(name=>db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all());
}

// Stop writers before copy. VACUUM INTO reads committed data including any WAL, never a partial file copy.
export function upgrade(source,target) {
  if (!source || !target) throw new Error('需要 --source 旧库路径和 --target 新的副本路径');
  const db=new DatabaseSync(source,{readOnly:true});
  let original;
  try {
    if (db.prepare('PRAGMA application_id').get().application_id!==1397050963 ||
        db.prepare('PRAGMA user_version').get().user_version!==1) throw new Error('仅接受词境旧版 v1 数据库');
    original=inspect(db);
    closeSync(openSync(target,'wx'));
    db.prepare('VACUUM INTO ?').run(target);
  } finally { db.close(); }
  const store=createStore(target,undefined,{upgrade:true});
  const [events,sessions,states]=original;
  try {
    for (const session of sessions) {
      const id=session.profile_id;
      const before=store.summary(id);
      const after=store.multi.summary(id);
      assert.equal(before.total,after.total);
      assert.equal(before.correct,after.correct);
      assert.equal(before.lastSequence,after.lastSequence);
      assert.equal(before.lastSequence,session.last_sequence);
      for (const s of before.bySense) {
        const row=after.bySense.find(r=>r.id===s.sense);
        assert.equal(row.independentTotal,s.independentTotal);
        assert.equal(row.independentCorrect,s.independentCorrect);
      }
      if (session.phase==='review') {
        const items=store.multi.review(id).items;
        assert.equal(items.length,store.review(id).items.length);
        for (const {sense,review_at,stage} of states.filter(s=>s.profile_id===id && s.review_at)) {
          assert.ok(items.some(r=>r.targetSense===sense && r.reviewAt===review_at && r.stage===stage));
        }
      }
    }
  } finally { store.close(); }
  const copy=new DatabaseSync(target,{readOnly:true});
  try {
    assert.deepEqual(inspect(copy),original);
    assert.equal(copy.prepare('PRAGMA user_version').get().user_version,2);
  } finally { copy.close(); }
  return {profiles:sessions.length,events:events.length,correct:events.filter(r=>r.correct).length,
    reviews:states.filter(s=>s.review_at).length,unfinished:sessions.filter(s=>s.phase==='lesson').length};
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  try {
    const {values:a}=parseArgs({options:{source:{type:'string'},target:{type:'string'},'empty-v1':{type:'string'}}});
    if (a['empty-v1'] && !a.source && !a.target) {
      emptyLegacy(a['empty-v1']);
      console.log('已建立仅含 001 旧表的空库，供回放升级演练。');
    } else if (a['empty-v1']) throw new Error('请将创建空库与升级分两步执行。');
    else console.log('已核对副本，旧库保留。',upgrade(a.source,a.target));
  } catch (error) {
    console.error('未完成升级。',error.code==='EEXIST'?'目标已存在，请使用新文件名。':
      error.code==='ERR_ASSERTION'?'数据核对失败，请保留原库。':error.message);
    process.exitCode=1;
  }
}
