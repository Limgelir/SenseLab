import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { checkCatalog, checkData, readJson, tokens, modelTokens } from '../tools/catalog.mjs';
import { tokens as originalTokens, acceptable } from '../prototype/flow.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const file=name=>join(root,'data',name);
const fixtures=name=>file('fixtures/3.1/'+name+'.json');
const examples=(kind,bad=false)=>({
  source:kind+'.json',kind,rows:readJson(fixtures((bad?'invalid-':'')+kind))
});
const catalog=readJson(file('catalog/words.v1.json'));
const pack=readJson(file('packs/interest.v1.json'));
const practice=examples('practice');
const corpus=examples('corpus');
const [q]=practice.rows;
const dataset=(kind,...rows)=>({source:kind,kind,rows});
const check=(...items)=>checkData(catalog,items);
const codes=errors=>errors.map(e=>e.code);
const command=(...args)=>spawnSync(process.execPath,[join(root,'tools/check-catalog.mjs'),...args],
  {cwd:tmpdir(),encoding:'utf8',windowsHide:true,timeout:15000});

test('正式词表 20 批、各档 20 词、60 个不同原形与 120 个唯一义项',()=>{
  assert.deepEqual(checkCatalog(catalog),[]);
  const all=catalog.words;
  assert.equal(new Set(all.map(w=>w.wordId)).size,60);
  assert.equal(new Set(all.flatMap(w=>w.senses.map(s=>s.id))).size,120);
  for (const level of ['L1','L2','L3']) assert.equal(all.filter(w=>w.wordLevel===level).length,20);
  for (let n=1;n<=20;n++){
    const group=all.filter(w=>w.batch===String(n).padStart(2,'0'));
    assert.deepEqual(group.map(w=>w.wordLevel).sort(),['L1','L2','L3']);
    for (const w of group) assert.equal(w.senses.length,2);
  }
  const first=all.filter(w=>w.batch==='01').sort((a,b)=>a.wordLevel.localeCompare(b.wordLevel));
  assert.deepEqual(first.map(w=>[w.wordId,w.pdfPage]),[['interest',82],['issue',84],['assume',28]]);
  assert.equal(all.find(w=>w.wordId==='reference').entry,'refer');
});

test('排序和显示文案不决定身份，义项改名或两档互换会被识别',()=>{
  const c=structuredClone(catalog);
  const [first,second]=c.words;
  first.senses[0].label='感兴趣';
  first.senses.reverse();
  c.words.reverse();
  assert.deepEqual(checkCatalog(c),[]);
  [first.wordLevel,second.wordLevel]=[second.wordLevel,first.wordLevel];
  assert.deepEqual(codes(checkCatalog(c)),['MAPPING']);
  [first.wordLevel,second.wordLevel]=[second.wordLevel,first.wordLevel];
  first.senses[0].id='interest.renamed';
  assert.deepEqual(codes(checkCatalog(c)),['MAPPING']);
});

test('损坏的词表结构、版本、来源、重复 ID、跨词引用和空白说明都被拒绝',()=>{
  for (const item of [null,{},false,[],{words:null}, {...catalog,words:[null,3,{}]}])
    assert.ok(checkCatalog(item).length);
  for (const [change,expected] of [
    [c=>c.catalogVersion++, 'VERSION'],[c=>c.checkedOn='2026-02-30','DATE'],
    [c=>c.sources.sha256='none','SOURCE'],[c=>c.words.pop(),'SIZE'],
    [c=>c.words[1].wordId='interest','DUPLICATE'],[c=>c.words[1].wordLevel='L1','SLOT'],
    [c=>c.words[1].batch=1,'BATCH'],[c=>c.words[0].senses.pop(),'PAIR'],
    [c=>c.words[0].senses[1].id='interest.hobby','DUPLICATE'],
    [c=>c.words[0].senses[1].id='issue.topic','SENSE'],
    [c=>c.words[0].senses[1].label='兴趣','DUPLICATE'],
    [c=>c.words[0].senses[1].pattern='earn profit','PATTERN'],
    [c=>c.words[0].senses[1].pos='zzz','POS'],
    [c=>c.words[0].exclude=' ','TEXT'],[c=>delete c.words[0].levelReason,'MISSING']
  ]) {
    const c=structuredClone(catalog);change(c);
    assert.ok(codes(checkCatalog(c)).includes(expected),String(change));
  }
});

test('Q101 兼容原有两义和索引，六道题分词与离线原型一致',()=>{
  const labels=senses=>Object.fromEntries(senses.map(s=>[s.id,s.label]));
  assert.deepEqual(labels(catalog.words.find(w=>w.wordId==='interest').senses),labels(pack.senses));
  for (const original of pack.questions) {
    assert.deepEqual(tokens(original.sentence),originalTokens(original.sentence));
    const ex=practice.rows.find(r=>r.questionId===original.id);
    if (ex) for (const key of ['sentence','correctSense','cueIndices','targetIndex'])
      assert.deepEqual(ex[key],original[key]);
  }
  assert.equal(tokens(q.sentence)[3],'interest');
  assert.deepEqual(q.cueIndices.map(n=>tokens(q.sentence)[n]),['bank','loans']);
  assert.deepEqual(modelTokens(q.sentence,q.wordId,['the','on']),[
    {word:'bank',index:1},{word:'charges',index:2},{word:'student',index:5},{word:'loans',index:6}]);
});

