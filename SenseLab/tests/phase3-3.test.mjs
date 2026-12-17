import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { batches, readJson, tokens } from '../tools/catalog.mjs';
import { digest, json } from '../tools/practice-core.mjs';
import { baseline, parseBatch, normalize, screen, seed, splitGroups, verifySplit, hash } from '../tools/corpus-core.mjs';
import { trainingData, lock, location } from '../tools/corpus-access.mjs';
import { evaluationData } from '../tools/corpus-evaluation.mjs';
import { check, build, restore, examples, sample } from '../tools/corpus-release.mjs';

const root=fileURLToPath(new URL('../data/',import.meta.url));
const cli=fileURLToPath(new URL('../tools/corpus.mjs',import.meta.url));
const dir='batches/corpus',file=b=>dir+'/author/'+b+'.txt';
const raw=(root,path)=>readFileSync(join(root,path),'utf8');
const run=(...args)=>spawnSync(process.execPath,[cli,...args],{windowsHide:true,encoding:'utf8',cwd:tmpdir(),timeout:30000});
const base=baseline(root),checked=check(root);
const pilot=raw(root,file('01')),groups=parseBatch(base.catalog,'01',pilot);
const split=()=>splitGroups(groups);
const pair=(left,right)=>screen([],[{sentenceId:'a',batch:'02',sentence:left},{sentenceId:'b',batch:'19',sentence:right}]);
function demo(t,copy=true) {
  const tmp=mkdtempDisposableSync(join(tmpdir(),'SenseLab 语料 '));
  t.after(()=>tmp.remove());
  if(copy)for(const path of ['catalog','packs','fixtures/3.1','batches/practice/reviews.v2.json',dir])
    cpSync(join(root,path),join(tmp.path,path),{recursive:true,filter:p=>!p.endsWith('.cache')});
  return tmp.path;
}

test('01 批按 6 个义项先组成 48 组，词表及原形索引一致',()=>{
  assert.equal(groups.length,48);
  assert.equal(new Set(groups.map(g=>g.sense)).size,6);
  for(const g of groups){
    assert.equal(g.items.length,5);
    for(const r of g.items){
      assert.equal(tokens(r.sentence)[r.targetIndex].toLowerCase(),r.wordId);
      assert.ok(!Object.hasOwn(r,'purpose'));
    }
  }
  assert.deepEqual(verifySplit(base,split(),'01').counts,{practice:1800,train:180,validation:30,test:30});
});

test('候选拒绝跨批义项、缺句、重复主题、缺目标词和重复原形',()=>{
  const {sense,topic,items}=groups[0];
  const invalid=s=>parseBatch(base.catalog,'01',s);
  assert.throws(()=>invalid(pilot.replace('@'+sense,'@book.volume')),/义项/);
  assert.throws(()=>invalid(pilot.replace(items[0].sentence,'')),/5 个/);
  assert.throws(()=>invalid(pilot.replace('#'+groups[1].topic,'#'+topic)),/重复组/);
  assert.throws(()=>invalid(pilot.replace(items[0].sentence,'These words are missing.')),/原形/);
  assert.throws(()=>invalid(pilot.replace(items[0].sentence,'Interest grows when interest rises.')),/原形/);
});

test('同种子改变组的输入顺序仍逐字相同，换种子会改变分组分配',()=>{
  assert.equal(checked.manifest.seed,seed);
  assert.equal(hash(splitGroups(groups.toReversed())),hash(split()));
  assert.notEqual(hash(splitGroups(groups,'different')),hash(split()));
  assert.throws(()=>splitGroups(groups.slice(1)),/语境组/);
});

test('跨批复制、大小写和尾标点、旧例句均不能绕过排重',()=>{
  const line=base.practice[0].sentence;
  assert.equal(pair(line,'  '+line.replace(/[.!?]$/,'?').toUpperCase()+'  ')[0].reason,'EXACT');
  assert.equal(screen([{questionId:'old',sentence:line}],[{sentenceId:'new',sentence:line}])[0].reason,'EXACT');
  assert.equal(base.excluded.length,1980);
  const known=new Set(base.excluded.map(r=>normalize(r.sentence)));
  for(const q of base.practice)assert.ok(known.has(normalize(q.sentence)));
  for(const list of Object.values(readJson(join(root,dir,'exposed.v1.json'))))
    for(const sentence of list)assert.ok(known.has(normalize(sentence)));
  assert.ok(base.excluded.filter(r=>r.sources.includes('interest.v1')).length===6);
});

