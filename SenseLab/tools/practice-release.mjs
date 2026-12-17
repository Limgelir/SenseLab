
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { batches, format, readJson } from './catalog.mjs';
import { canonical, compile, digest, ensure, json, nearPairs, validate } from './practice-core.mjs';

const read = path=>canonical(readFileSync(path,'utf8'));
const hash = x=>digest(json(x));
const seconds=(start,end)=>(Date.parse(end)-Date.parse(start))/1000;
const sourceDir = root=>join(root,'batches','practice');
const cachePath = (root,b)=>join(sourceDir(root),'.cache',b+'.json');
const getReview = root=>readJson(join(sourceDir(root),'reviews.v2.json'));

// Temporary files and the target live on the same volume. A partial write cannot replace a release.
function atomic(path,text) {
  const temp=path+'.'+randomUUID()+'.tmp';
  writeFileSync(temp,text,{encoding:'utf8',flag:'wx',flush:true});
  ensure(read(temp)===text,'临时文件校验失败 '+path);
  renameSync(temp,path);
}

function cacheFor(root,review) {
  const path=cachePath(root,review.batch);
  if (!existsSync(path)) return;
  let saved;
  try { saved=readJson(path); } catch { return; }
  if(typeof saved?.source==='string' && digest(saved.source)===review.sourceSha256 &&
    Array.isArray(saved.rows) && hash(saved.rows)===review.outputSha256) return saved;
}

// Only replace a strict subsequence of the reviewed file. Never discard new or modified lines.
export function restore(root,batch) {
  ensure(batches.includes(batch),'批次应为 01～20');
  const review=getReview(root).batches.find(r=>r.batch===batch);
  const saved=cacheFor(root,review);
  ensure(saved,'没有匹配的已核准缓存，请从原始备份恢复 '+batch);
  const path=join(sourceDir(root),batch+'.txt');
  const present=existsSync(path)?read(path).trimEnd().split('\n'):[];
  const original=saved.source.trimEnd().split('\n');
  let i=0;
  for(const line of original) if(line===present[i]) i++;
  ensure(i===present.length,'候选包含修改或新增行，停止恢复，保留现场');
  if(i<original.length) atomic(path,saved.source);
  return original.length-i;
}

export function verifyReview(words,rows,review) {
  const b=review.batch;
  ensure(review.decision==='accepted' && Array.isArray(review.pending) &&
    !review.pending.length && review.revision?.trim(),b+' 尚有未处理的审核意见');
  ensure(review.order.length===3 && review.answers.length===3,b+' 缺少复判数据');
  const label = (slot,choice)=>{
    const w=words[Math.floor(slot/30)];
    ensure(w && rows[slot]?.correctSense===w.senses[choice-1]?.id,b+' 复判义项不一致，位置 '+slot);
  };
  for(const [i,order] of review.order.entries()){
    ensure(Array.isArray(order) && order.length===30 && new Set(order).size===30 &&
      order.every(n=>Number.isInteger(n)&&n>=0&&n<30) && /^[12]{30}$/.test(review.answers[i]),
      b+' 乱序清单或答卷无效');
    order.forEach((n,j)=>label(30*i+n,Number(review.answers[i][j])));
  }
  const checked=new Set();
  for(const [slot,choice,word] of review.secondPass){
    ensure(Number.isInteger(slot) && !checked.has(slot) && [1,2].includes(choice),b+' 再审位置无效');
    label(slot,choice);
    ensure(rows[slot].cueWords.some(c=>c.toLowerCase()===word.toLowerCase()),b+' 再审线索不匹配 '+slot);
    checked.add(slot);
  }
  let rewritten=0;
  const changed=new Set();
  for (const {slot,previous} of review.changes) {
    ensure(Number.isInteger(slot) && rows[slot] && !changed.has(slot) && previous,b+' 修订位置无效');
    changed.add(slot);
    if(previous.replace(/[*~]/g,'')!==rows[slot].sentence) {
      rewritten++;
      ensure(checked.has(slot),b+' 改写后未复判 '+slot);
    }
  }
  const draftingSeconds=seconds(review.started,review.blindStarted);
  const blindSeconds=seconds(review.blindStarted,review.finished);
  ensure(draftingSeconds>=0&&blindSeconds>=0,b+' 批次用时无效');
  return {batch:b,words:words.map(w=>w.wordId),target:90,accepted:rows.length,pending:0,
    blind:90,edited:changed.size,rewritten,secondPass:checked.size,revision:review.revision,
    draftingSeconds,blindSeconds,elapsedSeconds:draftingSeconds+blindSeconds,
    sourceSha256:review.sourceSha256,outputSha256:review.outputSha256};
}