test('参考线索可有三项，学生仍最多选两项，重复位置不能用',()=>{
  const guided=practice.rows[1];
  assert.equal(guided.cueIndices.length,3);
  assert.deepEqual(check(practice).errors,[]);
  for (const [cueIndices,ok] of [[[0,1,7],false],[[0,1],true],[[],true],[[7,7],false]])
    assert.equal(acceptable(pack,pack.questions[3],{chosenSense:guided.correctSense,cueIndices}),ok);
});

test('正例按各自用途计数，判定不依赖选项顺序或大小写',()=>{
  const r=check(practice,corpus);
  assert.deepEqual(r.errors,[]);
  assert.deepEqual(r.counts,{practice:3,train:1,validation:1,test:1});
  const row={...q,sentence:q.sentence.toUpperCase(),choiceIds:[...q.choiceIds].reverse(),cueWords:['BANK','LOANS']};
  assert.deepEqual(check(dataset('practice',row)).errors,[]);
});

test('8 条反例独立定位至记录与字段，错误码顺序可复核',()=>{
  const r=check(examples('practice',true),examples('corpus',true));
  assert.deepEqual(codes(r.errors),['TARGET','CUE_INDEX','LEVEL','SENSE','CHOICES','DUPLICATE',
    'SENSE','EXTRA','DUPLICATE','GROUP_LEAK']);
  assert.deepEqual(r.errors.map(e=>e.path),['[0].targetIndex','[1].cueIndices[2]','[2].questionLevel',
    '[3].correctSense','[3].choiceIds','[4].questionId','[0].correctSense','[1].questionLevel','[2].sentenceId','[2].groupId']);
  assert.equal(r.errors[0].id,'BAD-TARGET');
  assert.equal(r.errors[6].source,'corpus.json');
});

test('题目拒绝越界、非整数、目标本身、重复线索和合法位置上的错词',()=>{
  for (const [change,expected] of [
    [{targetIndex:4},'TARGET'],[{targetIndex:'3'},'TARGET'],[{targetIndex:-1},'TARGET'],
    [{cueIndices:[1,7]},'CUE_INDEX'],[{cueIndices:[1,3]},'CUE_INDEX'],
    [{cueIndices:[1,1]},'CUES'],[{cueIndices:[1,1.5]},'CUE_INDEX'],
    [{cueIndices:[1,5]},'CUE_WORD'],[{cueWords:['bank']},'CUE_WORD'],
    [{cueIndices:[]},'CUES'],[{cueIndices:null},'CUES']
  ]) assert.ok(codes(check(dataset('practice',{...q,...change})).errors).includes(expected));
});

test('题档和词档分离，禁用错误角色、提示、选项、语料字段和跨词标签',()=>{
  for (const [change,expected] of [
    [{questionLevel:'L1'},'LEVEL'],[{wordLevel:'L2'},'EXTRA'],[{batch:'02'},'BATCH'],
    [{wordId:'tea'},'WORD'],[{correctSense:'assume.accept'},'SENSE'],
    [{choiceIds:['interest.money','interest.money']},'CHOICES'],
    [{choiceIds:['interest.money','bank.shore']},'CHOICES'],[{roles:['guided']},'HINT'],
    [{roles:['other']},'ROLES'],[{roles:['start','start']},'ROLES'],[{hint:'泄露'},'HINT'],
    [{translation:' '},'TEXT'],[{purpose:'train'},'PURPOSE'],[{catalogVersion:3},'VERSION']
  ]) assert.ok(codes(check(dataset('practice',{...q,...change})).errors).includes(expected));
  for (const row of [{...q,purpose:'test'}, {...corpus.rows[0],hint:'提示'}, {...corpus.rows[0],cueIndices:[1]}])
    assert.ok(codes(check(dataset('corpus',row)).errors).includes('EXTRA'));
});

test('跨批文件共享句子与题目 ID，改变编号、大小写、标点或多加空格不能绕过排重',()=>{
  const hidden={...corpus.rows[0],wordId:q.wordId,targetIndex:3,correctSense:q.correctSense,
    sentence:'THE  Bank charges interest on student loans?!'};
  const mixed=check(practice,dataset('corpus',hidden));
  assert.deepEqual(mixed.errors.map(e=>e.path),['[0].sentence']);
  const dupe=check(practice,dataset('practice',{...q,sentence:'The bank pays interest on deposits.',cueIndices:[1,5],cueWords:['bank','deposits']}));
  assert.deepEqual(dupe.errors.map(e=>e.path),['[0].sentenceId','[0].questionId']);
});

test('同一句型组不能跨训练、验证、测试或练习用途',()=>{
  const base=corpus.rows[0];
  for(const r of [corpus.rows[1],corpus.rows[2],q]){
    const kind=r.purpose==='practice'?'practice':'corpus';
    const result=check(dataset('corpus',base),dataset(kind,{...r,groupId:base.groupId}));
    assert.deepEqual(codes(result.errors),['GROUP_LEAK']);
  }
});