test('同模板换人名、地点、日期或金额一律标记，意思明显不同的句子放行',()=>{
  for(const [a,b] of [
    ['Mia placed the book outside.','Jo placed the book outside.'],
    ['Our train leaves London early.','Our train leaves Paris early.'],
    ['Please book seats on Monday.','Please book seats on Friday.'],
    ['She paid five dollars for lunch.','She paid twenty three euros for lunch.'],
    ['Mia paid 20 dollars on June 1.','Jo paid 200 dollars on March 12.']
  ])assert.equal(pair(a,b)[0].reason,'TEMPLATE');
  assert.deepEqual(pair('The child loves reading.','Tomorrow a new store opens.'),[]);
});

test('局部改词、整句包含、连续五词与换序近似均可定位',()=>{
  for(const [a,b,expected] of [
    ['The new office opens today.','The small office opens today.','EDIT'],
    ['New shops sell books.','Most new shops sell books on weekends.','CONTAINS'],
    ['Many readers keep old books at home in large boxes.','Friends sometimes keep old books at home for winter.','PHRASE'],
    ['Students read books and teachers write essays.','Teachers write essays and students read books.','OVERLAP']
  ])assert.deepEqual(pair(a,b),[{pair:['a','b'],reason:expected}]);
});

test('练习、训练、验证、测试之间强制检查 ID、组号、句子和用途',()=>{
  const bad=(mutate,re)=>{const p=split();mutate(p);assert.throws(()=>verifySplit(base,p,'01'),re);};
  bad(p=>p.test[0].sentenceId=base.practice[0].sentenceId,/DUPLICATE/);
  bad(p=>p.validation[0].groupId=p.train[0].groupId,/GROUP_LEAK/);
  bad(p=>p.test[0].sentence=p.train[0].sentence,/DUPLICATE/);
  bad(p=>p.train[0].purpose='validation',/GROUP_LEAK|用途/);
  bad(p=>p.test.pop(),/分组不完整|缺额/);
});

test('独立统计 960 个完整组、4,800 个唯一 ID，每义六组训练一组验证一组测试',()=>{
  const list=readJson(join(location(root),'groups.json'));
  const ids=new Set(base.practice.map(r=>r.sentenceId)),sets=new Set(base.practice.map(r=>r.groupId));
  assert.equal(list.length,960);
  for(const g of list){
    assert.equal(g.count,5);
    assert.equal(g.sentenceIds.length,5);
    assert.ok(!sets.has(g.groupId));sets.add(g.groupId);
    for(const id of g.sentenceIds){assert.ok(!ids.has(id));ids.add(id);}
    assert.ok(!Object.hasOwn(g,'sentence'));
  }
  assert.equal(ids.size,6600);
  const perSense=Map.groupBy(list,g=>g.sense);
  assert.equal(perSense.size,120);
  for(const w of base.catalog.words)for(const {id} of w.senses){
    const byPurpose=Map.groupBy(perSense.get(id),g=>g.purpose);
    assert.deepEqual(['train','validation','test'].map(p=>byPurpose.get(p).length),[6,1,1]);
  }
});

test('20 批各 240 句，修订摘要能回查，抽查只展示开放用途',()=>{
  const {audit,review}=checked;
  assert.equal(audit.batches.length,20);
  assert.equal(audit.changes,151);
  assert.equal(audit.changedIds,148);
  assert.equal(audit.remaining,0);
  assert.deepEqual(audit.unresolved,[]);
  for(const [i,p] of audit.batches.entries()){
    const r=review.batches[i];
    assert.equal(p.batch,batches[i]);
    assert.deepEqual([p.target,p.accepted,p.pending,p.groups],[240,240,0,48]);
    assert.deepEqual(p.counts,{train:180,validation:30,test:30});
    assert.equal(p.sourceSha256,r.sourceSha256);
    assert.equal(p.outputSha256,r.outputSha256);
    assert.ok(p.seconds>0);
    for(const c of examples(checked,p.batch)){
      assert.ok(['train','validation'].includes(c.purpose));
      assert.ok(r.changes.some(v=>v.retired===c.before && v.finalSha256===digest(c.after)));
    }
  }
  assert.ok(examples(checked,'19').length>0);
});

