import { tokens,modelTokens } from './catalog.mjs';
import { digest,ensure } from './practice-core.mjs';
import { createPredictor } from './model-core.mjs';

const natural=(a,b)=>a<b?-1:a>b?1:0;
const round=n=>Math.round(n*1e12)/1e12;
const fraction=(a,b)=>b?round(a/b):null;
export const version='1.0.0';
export const policy={
  coverageFloor:0.84,minimumAccuracy:0.80,grid:[0.25,0.4,0.5,0.6,0.7,0.8,0.9,1,1.2,1.5,2],
  structureFloors:[0.6,1,1.5,2],practiceMinimum:6,practiceAccuracy:0.80,
  order:'meet coverage floor, maximize answered accuracy, then coverage, then lower cutoffs'
};

// The explicit scope filter uses the catalog's excluded senses only. These phrases never contribute
// to the vocabulary, fit or score, and cannot supply either positive sense label.
function outOfScope(catalog){
  const extra={
    interest:['public interest'],issue:['issue permits'],charge:['charge him with','charge her with'],
    capital:['capital letters'],bank:['blood bank'],current:['electric current','electrical current'],
    field:['football field'],right:['right to vote'],range:['mountain range'],
    contract:['contract a disease','contract an infection'],record:['record a video'],
    undertake:['undertake on the inside'],impose:['impose his views','impose her views','impose their views']
  };
  return Object.fromEntries(catalog.words.map(w=>{
    const example=w.exclude.split('如 ')[1];
    const phrases=[...new Set([...(example?[example]:[]),...(extra[w.wordId]??[])].map(s=>tokens(s.toLowerCase()).join(' ')))];
    ensure(phrases.every(s=>s.split(' ').includes(w.wordId)),'范围示例缺少目标词 '+w.wordId);
    return [w.wordId,phrases];
  }));
}

export function defaults(catalog,seed){
  return {version,seed,tokenizer:'[a-z]+/gi',radius:2,
    stopWords:'s t i we you he she it they me him us them this these those is am are was were be being been there here and or'.split(' '),
    structureWords:('a an the in by to for of with on at from out as but while can could should must will may might would '+
      'did do does had have has before after during my our your its their her his other into up so that all very').split(' '),
    outOfScope:outOfScope(catalog),thresholds:{margin:0.6,structure:1},practiceHints:{}};
}

// Each observation contributes a lowercase unigram and, within the window, a positional token.
// Preserve original indexes including stop words. At inference their contributions are recombined.
export function fit(catalog,train,settings,perSense=30){
  ensure(train.length===catalog.words.length*2*perSense,'训练数量不对');
  const byWord=Map.groupBy(train,r=>r.wordId);
  const words={};
  for(const w of catalog.words){
    const senses=w.senses.map(s=>s.id),documents=[0,0],totals=[0,0],freq=new Map();
    for(const r of byWord.get(w.wordId)??[]){
      const label=senses.indexOf(r.correctSense);
      const t=tokens(r.sentence).map(x=>x.toLowerCase());
      ensure(r.purpose==='train'&&label>=0 && t.indexOf(w.wordId)===r.targetIndex &&
        t.lastIndexOf(w.wordId)===r.targetIndex && r.targetIndex>=0,'非训练行、词义或位置不符 '+r.sentenceId);
      documents[label]++;
      const add=k=>{
        if(!freq.has(k))freq.set(k,[0,0]);
        freq.get(k)[label]++;totals[label]++;
      };
      for(const {word,index} of modelTokens(r.sentence,w.wordId,settings.stopWords)){
        add(word);
        const delta=index-r.targetIndex;
        if(Math.abs(delta)<=settings.radius)add(delta+'|'+word);
      }
    }
    ensure(documents.every(x=>x===perSense)&&freq.size>0,'词义缺额或词表为空 '+w.wordId);
    const logPrior=documents.map(v=>round(Math.log(v/(documents[0]+documents[1]))));
    const weights=Object.fromEntries([...freq.keys()].sort(natural).map(k=>[k,freq.get(k).map((v,i)=>
      round(Math.log((v+1)/(totals[i]+freq.size))))]));
    words[w.wordId]={senses,documents,totals,logPrior,weights};
  }
  return {version,algorithm:'multinomial-naive-bayes',alpha:1,words};
}