test('空数组和损坏的记录不能通过，也不会使检查中止',()=>{
  for(const rows of [null,{},[],['a',null], [{...q,roles:null,choiceIds:3,cueWords:false,sentence:0}]]){
    assert.ok(check({kind:'practice',source:'damaged',rows}).errors.length);
  }
});

test('样例不能通过全量验收，独立核算每义题档和各份语料的缺口',()=>{
  const gaps=checkData(catalog,[practice,corpus],{complete:'all'}).errors;
  assert.equal(gaps.length,720);
  assert.ok(gaps.every(e=>e.code==='MISSING_QUOTA'));
  assert.match(gaps.find(e=>e.path==='interest.money.Q1').message,/1 条，需要 5/);
  assert.match(gaps.find(e=>e.path==='assume.suppose.train').message,/1 条，需要 30/);
});

// Cardinality probe only. Synthetic strings exist in memory and never enter the datasets.
test('用内存占位记录核算 6600 个名额，单格缺一、超一均会失败',()=>{
  const drills=dataset('practice'), examples=dataset('corpus');
  let i=0;
  for(const w of catalog.words) for (const s of w.senses) {
    for (const [bucket,n] of Object.entries({Q1:5,Q2:5,Q3:5,train:30,validation:5,test:5})){
      for(let j=0;j<n;j++) {
        const key='probe-'+(++i);
        const common={schemaVersion:1,catalogVersion:1,batch:w.batch,sentenceId:key,groupId:key,
          sentence:'Probe '+w.wordId+' number '+i,wordId:w.wordId,targetIndex:1,correctSense:s.id};
        if (bucket.startsWith('Q')) drills.rows.push({...q,...common,questionId:key,choiceIds:w.senses.map(a=>a.id),
          questionLevel:bucket,cueIndices:[0],cueWords:['Probe']});
        else examples.rows.push({...common,purpose:bucket});
      }
    }
  }
  const run=()=>checkData(catalog,[drills,examples],{complete:'all'});
  const full=run();
  assert.deepEqual(full.errors,[]);
  assert.deepEqual(full.counts,{practice:1800,train:3600,validation:600,test:600});
  for (const row of Object.values(full.matrix)) assert.deepEqual(row,{Q1:200,Q2:200,Q3:200});
  examples.rows.pop();
  drills.rows.push({...drills.rows[0],sentenceId:'overflow',questionId:'overflow',sentence:'Probe interest extra'});
  assert.deepEqual(codes(run().errors),['QUOTA','MISSING_QUOTA']);
});

test('命令行跨目录运行，支持按批次、题号和词查询，分级词表与 JSON 一致',()=>{
  const plain=command();
  assert.equal(plain.status,0,plain.stderr);
  assert.match(plain.stdout,/60 词 · 120 义 · 20 批/);
  const first=command('--batch','01').stdout;
  for(const target of ['L1  interest','L2  issue','L3  assume']) assert.ok(first.includes(target));
  assert.match(command('--word','reference').stdout,/114 页，查 refer/);
  assert.match(command('--question','Q101').stdout,/目标 3=interest · 依据 1=bank \/ 6=loans/);
  const guide=readFileSync(join(root,'docs','3.1-分级词表.md'),'utf8').replace(/\r\n/g,'\n');
  assert.equal(command('--guide').stdout.replace(/\r\n/g,'\n'),guide);
});

test('CLI 错误样例退出 1，路径、参数错误退出 2，JSON 报告能直接解析',()=>{
  const args=['--practice',fixtures('invalid-practice'),'--corpus',fixtures('invalid-corpus')];
  const prose=command(...args);
  assert.equal(prose.status,1);assert.match(prose.stderr,/BAD-TARGET/);
  const result=command(...args,'--json');
  assert.equal(result.status,1);assert.equal(JSON.parse(result.stdout).errors.length,10);
  assert.equal(command('--complete','all').status,1);
  assert.equal(command('--catalog',fixtures('does-not-exist')).status,2);
  assert.equal(command('--word','unknown').status,2);
  assert.equal(command('--wrong-argument').status,2);
});

test('UTF-8 BOM 和中文空格路径可读，实际修改副本后失败，恢复后重新通过',()=>{
  const dir=mkdtempSync(join(tmpdir(),'senselab-check-'));
  const path=join(dir,'验收 副本.json');
  try {
    const copy=structuredClone(practice.rows);
    const run=()=>command('--practice',path);
    writeFileSync(path,'\uFEFF'+JSON.stringify(copy));
    assert.equal(run().status,0);
    copy[0].targetIndex=4;
    writeFileSync(path,JSON.stringify(copy));
    const bad=run();
    assert.equal(bad.status,1);
    assert.match(bad.stderr,/\[0\]\.targetIndex \(Q101\)/);
    writeFileSync(path,'[');
    assert.equal(run().status,2);
    writeFileSync(path,JSON.stringify(practice.rows));
    assert.equal(run().status,0);
  } finally { unlinkSync(path); rmdirSync(dir); }
});
