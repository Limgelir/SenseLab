import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { readJson, batches, format } from './catalog.mjs';
import { digest, ensure, json, canonical } from './practice-core.mjs';
import { baseline, parseBatch, seed, hash, splitGroups, splitNames, screen, verifySplit, normalize } from './corpus-core.mjs';
import { location, lock, paths, verifiedBytes, verifiedManifest, trainingData } from './corpus-access.mjs';

const author=root=>join(root,'batches','corpus');
const sourcePath=(root,b)=>join(author(root),'author',b+'.txt');
const cachePath=(root,b)=>join(author(root),'.cache',b+'.json');
const read=path=>canonical(readFileSync(path,'utf8'));
const seconds=(a,b)=>(Date.parse(b)-Date.parse(a))/1000;
const frequency=list=>Object.fromEntries(Object.entries(Object.groupBy(list,v=>v)).map(([k,v])=>[k,v.length]));

function reviews(root,expected) {
  const data=readJson(join(author(root),'reviews.v1.json'));
  ensure(data.seed===seed && data.version===1 && data.catalogVersion===format.catalogVersion &&
    data.batches.map(r=>r.batch).join()===batches.join() && (!expected || hash(data)===expected),'复核记录、批号或切分种子不匹配');
  for(const r of data.batches)ensure(r.catalogVersion===data.catalogVersion && r.pending.length===0 &&
    r.decision==='accepted' && seconds(r.started,r.firstPass)>0,'批次尚未通过 '+r.batch);
  return data;
}

function atomic(path,contents) {
  mkdirSync(dirname(path),{recursive:true});
  const tmp=path+'.'+randomUUID()+'.tmp';
  writeFileSync(tmp,contents,{flag:'wx',flush:true});
  verifiedBytes(tmp,digest(contents));
  renameSync(tmp,path);
}

function cacheFor(root,r,inputs) {
  const file=cachePath(root,r.batch);
  if (!existsSync(file))return;
  try {
    const c=readJson(file);
    if(c.inputs===hash(inputs) && digest(c.source)===r.sourceSha256 &&
       hash(splitGroups(c.groups))===r.outputSha256)return c;
  } catch { /* Interrupted or malformed cache. Rebuild this batch only. */ }
}

