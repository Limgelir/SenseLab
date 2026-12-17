import { join } from 'node:path';
import { readJson, checkData, tokens, batches, format } from './catalog.mjs';
import { digest, ensure, json, nearPairs, canonical } from './practice-core.mjs';

export const seed='SenseLab-corpus-v1-20261214';
export const splitNames=['train','validation','test'];
export const hash=x=>digest(json(x));
export const normalize=s=>s.toLowerCase().replace(/\s+/g,' ').trim().replace(/[.!?]+$/,'');
const compare=(a,b)=>a<b?-1:a>b?1:0;

// Prior material is used exclusively to screen proposals. It contributes no examples to training.
export function baseline(root) {
  const get=path=>readJson(join(root,path));
  const catalog=get('catalog/words.v1.json'),practice=get('packs/practice.v2.json');
  const manifest=get('packs/practice.v2.manifest.json'),review=get('batches/practice/reviews.v2.json');
  ensure(hash(catalog)===manifest.catalogSha256 && hash(practice)===manifest.packSha256 &&
    hash(review)===manifest.reviewSha256 && hash(format)===manifest.formatSha256 &&
    hash(get('catalog/format.v1.json'))===manifest.formatSha256,'请先复核正式词表、规范和练习 v2');
  const known=new Map();
  const add=(source,sentence)=>{
    const key=normalize(sentence);
    if(!known.has(key))known.set(key,{sentence,sources:[]});
    const list=known.get(key).sources;
    if(!list.includes(source))list.push(source);
  };
  for(const r of practice)add('practice.v2',r.sentence);
  const old=get('packs/interest.v1.json');
  ensure(hash(old)===manifest.legacySha256,'旧版练习摘要不符');
  for(const r of old.questions)add('interest.v1',r.sentence);
  for(const b of review.batches) for(const c of b.changes)add('retired-or-revised',c.previous.replace(/[*~]/g,''));
  for(const name of ['practice','invalid-practice','corpus','invalid-corpus']){
    for(const r of get('fixtures/3.1/'+name+'.json'))if(r.sentence)add('fixtures/'+name,r.sentence);
  }
  const extra=get('batches/corpus/exposed.v1.json');
  for(const [source,lines] of Object.entries(extra))for(const s of lines)add(source,s);
  for(const w of catalog.words)for(const s of w.senses)add('catalog-pattern',s.pattern);
  const excluded=[...known.values()].map((v,i)=>({...v,questionId:'excluded-'+i}));
  const inputs={catalog:manifest.catalogSha256,format:manifest.formatSha256,practice:manifest.packSha256,
    manifest:hash(manifest),excluded:hash(excluded)};
  return {catalog,practice,excluded,inputs};
}