export function summarize(rows){
  const total=rows.length;
  const correct=rows.filter(r=>r.predicted===r.gold).length;
  const refused=rows.filter(r=>r.predicted===null).length,answered=total-refused;
  const baseline=rows.filter(r=>r.first===r.gold).length;
  const wrong=answered-correct;
  ensure(wrong>=0&&correct+wrong+refused===total,'统计不守恒');
  return {total,answered,correct,wrong,refused,baseline,coverage:fraction(answered,total),accuracy:fraction(correct,answered),
    overall:fraction(correct,total),gain:correct-baseline};
}

export function predictRows(model,settings,rows){
  const predict=createPredictor(model,settings);
  return rows.map(r=>{
    // Never pass the row object, gold answer, difficulty, IDs or annotations into inference.
    const p=predict(r.sentence,r.wordId);
    return {wordId:r.wordId,predicted:p.sense,gold:r.correctSense,first:model.words[r.wordId].senses[0],
      sentenceId:r.sentenceId,reason:p.reason,gap:p.gap,cues:p.cues};
  });
}

// Six-fold group CV on training only. Both variants use the same margin and held-out topics.
export function compareWindows(catalog,train,settings){
  const held=new Map();
  for(const rows of Map.groupBy(train,r=>r.correctSense).values()){
    const ids=[...new Set(rows.map(r=>r.groupId))];
    ensure(ids.length===6,'交叉验证需要每义六组');
    ids.sort((a,b)=>natural(digest(settings.seed+'/cv/'+a),digest(settings.seed+'/cv/'+b)));
    ids.forEach((id,i)=>held.set(id,i));
  }
  return [0,2].map(radius=>{
    const cfg={...settings,radius},predictions=[];
    for(let i=0;i<6;i++){
      const training=train.filter(r=>held.get(r.groupId)!==i),test=train.filter(r=>held.get(r.groupId)===i);
      ensure(test.length===600,'折内数量错误');
      predictions.push(...predictRows(fit(catalog,training,cfg,25),cfg,test));
    }
    return {radius,thresholds:cfg.thresholds,...summarize(predictions)};
  });
}

export function calibrate(model,config,validation){
  ensure(validation.length===600&&validation.every(r=>r.purpose==='validation'),'阈值仅允许使用验证集');
  const grid=[];
  for(const margin of policy.grid)for(const bound of policy.structureFloors){
    const structure=Math.max(bound,margin);
    if(grid.some(p=>p.margin===margin&&p.structure===structure))continue;
    const cfg={...config,thresholds:{margin,structure}};
    grid.push({margin,structure,...summarize(predictRows(model,cfg,validation))});
  }
  const eligible=grid.filter(p=>p.coverage>=policy.coverageFloor);
  const candidates=eligible.length?eligible:grid.filter(p=>p.answered===Math.max(...grid.map(g=>g.answered)));
  const best=candidates.toSorted((a,b)=>(b.accuracy??-1)-(a.accuracy??-1)||b.answered-a.answered||
    a.margin-b.margin||a.structure-b.structure)[0];
  const settings={...config,thresholds:{margin:best.margin,structure:best.structure},practiceHints:{}};
  const byWord={};
  for(const [word,rows] of Map.groupBy(predictRows(model,settings,validation),r=>r.wordId)){
    const metrics=summarize(rows);
    ensure(metrics.total===10&&metrics.baseline===5,'验证集未平衡 '+word);
    byWord[word]=metrics;
    settings.practiceHints[word]=best.accuracy>=policy.minimumAccuracy && metrics.answered>=policy.practiceMinimum &&
      metrics.accuracy>=policy.practiceAccuracy;
  }
  ensure(Object.keys(byWord).length===60,'缺少验证词');
  return {settings,selection:{policy,grid,best,byWord,enabled:Object.values(settings.practiceHints).filter(Boolean).length}};
}