test('抽读后修订只触及开放材料，分组与封存测试摘要保持原值',()=>{
  const {openReview}=checked.audit;
  const visible=new Set(Object.values(checked.open).flat().map(r=>r.sentenceId));
  assert.equal(openReview.edits.length,10);
  for(const {batch,sentenceId} of openReview.edits){
    assert.ok(visible.has(sentenceId));
    assert.ok(checked.review.batches.find(r=>r.batch===batch).changes.some(c=>c.sentenceId===sentenceId));
  }
  assert.equal(checked.manifest.files['groups.json'],openReview.previousGroupsSha256);
  assert.equal(checked.manifest.files['sealed/test.json'],openReview.previousTestSha256);
});

test('训练只需要训练和验证文件，缺少测试、候选、题库也能运行',t=>{
  const tmp=demo(t,false);
  for(const p of ['catalog/words.v1.json',dir+'/lock.v1.json','corpus/v1/manifest.json','corpus/v1/train.json','corpus/v1/validation.json'])
    cpSync(join(root,p),join(tmp,p));
  const result=trainingData(tmp);
  assert.deepEqual(Object.keys(result),['train','validation']);
  assert.equal(result.train.length,3600);
  assert.equal(result.validation.length,600);
  assert.ok(!existsSync(join(location(tmp),'sealed')));
  writeFileSync(join(location(tmp),'train.json'),'[]');
  assert.throws(()=>trainingData(tmp),/摘要/);
});

test('20 批可盲审 240 条开放样本，每义训练和验证各一条，答案独立显示',()=>{
  const ids=new Set(),seen=new Set();
  for(const batch of batches){
    const quiz=sample(checked,batch),answers=sample(checked,batch,true);
    assert.equal(quiz.length,12);
    for(const [i,q] of quiz.entries()){
      const {label,sense,purpose,id,...prompt}=answers[i];
      assert.deepEqual(Object.keys(q),['number','word','sentence']);
      assert.deepEqual(q,prompt);
      assert.ok(label && ['train','validation'].includes(purpose));
      ids.add(id);seen.add(purpose+'/'+sense);
    }
  }
  assert.equal(ids.size,240);
  assert.equal(seen.size,240);
  assert.ok(!run('--sample','01').stdout.includes('C-'));
  assert.ok(run('--answers','01').stdout.includes('C-'));
});

test('未锁定模型、语料版本或参数摘要不一致时评估入口拒绝读取',t=>{
  const tmp=demo(t);
  assert.throws(()=>evaluationData(tmp),/尚未锁定/);
  const dir=join(tmp,'models/v1');
  mkdirSync(dir,{recursive:true});
  const freeze=join(dir,'freeze.json');
  writeFileSync(freeze,json({version:1,corpusSha256:'wrong'}));
  assert.throws(()=>evaluationData(tmp),/版本/);
  cpSync(join(location(root),'manifest.json'),join(location(tmp),'manifest.json'));
  writeFileSync(freeze,json({version:1,corpusSha256:lock(tmp).manifestSha256,modelSha256:'wrong'}));
  writeFileSync(join(dir,'model.json'),'{}');
  assert.throws(()=>evaluationData(tmp),/摘要/);
});

test('评估入口用全虚构文件验证成功路径，替换阈值后立即失效',t=>{
  const tmp=demo(t,false);
  const path=join(tmp,'models/v1');
  mkdirSync(path,{recursive:true});
  mkdirSync(join(tmp,dir),{recursive:true});
  mkdirSync(join(location(tmp),'sealed'),{recursive:true});
  cpSync(join(root,'catalog/words.v1.json'),join(tmp,'catalog/words.v1.json'));
  const mock=Array.from({length:600},(_,i)=>({purpose:'test',sentenceId:'mock-'+i}));
  const manifest={...checked.manifest,files:{'sealed/test.json':hash(mock)}};
  const frozen={...lock(root),manifestSha256:hash(manifest)};
  writeFileSync(join(tmp,dir,'lock.v1.json'),json(frozen));
  writeFileSync(join(location(tmp),'manifest.json'),json(manifest));
  writeFileSync(join(location(tmp),'sealed/test.json'),json(mock));
  const model={dummy:true},settings={seed:42,tokenizer:'demo',stopWords:[],thresholds:{dummy:0.5}};
  writeFileSync(join(path,'freeze.json'),json({version:1,corpusSha256:frozen.manifestSha256,
    modelSha256:hash(model),settingsSha256:hash(settings)}));
  writeFileSync(join(path,'model.json'),json(model));
  writeFileSync(join(path,'settings.json'),json(settings));
  assert.deepEqual(evaluationData(tmp).rows,mock);
  writeFileSync(join(path,'settings.json'),json({...settings,thresholds:{dummy:0.9}}));
  assert.throws(()=>evaluationData(tmp),/摘要/);
});

