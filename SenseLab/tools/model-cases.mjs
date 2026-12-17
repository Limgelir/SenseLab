import { join } from 'node:path';
import { existsSync,readFileSync,writeFileSync,renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { readJson } from './catalog.mjs';
import { digest,ensure,json } from './practice-core.mjs';
import { createPredictor } from './model-core.mjs';
import { sha } from './model-release.mjs';
import { trainingData,verifiedBytes } from './corpus-access.mjs';

export const caseDir=root=>join(root,'fixtures','3.4');
export const caseFile=root=>join(caseDir(root),'swift-cases.v1.json');
export const norm=s=>s.toLowerCase().trim().replace(/[.?!]+$/,'').replace(/\s+/g,' ');

export function makeCases(root,{model,settings,freeze}){
  const {train,validation}=trainingData(root);
  const prior=new Set([...train,...validation,...readJson(join(root,'packs','practice.v2.json'))].map(r=>norm(r.sentence)));
  const read=name=>readJson(join(caseDir(root),name+'.json'));
  const examples=read('development'),edges=read('edges');
  const predict=createPredictor(model,settings);
  const rows=[];
  function append(kind,word,sentence,expectedGold=null){
    ensure(!prior.has(norm(sentence)),'对照句与已有输入重复 '+word);
    prior.add(norm(sentence));
    const expected=predict(sentence,word);
    rows.push({id:'D'+String(rows.length+1).padStart(3,'0'),kind,input:{sentence,word},gold:expectedGold,expected});
    return expected;
  }
  ensure(new Set(examples.map(e=>e.word)).size===60 && examples.length===60,'需要 60 个开发词');
  for(const {word,sentences} of examples){
    ensure(sentences.length===2 && Object.hasOwn(model.words,word),'开发样例不完整 '+word);
    for(const [i,s] of sentences.entries()){
      const gold=model.words[word].senses[i],p=append('sense',word,s,gold);
      ensure(p.sense===gold && p.cues.length>=1,'缺少有支持词的对照 '+word);
    }
    ensure(append('fragment',word,word+'.').reason==='no-context','缺上下文时应拒答');
  }
  for(const e of edges){
    const p=append(e.kind,e.word,e.sentence,e.gold);
    if(e.kind==='guard')ensure(p.reason===e.reason && p.sense===null,'范围或拒答不符 '+e.word);
    else ensure(e.kind==='challenge'&&!!e.gold,'未定义对照类型');
  }
  return {version:1,modelVersion:model.version,freezeSha256:sha(freeze),sourceSha256:sha([examples,edges]),
    tolerance:0.000001,rows};
}

export function publishCases(root,release,build){
  const file=caseFile(root),cases=makeCases(root,release),text=json(cases);
  if(build&&!existsSync(file)){
    const temp=file+'.'+randomUUID()+'.tmp';
    writeFileSync(temp,text,{flag:'wx',flush:true});
    verifiedBytes(temp,digest(text));
    renameSync(temp,file);
  }
  ensure(readFileSync(file,'utf8')===text,'Swift 对照数据发生变化');
  return cases;
}