export function release(root,{build=false,onBatch}={}) {
  const catalog=readJson(join(root,'catalog','words.v1.json'));
  const legacy=readJson(join(root,'packs','interest.v1.json'));
  const review=getReview(root);
  ensure(review.packVersion===2 && review.catalogVersion===format.catalogVersion &&
    review.catalogSha256===hash(catalog) && review.legacySha256===hash(legacy) &&
    review.formatSha256===hash(format) && review.formatSha256===hash(readJson(join(root,'catalog','format.v1.json'))),
    '词表、规范、旧包或复核版本不符');
  ensure(json(review.batches.map(r=>r.batch))===json(batches),'需要按顺序保存 20 批审核记录');
  const rows=[],progress=[];
  let reused=0;
  for(const entry of review.batches) {
    const b=entry.batch, source=read(join(sourceDir(root),b+'.txt'));
    ensure(digest(source)===entry.sourceSha256,b+' 候选已改变，先复核，拒绝发布');
    const saved=build && cacheFor(root,entry);
    const part=saved?saved.rows:compile(catalog,b,source);
    ensure(hash(part)===entry.outputSha256,b+' 题目与复核摘要不符');
    const report=verifyReview(catalog.words.filter(w=>w.batch===b),part,entry);
    if(saved) reused++;
    else if(build) {
      mkdirSync(join(sourceDir(root),'.cache'),{recursive:true});
      atomic(cachePath(root,b),json({source,rows:part,report}));
    }
    progress.push(report);
    rows.push(...part);
    onBatch?.(b);
  }
  const {paths,matrix}=validate(catalog,rows);
  const pairs=nearPairs(rows);
  ensure(!pairs.length,'近似句待审核 '+JSON.stringify(pairs.slice(0,5)));
  const packText=json(rows),packSha256=digest(packText);
  ensure(packSha256===review.packSha256,'整包与已审版本不符');
  const legacyMap=Object.fromEntries(legacy.questions.map(old=>{
    const r=rows.find(row=>row.sentence===old.sentence);
    ensure(r && r.correctSense===old.correctSense && r.targetIndex===old.targetIndex &&
      json(r.cueIndices)===json(old.cueIndices),'原六题标注变化 '+old.id);
    return [old.id,r.questionId];
  }));
  const manifest={
    packVersion:2,schemaVersion:format.schemaVersion,catalogVersion:review.catalogVersion,
    catalogSha256:review.catalogSha256,formatSha256:review.formatSha256,packSha256,
    legacySha256:review.legacySha256,legacyMap,reviewSha256:hash(review),reviewMethod:review.method,
    words:catalog.words.length,senses:new Set(rows.map(r=>r.correctSense)).size,questions:rows.length,
    matrix,paths,unresolvedPairs:pairs.length,qaSeconds:seconds(review.qaStarted,review.qaFinished),
    firstChoiceCorrect:rows.filter(r=>r.correctSense===r.choiceIds[0]).length,batches:progress
  };
  ensure(manifest.firstChoiceCorrect===900 && manifest.qaSeconds>=0,'选项分布或复核用时异常');
  const outputs=[
    [join(root,'packs','practice.v2.manifest.json'),json(manifest)],
    [join(root,'packs','practice.v2.json'),packText]
  ];
  // v2 is immutable. Check both destinations before publishing even the first file.
  for (const [path,text] of outputs) {
    if(existsSync(path)) ensure(read(path)===text,'已发布文件不一致，拒绝覆盖 '+path);
    else ensure(build,'缺少交付文件 '+path);
  }
  if(build) for (const [path,text] of outputs) if(!existsSync(path)) atomic(path,text);
  return {catalog,rows,manifest,reused};
}