// Only restore unmodified lines in their original order. Never overwrite another author's edits.
export function restore(root,batch) {
  ensure(batches.includes(batch),'批次应为 01～20');
  const review=reviews(root,lock(root).reviewSha256).batches.find(r=>r.batch===batch);
  const cache=cacheFor(root,review,baseline(root).inputs);
  ensure(cache,'没有匹配的已核准缓存，请从原始备份恢复 '+batch);
  const file=sourcePath(root,batch);
  const kept=existsSync(file)?read(file).trimEnd().split('\n').filter(Boolean):[];
  const approved=cache.source.trimEnd().split('\n');
  let at=0,missing=0;
  for(const line of approved) {
    if(line===kept[at])at++;
    else if(!/^[@#]/.test(line))missing++;
  }
  ensure(at===kept.length,'发现额外修改或新增行，保留现场');
  if(approved.length!==kept.length)atomic(file,cache.source);
  return {batch,restored:missing};
}

function groupSummary(parts) {
  return splitNames.flatMap(purpose=>[...Map.groupBy(parts[purpose],r=>r.groupId)].map(([groupId,rows])=>({
    groupId,batch:rows[0].batch,sense:rows[0].correctSense,purpose,count:rows.length,
    sentenceIds:rows.map(r=>r.sentenceId)
  })));
}

function aggregate(base,review,groups,progress) {
  const raw=groups.flatMap(g=>g.items);
  const hits=screen(base.excluded,raw);
  ensure(!hits.length,'全局排重未通过 '+JSON.stringify(hits.slice(0,4)));
  const parts=splitGroups(groups);
  const result=verifySplit(base,parts);
  const summary=groupSummary(parts);
  const openIds=new Set([...parts.train,...parts.validation].map(r=>r.sentenceId));
  ensure(hash(summary)===review.openReview.previousGroupsSha256 &&
    hash(parts.test)===review.openReview.previousTestSha256 &&
    review.openReview.edits.every(r=>openIds.has(r.sentenceId)),
    '开放语料复核不得改变分组或封存测试');
  const retired=review.batches.flatMap(r=>r.changes);
  const accepted=new Set(raw.map(r=>normalize(r.sentence)));
  ensure(!retired.some(c=>accepted.has(normalize(c.retired))),'修订前的句子再次入库');
  const audit={
    version:1,seed,method:review.method,started:review.started,reviewedAt:review.reviewedAt,
    totalSeconds:seconds(review.started,review.reviewedAt),
    batchSeconds:progress.reduce((n,p)=>n+p.seconds,0),
    excluded:base.excluded.length,byFirstSource:frequency(base.excluded.map(r=>r.sources[0])),
    rules:['EXACT','TEMPLATE','CONTAINS','EDIT','PHRASE','OVERLAP'],
    openReview:review.openReview,changes:retired.length,changedIds:new Set(retired.map(c=>c.sentenceId)).size,
    reasons:frequency(retired.map(c=>c.reason)),unresolved:hits,remaining:0,batches:progress
  };
  const contents={
    'train.json':json(parts.train),'validation.json':json(parts.validation),'sealed/test.json':json(parts.test),
    'groups.json':json(summary),'excluded.json':json(base.excluded),'audit.json':json(audit)
  };
  const manifest={version:1,seed,inputs:base.inputs,reviewSha256:hash(review),...result,perSense:format.perSense.corpus,
    files:Object.fromEntries(paths.map(p=>[p,digest(contents[p])]))};
  contents['manifest.json']=json(manifest);
  return {manifest,contents};
}

// Release preparation is the only authoring operation. All groups must pass before the first publish.
export function prepare(root,{useCache=false,onBatch,expectedReview}={}) {
  const base=baseline(root),review=reviews(root,expectedReview);
  const groups=[],progress=[],rebuilt=[],reused=[];
  for(const r of review.batches) {
    const b=r.batch,source=read(sourcePath(root,b));
    ensure(digest(source)===r.sourceSha256,'候选摘要不符 '+b+'，缺行可用 --restore 恢复');
    const cached=useCache && cacheFor(root,r,base.inputs);
    const batchGroups=cached?cached.groups:parseBatch(base.catalog,b,source);
    const parts=splitGroups(batchGroups);
    ensure(hash(parts)===r.outputSha256,'批次输出与复核记录不符 '+b);
    const index=new Map(batchGroups.flatMap(g=>g.items).map(r=>[r.sentenceId,r.sentence]));
    for(const c of r.changes)ensure(index.has(c.sentenceId) && digest(index.get(c.sentenceId))===c.finalSha256 &&
      c.retired!==index.get(c.sentenceId),'复核结果不一致 '+b);
    const report={batch:b,catalogVersion:r.catalogVersion,sourceSha256:r.sourceSha256,outputSha256:r.outputSha256,
      target:240,accepted:index.size,pending:r.pending.length,groups:batchGroups.length,
      counts:Object.fromEntries(splitNames.map(p=>[p,parts[p].length])),changes:r.changes.length,
      reasons:frequency(r.changes.map(c=>c.reason)),seconds:seconds(r.started,r.firstPass)};
    if(!cached) {
      verifySplit(base,parts,b);
      if(useCache)atomic(cachePath(root,b),json({inputs:hash(base.inputs),source,groups:batchGroups,report}));
    }
    groups.push(...batchGroups);
    progress.push(report);
    (cached?reused:rebuilt).push(b);
    onBatch?.(report);
  }
  return {...aggregate(base,review,groups,progress),rebuilt,reused};
}

export function build(root,options={}) {
  const frozen=lock(root);
  const {manifest,contents,rebuilt,reused}=prepare(root,{...options,useCache:true,expectedReview:frozen.reviewSha256});
  ensure(hash(manifest)===frozen.manifestSha256,'与冻结摘要不同，禁止覆盖 v1');
  const dest=location(root);
  const publish=!existsSync(dest);
  if(publish) {
    const stage=join(dirname(dest),'.v1-'+randomUUID());
    for(const [file,data] of Object.entries(contents))atomic(join(stage,file),data);
    renameSync(stage,dest);
  }
  check(root);
  return {publish,counts:manifest.counts,rebuilt,reused};
}

// The sealed file participates only in byte-integrity checks, never JSON decoding here.
export function check(root) {
  const manifest=verifiedManifest(root),base=baseline(root);
  ensure(hash(base.inputs)===hash(manifest.inputs),'排重范围或练习来源已改变');
  const review=reviews(root,manifest.reviewSha256);
  for(const r of review.batches)ensure(digest(read(sourcePath(root,r.batch)))===r.sourceSha256,'候选摘要不符 '+r.batch);
  const dir=location(root);
  const open=trainingData(root);
  const get=file=>verifiedBytes(join(dir,file),manifest.files[file]);
  get('sealed/test.json');
  get('excluded.json');
  const audit=JSON.parse(get('audit.json')),groups=JSON.parse(get('groups.json'));
  const counts=new Map(),ids=new Set(),groupIds=new Set();
  for(const g of groups){
    ensure(splitNames.includes(g.purpose) && !groupIds.has(g.groupId) && g.count===5 && g.sentenceIds.length===5,
      '组号或用途无效 '+g.groupId);
    groupIds.add(g.groupId);
    for(const id of g.sentenceIds){ensure(!ids.has(id),'跨组重复句子 ID '+id);ids.add(id);}
    const key=g.sense+'/'+g.purpose;
    counts.set(key,(counts.get(key)??0)+g.count);
  }
  ensure(ids.size===4800 && groups.length===960 && !audit.unresolved.length,'数量或查重记录异常');
  const byWord=Object.fromEntries(base.catalog.words.map(w=>[w.wordId,w.senses.map(s=>{
    const item={sense:s.id};
    for(const p of splitNames){
      item[p]=counts.get(s.id+'/'+p);
      ensure(item[p]===format.perSense.corpus[p],'每义数量错误 '+s.id);
    }
    return item;
  })]));
  return {manifest,byWord,open,review,audit,catalog:base.catalog};
}

// Stable blind review of the two open splits, independent of model development.
export function sample(result,batch,answers=false) {
  ensure(batches.includes(batch),'批次应为 01～20');
  const rank=r=>digest('review/'+seed+'/'+r.sentenceId);
  const labels=new Map(result.catalog.words.flatMap(w=>w.senses.map(s=>[s.id,s.label])));
  const rows=[];
  for(const purpose of ['train','validation']){
    const subset=result.open[purpose].filter(r=>r.batch===batch);
    for(const list of Map.groupBy(subset,r=>r.correctSense).values())
      rows.push(list.reduce((a,b)=>rank(a)<rank(b)?a:b));
  }
  ensure(rows.length===12,'抽样缺项');
  rows.sort((a,b)=>rank(a)<rank(b)?-1:rank(a)>rank(b)?1:0);
  return rows.map((r,i)=>({number:i+1,word:r.wordId,sentence:r.sentence,
    ...(answers?{label:labels.get(r.correctSense),sense:r.correctSense,purpose:r.purpose,id:r.sentenceId}:{})}));
}

export function examples(result,b) {
  ensure(batches.includes(b),'批次应为 01～20');
  const rows=new Map(Object.values(result.open).flat().map(r=>[r.sentenceId,r]));
  return result.review.batches.find(r=>r.batch===b).changes.filter(c=>rows.has(c.sentenceId)).map(c=>({
    reason:c.reason,purpose:rows.get(c.sentenceId).purpose,before:c.retired,after:rows.get(c.sentenceId).sentence
  }));
}