// The authoring format deliberately contains no train/validation/test field.
export function parseBatch(catalog,batch,source) {
  const expected=catalog.words.filter(w=>w.batch===batch).flatMap(w=>w.senses.map(s=>s.id));
  ensure(batches.includes(batch)&&expected.length===6,'无效批次 '+batch);
  const groups=[],ids=new Set();
  let sense,group;
  for (const [index,line] of canonical(source).trimEnd().split('\n').entries()){
    const position=batch+' 第 '+(index+1)+' 行';
    if(!line)continue;
    if(line.startsWith('@')){
      sense=line.slice(1);
      ensure(expected.includes(sense),position+' 义项不属于本批 '+sense);
      group=null;
    }else if(line.startsWith('#')){
      ensure(sense && /^#[a-z][a-z0-9-]+$/.test(line),position+' 组名无效');
      const topic=line.slice(1);
      const groupId='G-'+digest('group/'+sense+'/'+topic).slice(0,18);
      ensure(!ids.has(groupId),position+' 重复组 '+line);
      ids.add(groupId);
      group={sense,topic,groupId,batch,items:[]};groups.push(group);
    }else{
      ensure(group && /^[A-Z][A-Za-z', -]+[.?!]$/.test(line) && !/  | [,.?!]|,,/.test(line),position+' 无效句子');
      const parts=tokens(line).map(t=>t.toLowerCase()),wordId=sense.split('.')[0];
      const targetIndex=parts.indexOf(wordId);
      ensure(targetIndex!==-1 && targetIndex===parts.lastIndexOf(wordId) && parts.length>=4,position+' 目标原形必须唯一 '+wordId);
      const sentenceId='C-'+digest(group.groupId+'/'+(group.items.length+1)).slice(0,20);
      group.items.push({schemaVersion:format.schemaVersion,catalogVersion:catalog.catalogVersion,
        batch,sentenceId,groupId:group.groupId,sentence:line,wordId,targetIndex,correctSense:sense});
    }
  }
  for(const id of expected) ensure(groups.filter(g=>g.sense===id).length===8,id+' 必须有 8 个语境组');
  for(const g of groups)ensure(g.items.length===5,g.sense+' '+g.topic+' 必须有 5 个不同句子');
  return groups;
}

// Select complete groups. Sorting on a seeded digest makes the split independent of input order.
export function splitGroups(groups,salt=seed) {
  const result={train:[],validation:[],test:[]};
  const rank=g=>digest(salt+'/'+g.groupId);
  for(const [sense,gs] of Map.groupBy(groups,g=>g.sense)){
    ensure(gs.length===8 && new Set(gs.map(g=>g.groupId)).size===8,'语境组重复或不足 '+sense);
    gs.sort((a,b)=>compare(rank(a),rank(b)));
    gs.forEach((group,index)=>{
      const purpose=index<6?'train':index===6?'validation':'test';
      for (const r of group.items) result[purpose].push({...r,purpose});
    });
  }
  for(const list of Object.values(result))list.sort((a,b)=>compare(a.sentenceId,b.sentenceId));
  return result;
}

const variables=new Set(('january february march april may june july august september october november december '+
  'monday tuesday wednesday thursday friday saturday sunday today yesterday tomorrow '+
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen '+
  'twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion first second third fourth fifth sixth '+
  'dollar dollars euro euros pounds pound cents yuan').split(' '));
const starts=new Set('I The Our A An You Some We His Her He She It If At Is Can My Each With From In Their To For When This That These Those'.split(' '));
export function skeleton(s){
  return (s.match(/[a-z]+|\d+/ig)??[]).map((t,i)=>{
    if(variables.has(t.toLowerCase())||/^\d/.test(t))return 'amount';
    if(/^[A-Z]/.test(t) && !starts.has(t) && (i>0||/^[A-Z][a-z]+ [a-z]+/.test(s)))return 'name';
    return t.toLowerCase();
  }).join(' ').replace(/\b(amount|name)(?: \1)+\b/g,'$1');
}

// Run before drawing groups. The registry spans the whole bank, even across target words.
export function screen(excluded,items) {
  const rows=excluded.concat(items.map(r=>({questionId:r.sentenceId,sentence:r.sentence})));
  const candidates=new Set(items.map(r=>r.sentenceId));
  const hits=new Map();
  function flag(a,b,reason) {
    if(!candidates.has(a)&&!candidates.has(b))return;
    const pair=[a,b].sort(),k=pair.join('/');
    if(!hits.has(k))hits.set(k,{pair,reason});
  }
  for(const [key,reason] of [[normalize,'EXACT'],[skeleton,'TEMPLATE']]){
    const seen=new Map();
    for(const r of rows) {
      const token=key(r.sentence);
      if(seen.has(token))flag(seen.get(token),r.questionId,reason);
      else seen.set(token,r.questionId);
    }
  }
  for(const [a,b,reason] of nearPairs(rows))flag(a,b,reason==='整句包含'?'CONTAINS':'EDIT');
  const phrases=new Map();
  for(const r of rows) {
    const t=tokens(r.sentence.toLowerCase());
    for(let i=0;i+5<=t.length;i++){
      const key=t.slice(i,i+5).join(' ');
      const other=phrases.get(key);
      if(other && other!==r.questionId)flag(other,r.questionId,'PHRASE');
      else phrases.set(key,r.questionId);
    }
  }
  // Rearrangement of a nearly identical bag of words can defeat edit distance.
  const index=new Map(),sets=rows.map(r=>new Set(tokens(r.sentence.toLowerCase())));
  for(const [i,set] of sets.entries()){
    const matches=new Map();
    if(set.size<5)continue;
    for(const word of set){
      if(!index.has(word))index.set(word,[]);
      if(candidates.has(rows[i].questionId))
        for(const j of index.get(word))matches.set(j,(matches.get(j)??0)+1);
      index.get(word).push(i);
    }
    for(const [j,n] of matches)if(n>=5 && 2*n/(sets[j].size+set.size)>=0.85)flag(rows[j].questionId,rows[i].questionId,'OVERLAP');
  }
  return [...hits.values()];
}

export function verifySplit(base,parts,onlyBatch) {
  const all=splitNames.flatMap(p=>parts[p]);
  const check=checkData(base.catalog,[{kind:'practice',source:'practice',rows:base.practice},
    ...splitNames.map(p=>({kind:'corpus',source:p,rows:parts[p]}))],onlyBatch?{}:{complete:'all'});
  ensure(!check.errors.length,JSON.stringify(check.errors.slice(0,3)));
  const senses=base.catalog.words.filter(w=>!onlyBatch||w.batch===onlyBatch).flatMap(w=>w.senses);
  for(const p of splitNames) {
    const expected=format.perSense.corpus[p],gs=Map.groupBy(parts[p],r=>r.groupId);
    ensure(parts[p].every(r=>r.purpose===p && (!onlyBatch||r.batch===onlyBatch)),'文件与用途不一致 '+p);
    for(const [id,items] of gs)ensure(items.length===5 && new Set(items.map(r=>r.correctSense)).size===1,'分组不完整 '+id);
    const bySense=Map.groupBy(parts[p],r=>r.correctSense);
    for(const s of senses) ensure(bySense.get(s.id)?.length===expected,'单义缺额 '+s.id+'/'+p);
  }
  return {counts:check.counts,groups:new Set(all.map(r=>r.groupId)).size};
}
