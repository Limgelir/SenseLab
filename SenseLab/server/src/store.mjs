import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { ApiError, decide, nextReview, parseAttempt, v1 } from './learning.mjs';
import { createMulti } from './store-v2.mjs';

const migration = readFileSync(new URL('../migrations/001.sql', import.meta.url), 'utf8');
const demoIds = ['A','B','C'];

function transaction(db, run) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

function openDatabase(filename,options) {
  if (filename !== ':memory:') mkdirSync(dirname(filename), {recursive:true});
  const db = new DatabaseSync(filename, { timeout:3000 });
  try {
    db.exec('PRAGMA foreign_keys=ON');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    const appId = db.prepare('PRAGMA application_id').get().application_id;
    const fresh=version===0 && appId===0 && !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get();
    if (fresh) {
      transaction(db, () => db.exec(migration));
    } else if (![1,2].includes(version) || appId !== 1397050963) {
      throw new Error('无法使用此数据库，请指定新的词境数据库文件。');
    }
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
    // Old files remain v1-only unless an explicit upgrade of a separate copy was requested.
    const multi=fresh || version===2 || options.upgrade ? createMulti(db,transaction,options) : null;
    return {db,multi};
  } catch (err) {
    db.close();
    throw err;
  }
}

export function createStore(filename, pack = v1, options={}) {
  const {db,multi} = openDatabase(filename,options);
  const query = sql => db.prepare(sql);
  const getSession = query('SELECT * FROM sessions WHERE profile_id=?');
  const getProgress = query('SELECT * FROM sense_state WHERE profile_id=? AND sense=?');
  const findEvent = query('SELECT request_json, response_json FROM attempts WHERE profile_id=? AND event_id=?');
  const insert = query(`INSERT INTO attempts
    (profile_id, event_id, sequence, pack_version, question_id, correct_sense, chosen_sense,
     hint_used, correct, cue_matched, answered_at, request_json, response_json)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const grade = query(`INSERT INTO sense_state
    (profile_id,sense,first_sequence,last_mistake,independent_total,independent_correct)
    VALUES (?,?,?,?,?,?)
    ON CONFLICT(profile_id,sense) DO UPDATE SET
      last_mistake=coalesce(excluded.last_mistake,sense_state.last_mistake),
      independent_total=sense_state.independent_total+excluded.independent_total,
      independent_correct=sense_state.independent_correct+excluded.independent_correct`);
  const schedule = query(`UPDATE sense_state SET stage=?, review_at=?, review_question=?
    WHERE profile_id=? AND sense=?`);
  const lastSeen = query(`SELECT question_id,max(sequence) seq FROM attempts
    WHERE profile_id=? AND pack_version=? GROUP BY question_id`);
  const advance = query(`INSERT INTO sessions
    (profile_id,pack_version,last_sequence,last_answered_at,target_sense,next_question,phase)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(profile_id) DO UPDATE SET
      last_sequence=excluded.last_sequence, last_answered_at=excluded.last_answered_at,
      next_question=excluded.next_question,phase=excluded.phase`);
  const totals = query(`SELECT count(*) total, coalesce(sum(correct),0) correct
    FROM attempts WHERE profile_id=?`);
  const breakdown = query(`SELECT sense,independent_total independentTotal,independent_correct independentCorrect
    FROM sense_state WHERE profile_id=? ORDER BY first_sequence`);
  const confusions = query(`SELECT correct_sense AS "from", chosen_sense AS "to",count(*) AS count
    FROM attempts WHERE profile_id=? AND correct=0 GROUP BY correct_sense,chosen_sense
    ORDER BY count DESC, correct_sense, chosen_sense`);
  const reviews = query(`SELECT sense targetSense, last_mistake confusedWith, review_at reviewAt,
    review_question nextQuestionId FROM sense_state
    WHERE profile_id=? AND review_at IS NOT NULL ORDER BY review_at, sense`);
  const recent = query(`SELECT profile_id,question_id,chosen_sense,correct_sense,sequence,request_json,response_json
    FROM attempts WHERE profile_id IN ('A','B','C') ORDER BY id DESC LIMIT 18`);
  const path = query(`SELECT question_id,sequence,response_json FROM attempts
    WHERE profile_id=? AND sequence<=3 ORDER BY sequence`);
  const ping = query('SELECT 1 FROM sessions LIMIT 1');

  function submit(profile, input) {
    const req = parseAttempt(input);
    const payload = JSON.stringify(req);
    return transaction(db, () => {
      const session = getSession.get(profile);
      const lastSequence = session?.last_sequence ?? 0;
      const event = findEvent.get(profile, req.eventId);
      if (event && event.request_json === payload) {
        return { response: JSON.parse(event.response_json), fresh:false };
      }
      const advanced=multi?.cutover(profile);
      if (advanced) throw new ApiError(409,'PROFILE_ON_V2',{lastSequence:advanced});
      if (event || req.sequence <= lastSequence) throw new ApiError(409, 'EVENT_CONFLICT', {lastSequence});
      if (req.sequence !== lastSequence + 1) throw new ApiError(409, 'SEQUENCE_GAP', {lastSequence});
      const progress = getProgress.get(profile, pack.target);
      const { q, stage, response } = decide(pack, req, session, progress);
      insert.run(profile, req.eventId, req.sequence, req.packVersion, q.id, q.correctSense,
        req.chosenSense, +req.hintUsed, +response.correct, +response.cueMatched, req.answeredAt,
        payload, JSON.stringify(response));
      grade.run(profile, q.correctSense, req.sequence, response.correct ? null : req.chosenSense,
        +!req.hintUsed, +(!req.hintUsed && response.correct));
      let next = response.nextQuestionId;
      if (response.reviewAt) {
        next = nextReview(pack,lastSeen.all(profile,req.packVersion),q.id);
        schedule.run(stage, response.reviewAt, next, profile, pack.target);
      }
      advance.run(profile, req.packVersion, req.sequence, req.answeredAt,
        pack.target, next, response.reviewAt ? 'review' : 'lesson');
      return { response, fresh:true };
    });
  }

  function summary(profile) {
    return {
      lastSequence:getSession.get(profile)?.last_sequence ?? 0, ...totals.get(profile),
      bySense:breakdown.all(profile), confusions:confusions.all(profile)
    };
  }

  function review(profile) {
    return { lastSequence:getSession.get(profile)?.last_sequence ?? 0, items:reviews.all(profile) };
  }

  // Only the three named demonstration profiles appear on the projector.
  function snapshot() {
    const profiles = demoIds.map(profileId => {
      const session = getSession.get(profileId);
      const steps = [];
      for (const row of path.all(profileId)) {
        const result = JSON.parse(row.response_json);
        steps.push(row.question_id);
        if (result.reviewAt) break;
      }
      return {profileId, ...totals.get(profileId), steps,
        next:session?.next_question ?? pack.route.start,
        due:reviews.get(profileId)?.reviewAt ?? null};
    });
    const events = recent.all().map(row => {
      const req = JSON.parse(row.request_json);
      const result = JSON.parse(row.response_json);
      const words = pack.byId.get(row.question_id).sentence.match(/[a-z]+/gi);
      return {
        profileId:row.profile_id, sequence:row.sequence, questionId:row.question_id,
        choice:pack.labels.get(row.chosen_sense), answer:pack.labels.get(row.correct_sense),
        cues:req.cueIndices.map(i=>words[i]), cueMatched:result.cueMatched,
        reason:result.reason, nextQuestionId:result.nextQuestionId, reviewAt:result.reviewAt
      };
    });
    return { savedCount:profiles.reduce((sum,p)=>sum+p.total,0), profiles, events };
  }

  return {
    submit, summary, review, snapshot, multi,
    publishable: id => demoIds.includes(id),
    health() { ping.get(); return { status:'ok', database:'ready', packVersion:pack.data.packVersion }; },
    pack:pack.data,
    close:()=>db.close()
  };
}