test('CLI 可从其他目录核对一词和摘要，拒绝未知单词与路径参数',()=>{
  const check=run('--check');
  assert.equal(check.status,0,check.stderr);
  assert.equal(JSON.parse(check.stdout).testSha256,checked.manifest.files['sealed/test.json']);
  for(const k of ['sentence','sentenceId','correctSense'])assert.ok(!check.stdout.includes('"'+k+'"'));
  assert.deepEqual(JSON.parse(run('--word','interest').stdout),checked.byWord.interest);
  for(const args of [['--word','unknown'],['--review','../01'],['--restore','../01'],['--check','extra']])
    assert.equal(run(...args).status,1);
});

test('第七批中断后恢复，重跑只复用合格批次，损坏一份缓存只重建该批',t=>{
  const tmp=demo(t),cache=join(tmp,dir,'.cache');
  assert.throws(()=>build(tmp,{onBatch:r=>{if(r.batch==='07')throw Error('中断');}}),/中断/);
  assert.equal(readdirSync(cache).length,7);
  assert.ok(!existsSync(location(tmp)));
  const a=build(tmp);
  assert.equal(a.publish,true);
  assert.deepEqual(a.reused,batches.slice(0,7));
  assert.deepEqual(a.rebuilt,batches.slice(7));
  const b=build(tmp);
  assert.deepEqual(b.reused,batches);
  assert.equal(b.publish,false);
  assert.deepEqual(a.counts,b.counts);
  writeFileSync(join(cache,'05.json'),'{');
  assert.deepEqual(build(tmp).rebuilt,['05']);
  for(const path of ['packs/interest.v1.json','packs/practice.v2.json','corpus/v1/manifest.json'])
    assert.equal(digest(raw(tmp,path)),digest(raw(root,path)));
});

test('临时副本丢一条只补一条，保留所有稳定 ID，候选被额外编辑时拒绝覆盖',t=>{
  const tmp=demo(t),path=join(tmp,file('01'));
  const cacheOne=()=>build(tmp,{onBatch:()=>{throw Error('暂停');}});
  assert.throws(cacheOne,/暂停/);
  const before=raw(tmp,file('01'));
  writeFileSync(path,before.replace(groups[0].items[1].sentence+'\n',''));
  assert.throws(()=>build(tmp),/候选摘要/);
  assert.ok(!existsSync(location(tmp)));
  assert.deepEqual(restore(tmp,'01'),{batch:'01',restored:1});
  assert.equal(raw(tmp,file('01')),before);
  assert.deepEqual(restore(tmp,'01'),{batch:'01',restored:0});
  assert.equal(hash(parseBatch(base.catalog,'01',raw(tmp,file('01')))),hash(groups));
  writeFileSync(path,before+'New content.\n');
  assert.throws(()=>restore(tmp,'01'),/保留现场/);
  assert.equal(raw(tmp,file('01')),before+'New content.\n');
  assert.throws(()=>restore(tmp,'02'),/备份/);
});

test('冻结后替换测试字节、版本或复核结果即失败，构建不得覆盖受损发布',t=>{
  const tmp=demo(t);
  for(const path of ['manifest.json','train.json','validation.json','groups.json','excluded.json','audit.json'])
    cpSync(join(location(root),path),join(location(tmp),path));
  mkdirSync(join(location(tmp),'sealed'));
  const file=join(location(tmp),'sealed/test.json');
  writeFileSync(file,'damaged');
  assert.throws(()=>check(tmp),/摘要/);
  assert.throws(()=>build(tmp),/摘要/);
  assert.equal(readFileSync(file,'utf8'),'damaged');
  writeFileSync(join(location(tmp),'manifest.json'),'{}');
  assert.throws(()=>check(tmp),/摘要/);
  const r=structuredClone(checked.review);r.batches[0].decision='pending';
  writeFileSync(join(tmp,dir,'reviews.v1.json'),json(r));
  assert.throws(()=>build(tmp),/复核/);
});

test('旧练习或排重来源变更时必须重新复核',t=>{
  const tmp=demo(t);
  const extras=join(tmp,dir,'exposed.v1.json');
  writeFileSync(extras,json({future:['A new example appears.']}));
  assert.notEqual(baseline(tmp).inputs.excluded,checked.manifest.inputs.excluded);
  assert.throws(()=>build(tmp),/冻结摘要/);
  assert.ok(!existsSync(location(tmp)));
  writeFileSync(join(tmp,'packs/practice.v2.json'),'[]');
  assert.throws(()=>baseline(tmp),/练习/);
});
