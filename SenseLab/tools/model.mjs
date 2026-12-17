import { join } from 'node:path';
import { readJson } from './catalog.mjs';
import { createPredictor,practiceFeedback } from './model-core.mjs';
import { loadModel,dataRoot } from './model-release.mjs';
import { ensure,json } from './practice-core.mjs';

try{
  const [mode,a,b,...others]=process.argv.slice(2);
  const {model,settings}=loadModel(dataRoot);
  const predict=createPredictor(model,settings);
  const labels=new Map(readJson(join(dataRoot,'catalog','words.v1.json')).words.flatMap(w=>w.senses.map(s=>[s.id,s.label])));
  const usage='用法 node tools/model.mjs --predict interest "英文句子" 或 --practice Q101 interest.money';
  ensure(a&&b&&!others.length,usage);
  if(mode==='--predict'){
    const result=predict(b,a);
    console.log(json({word:a,sentence:b,label:labels.get(result.sense)??'暂不判断',...result}));
  }else{
    ensure(mode==='--practice',usage);
    const map=readJson(join(dataRoot,'packs','practice.v2.manifest.json')).legacyMap;
    const id=Object.hasOwn(map,a)?map[a]:a;
    const q=readJson(join(dataRoot,'packs','practice.v2.json')).find(r=>r.questionId===id);
    ensure(q && q.choiceIds.includes(b),'题号或义项无效');
    const raw=predict(q.sentence,q.wordId);
    const feedback=practiceFeedback(q,'built-in',q.sentence,q.wordId,q.targetIndex,b,raw,settings);
    console.log(json({questionId:id,sentence:q.sentence,chosen:b,diagnosticSense:raw.sense,
      practiceHintsEnabled:settings.practiceHints[q.wordId],feedback}));
  }
}catch(error){console.error(error.message);process.exitCode=1;}
