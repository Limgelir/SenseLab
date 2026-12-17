import { readFileSync } from 'node:fs';
import { ApiError } from './learning.mjs';
import { standardPack, compileBundle, registry } from './pack-v2.mjs';
import { applyAttempt, importLegacy, parseV2, reviews, selectCard } from './engine-v2.mjs';
import { describe, summarize } from './stats-v2.mjs';

const migration = readFileSync(new URL('../migrations/002.sql',import.meta.url),'utf8');
const demoId='MIX';
const encode = JSON.stringify;
const unpack = ({request_json,response_json,replays})=>({
  request:JSON.parse(request_json),response:JSON.parse(response_json),replays:replays??0
});

export function createMulti(db,transaction,{demo=false,releases=[]}) {
  const query=sql=>db.prepare(sql);
  // New releases can be installed at startup only. Retain full, immutable releases for late writes.
  const base=standardPack();
  const standard=encode({manifest:base.manifest,catalog:base.catalog,rows:base.rows});
  const packs=transaction(db,()=>{
    if (query('PRAGMA user_version').get().user_version===1) db.exec(migration);
    const archive=query('SELECT version,bundle FROM v2_packs ORDER BY version').all();
    const save=query('INSERT INTO v2_packs(version,bundle) VALUES(?,?)');
    if (!archive.length) save.run(2,standard);
    else if (archive[0].version!==2 || archive[0].bundle!==standard) throw new Error('已存的 v2 题包与原始版本不一致');
    const all=registry([base]);
    for (const {version,bundle} of archive.slice(1)) {
      const pack=compileBundle(JSON.parse(bundle));
      if (pack.manifest.packVersion!==version) throw new Error('题包版本不符');
      all.add(pack);
    }
    for (const release of releases) {
      const pack=compileBundle(structuredClone(release));
      if (pack.manifest.packVersion<=all.get().manifest.packVersion) throw new Error('新版本必须递增');
      all.add(pack);
      save.run(pack.manifest.packVersion,encode(release));
    }
    return all;
  });
  const snapshot=query('SELECT state,last_sequence FROM v2_profiles WHERE profile_id=?');
  const oldSession=query('SELECT * FROM sessions WHERE profile_id=?');
  const oldDue=query('SELECT sense,stage,review_at FROM sense_state WHERE profile_id=? AND review_at IS NOT NULL');
  const oldRows=query('SELECT request_json,response_json FROM attempts WHERE profile_id=? ORDER BY sequence');
  const rows=query('SELECT request_json,response_json,replays FROM v2_attempts WHERE profile_id=? ORDER BY sequence');
  const oldKey=query('SELECT 1 FROM attempts WHERE profile_id=? AND event_id=?');
  const match=query('SELECT request_json,response_json FROM v2_attempts WHERE profile_id=? AND event_id=?');
  const repeat=query('UPDATE v2_attempts SET replays=replays+1 WHERE profile_id=? AND event_id=?');
  const save=query(`INSERT INTO v2_attempts(profile_id,event_id,sequence,pack_version,request_json,response_json)
    VALUES(?,?,?,?,?,?)`);
  const project=query(`INSERT INTO v2_profiles(profile_id,last_sequence,state) VALUES(?,?,?)
    ON CONFLICT(profile_id) DO UPDATE SET last_sequence=excluded.last_sequence,state=excluded.state`);

  const publishable=profile=>profile===demoId;
  const cutover=profile=>snapshot.get(profile)?.last_sequence;
  const legacy=profile=>oldRows.all(profile).map(unpack);
  function stateFor(profile) {
    const row=snapshot.get(profile);
    if (row) return JSON.parse(row.state);
    const old=oldSession.get(profile);
    if (old?.phase==='lesson') {
      throw new ApiError(409,'FINISH_V1_ROUND',{lastSequence:old.last_sequence,nextQuestionId:old.next_question});
    }
    return importLegacy(base,legacy(profile),oldDue.all(profile));
  }
  function next(profile,selection) {
    const state=stateFor(profile);
    return {lastSequence:state.lastSequence,selection,
      card:selectCard(packs,state,selection,{demo:demo && publishable(profile)})};
  }
  function submit(profile,input) {
    const req=parseV2(input);
    const payload=encode(req);
    return transaction(db,()=>{
      const found=match.get(profile,req.eventId);
      if (found && found.request_json===payload) {
        repeat.run(profile,req.eventId);
        return {response:JSON.parse(found.response_json),fresh:false};
      }
      const state=stateFor(profile);
      if (found || oldKey.get(profile,req.eventId)) {
        throw new ApiError(409,'EVENT_CONFLICT',{lastSequence:state.lastSequence});
      }
      const response=applyAttempt(packs,state,req,{demo:demo && publishable(profile)});
      save.run(profile,req.eventId,req.sequence,req.packVersion,payload,encode(response));
      project.run(profile,req.sequence,encode(state));
      return {response,fresh:true};
    });
  }
  function history(profile) {
    const seen=new Set();
    return [...legacy(profile),...rows.all(profile).map(unpack)].map(record=>{
      const row=describe(packs,record);
      if (row.legacyId) row.repeated=seen.has(row.questionId);
      seen.add(row.questionId);
      return row;
    });
  }
  function review(profile) {
    const state=stateFor(profile);
    return {lastSequence:state.lastSequence,items:reviews(packs.get(),state),
      pending:Object.values(state.rounds).sort((a,b)=>b.updated-a.updated).map(r=>r.card)};
  }
  function dashboard() {
    // A projector may read only the designated v2 demonstration profile.
    const list=history(demoId);
    const summary=summarize(list);
    const old=oldSession.get(demoId);
    const queue=old?.phase==='lesson'?{items:[],pending:[]}:review(demoId);
    return {profileId:demoId,savedCount:summary.total,summary,queue,events:list.slice(-18).reverse()};
  }
  return {packs,submit,cutover,next,review,stateFor,history,summary:id=>summarize(history(id)),
    snapshot:dashboard,publishable};
}
