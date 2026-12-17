
import { createHash } from 'node:crypto';
import { checkData, format, tokens } from './catalog.mjs';

export const digest = value => createHash('sha256').update(value).digest('hex');
export const json = v => JSON.stringify(v,null,2)+'\n';
export const canonical = text => text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').trimEnd()+'\n';
export function ensure(ok,message) {
  if (!ok) throw new Error(message);
}
const levels = Object.keys(format.perSense.practice);
export function compile(catalog,batch,text) {
  const words=catalog.words.filter(w=>w.batch===batch);
  const sections=canonical(text).trim().split(/^@/m);
  ensure(words.length===3 && !sections.shift().trim() && sections.length===6, batch+' 需要 3 词 6 义');
  const parts=sections.map((section,i)=>{
    const [meta,...lines]=section.trim().split('\n');
    const [scene,hint,rule,...rest]=meta.slice(meta.indexOf(' ')+1).split('|');
    const word=words[i>>1], sense=word.senses[i%2];
    ensure(meta.startsWith(sense.id+' ') && !rest.length && lines.length===15 &&
      [scene,hint,rule].every(t=>t && /\p{Script=Han}/u.test(t)),sense.id+' 需要场景、提示、辨析和 15 句');
    ensure(!word.senses.some(s=>hint.includes(s.label)||hint.includes(s.id)),sense.id+' 提示泄露义项');
    return {word,sense,lines,scene,hint,rule};
  });
  const rows=parts.flatMap(({word,sense,lines,scene,rule},i)=>lines.map((line,j)=>{
    const {wordId}=word, questionLevel=levels[Math.floor(j/5)], slot=j%5+1;
    const key=questionLevel+'.'+slot, id=sense.id+'/'+key;
    const [marked,translation,...rest]=line.slice(5).split('|');
    ensure(line.startsWith(key+' ') && !rest.length && /^[*~]?[A-Z][a-zA-Z *~',.?!-]*[.?!]$/.test(marked) &&
      !/[*~](?![a-z])|[a-z][*~]/i.test(marked) && /[。？！]$/.test(translation),id+' 行格式错误');
    const sentence=marked.replace(/[*~]/g,'');
    const pieces=tokens(sentence), cueIndices=[], distractors=[], targets=[];
    const markedTokens=marked.match(/[*~]?[a-z]+/gi);
    markedTokens.forEach((v,k)=>{
      if (v.startsWith('*')) cueIndices.push(k);
      if (v.startsWith('~')) distractors.push(k);
      if (pieces[k].toLowerCase()===wordId) targets.push(k);
    });
    ensure(targets.length===1 && !distractors.includes(targets[0]) &&
      distractors.length===(questionLevel==='Q3'?1:0),id+' 需要唯一目标词，且仅 Q3 需一个独立干扰词');
    const cueWords=cueIndices.map(k=>pieces[k]);
    const trap=distractors.length?'别只看 '+pieces[distractors[0]]+'。':'';
    const choiceIds=word.senses.map(s=>s.id);
    // The same permutation for corresponding slots of both senses balances answer positions.
    if (parseInt(digest(wordId+key)[0],16)%2) choiceIds.reverse();
    const guided=slot<=2;
    const suffix=digest('practice.v2/'+id).slice(0,16);
    return {
      schemaVersion:format.schemaVersion,catalogVersion:format.catalogVersion,batch,
      sentenceId:'S-'+suffix,purpose:'practice',groupId:'practice.'+sense.id,
      sentence,wordId,targetIndex:targets[0],correctSense:sense.id,questionId:'P-'+suffix,
      choiceIds,questionLevel,roles:['start','contrast','extra',...(guided?['guided']:['transfer','retry'])],
      scene,cueIndices,cueWords,translation,
      explanation:trap+'结合 '+cueWords.join('、')+' 来看，'+rule+'，这里选“'+sense.label+'”。',
      hint:guided?parts[2*Math.floor(i/2)+slot-1].hint:null
    };
  }));
  validate(catalog,rows,batch);
  return rows;
}

export function validate(catalog,rows,batch) {
  const result=checkData(catalog,[{kind:'practice',rows,source:batch??'practice.v2'}],
    batch?{}:{complete:'practice'});
  ensure(!result.errors.length,JSON.stringify(result.errors.slice(0,5)));
  ensure(rows.length===(batch?90:1800),'题量异常');
  const pools=Map.groupBy(rows,r=>r.correctSense+'/'+r.questionLevel);
  let paths=0;
  for(const start of rows){
    const {correctSense,questionLevel,choiceIds}=start;
    const same=pools.get(correctSense+'/'+questionLevel);
    const other=pools.get(choiceIds.find(s=>s!==correctSense)+'/'+questionLevel);
    ensure(start.roles.includes('start') && same?.length===5 && other?.length===5,'缺少起题或配额不全');
    for(const branch of ['contrast','guided','direct']){
      const used=new Set([start.questionId]);
      function take(pool,role) {
        const next=pool.find(r=>r.roles.includes(role)&&!used.has(r.questionId));
        ensure(next,start.questionId+' '+branch+' 无可用 '+role);
        used.add(next.questionId);
      }
      if(branch!=='direct') take(branch==='contrast'?other:same,branch);
      take(same,'transfer');
      take(same,'retry');
      paths++;
    }
  }
  return {paths,matrix:result.matrix};
}

// Short texts are compared as words. A one-word substitution counts as one edit.
function distance(a,b) {
  let row=Array.from({length:b.length+1},(_,i)=>i);
  for(const x of a) {
    const next=[row[0]+1];
    for(let j=0;j<b.length;j++) next.push(Math.min(
      row[j+1]+1, next[j]+1, row[j]+Number(x!==b[j])
    ));
    row=next;
  }
  return row[b.length];
}

export function nearPairs(rows) {
  const lists=rows.map(r=>tokens(r.sentence.toLowerCase()));
  const index=new Map(), pairs=[];
  for(const [i,a] of lists.entries()) {
    const counts=new Map();
    for(const w of a) counts.set(w,(counts.get(w)??0)+1);
    const shared=new Map();
    for(const [w,n] of counts) {
      if (!index.has(w)) index.set(w,[]);
      for (const [j,m] of index.get(w)) shared.set(j,(shared.get(j)??0)+Math.min(n,m));
      index.get(w).push([i,n]);
    }
    for (const [j,common] of shared) {
      const b=lists[j], short=Math.min(a.length,b.length), long=Math.max(a.length,b.length);
      const threshold=Math.max(1,Math.floor(long*0.27));
      const contained=short>=4 && common===short && (a.length>=b.length
        ? (' '+a.join(' ')+' ').includes(' '+b.join(' ')+' ')
        : (' '+b.join(' ')+' ').includes(' '+a.join(' ')+' '));
      if(contained || (long-common<=threshold && distance(a,b)<=threshold))
        pairs.push([rows[j].questionId,rows[i].questionId,contained?'整句包含':'词序近似']);
    }
  }
  return pairs;
}
