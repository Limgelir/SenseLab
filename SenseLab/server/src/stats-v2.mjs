import { tokens } from '../../tools/catalog.mjs';
import { v1 } from './learning.mjs';

export function describe(packs,{request:req,response:r,replays=0}) {
  const legacy=req.packVersion===1;
  const pack=packs.get(legacy?2:req.packVersion);
  const questionId=legacy?pack.manifest.legacyMap[req.questionId]:req.questionId;
  const q=pack.questions.get(questionId);
  const words=tokens(q.sentence);
  const label=id=>pack.senses.get(id).label;
  const correctSense=q.correctSense;
  const firstTransfer=legacy?req.questionId===v1.route.transfer && req.sequence<=3 : r.firstTransfer;
  return {
    sequence:req.sequence,packVersion:req.packVersion,questionId,
    legacyId:legacy?req.questionId:null,roundId:r.card?.roundId??null,
    wordId:q.wordId,wordLevel:pack.words.get(q.wordId).wordLevel,questionLevel:q.questionLevel,
    targetSense:r.targetSense,correctSense,chosenSense:req.chosenSense,
    answer:label(correctSense),choice:label(req.chosenSense),sentence:q.sentence,
    cues:req.cueIndices.map(i=>words[i]),reference:q.cueIndices.map(i=>words[i]),
    hintUsed:req.hintUsed,correct:r.correct,cueMatched:r.cueMatched,firstTransfer,
    pass:r.correct && r.cueMatched && !req.hintUsed,
    repeated:r.card?.repeated??false,replays,role:r.card?.role??'legacy',
    selectedBecause:r.card?.reason??'沿用原六题路径',reason:r.reason,
    nextReason:r.next?.reason??null,nextQuestionId:r.nextQuestionId,
    reviewAt:r.reviewAt
  };
}

function count(rows) {
  const result={total:rows.length,correct:0,independentTotal:0,independentCorrect:0,
    independentPass:0,hints:0,firstTransfers:0,firstPassed:0,repeatedQuestions:0,replays:0};
  for(const r of rows) {
    result.correct+=+r.correct;
    result.independentTotal+=+!r.hintUsed;
    result.independentCorrect+=+(!r.hintUsed && r.correct);
    result.independentPass+=+r.pass;
    result.hints+=+r.hintUsed;
    result.firstTransfers+=+r.firstTransfer;
    result.firstPassed+=+(r.firstTransfer && r.pass);
    result.repeatedQuestions+=+r.repeated;
    result.replays+=r.replays;
  }
  return result;
}
export function summarize(rows) {
  function group(key) {
    return Array.from(Map.groupBy(rows,r=>r[key]),([id,list])=>({id,...count(list),lastSequence:list.at(-1).sequence}));
  }
  const errors=Map.groupBy(rows.filter(r=>!r.correct),r=>r.correctSense+'/'+r.chosenSense);
  const confusions=Array.from(errors.values(),list=>({
    from:list[0].correctSense,to:list[0].chosenSense,answer:list[0].answer,choice:list[0].choice,
    count:list.length,independent:list.filter(r=>!r.hintUsed).length
  })).sort((a,b)=>b.count-a.count);
  return {
    lastSequence:rows.at(-1)?.sequence??0,...count(rows),confusions,
    words:new Set(rows.map(r=>r.wordId)).size, senses:new Set(rows.map(r=>r.correctSense)).size,
    questions:new Set(rows.map(r=>r.questionId)).size,
    bySense:group('correctSense'),byWord:group('wordId'),byWordLevel:group('wordLevel'),byQuestionLevel:group('questionLevel')
  };
}
