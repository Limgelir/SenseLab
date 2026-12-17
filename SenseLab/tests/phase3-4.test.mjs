import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cpSync,existsSync,mkdtempDisposableSync,readFileSync,writeFileSync } from 'node:fs';
import { readJson } from '../tools/catalog.mjs';
import { digest,json } from '../tools/practice-core.mjs';
import { trainingData } from '../tools/corpus-access.mjs';
import { createPredictor,practiceFeedback } from '../tools/model-core.mjs';
import { defaults,fit,calibrate,summarize } from '../tools/model-training.mjs';
import { dataRoot as root,loadModel,sha,prepareModel } from '../tools/model-release.mjs';
import { makeCases } from '../tools/model-cases.mjs';
import { evaluate,metrics,verifyResult } from '../tools/model-evaluation.mjs';
import { checkSamples } from '../tools/ocr-samples.mjs';
import { prepare } from '../tools/prepare.mjs';
import { renderLab } from '../tools/build-model-lab.mjs';

const data=path=>readJson(join(root,path));
const {train,validation}=trainingData(root);
const release=loadModel(root),{model,settings,training,freeze}=release;
const catalog=data('catalog/words.v1.json'),questions=data('packs/practice.v2.json');
const predict=createPredictor(model,settings);
const result=verifyResult(root),report=result.report;
const vectors=data('fixtures/3.4/swift-cases.v1.json');
const config=defaults(catalog,settings.seed);
const command=(file,...args)=>spawnSync(process.execPath,[join(root,'../tools',file+'.mjs'),...args],
  {cwd:tmpdir(),encoding:'utf8',windowsHide:true,timeout:30000});
function copy(t,paths){
  const dir=mkdtempDisposableSync(join(tmpdir(),'SenseLab 模型 '));
  t.after(()=>dir.remove());
  for(const path of paths)cpSync(join(root,path),join(dir.path,path),{recursive:true,filter:s=>!s.endsWith('.cache')});
  return dir.path;
}
const inputs=['catalog','corpus/v1/manifest.json','corpus/v1/train.json','corpus/v1/validation.json',
  'batches/corpus/lock.v1.json','models/lock.v1.json'];
const changes=(file,modify)=>{const contents=readJson(file);modify(contents);writeFileSync(file,json(contents));};

test('每个词的先验、两个分母、全词表及所有加一平滑权重可由训练集独立复算',()=>{
  assert.equal(model.alpha,1);assert.equal(Object.keys(model.words).length,60);
  let features=0;
  for(const entry of catalog.words){
    const m=model.words[entry.wordId];
    assert.deepEqual(m.senses,entry.senses.map(s=>s.id));
    assert.deepEqual(m.documents,[30,30]);assert.ok(m.logPrior.every(v=>Math.abs(v-Math.log(.5))<1e-12));
    const counts=new Map(),totals=[0,0];
    for(const row of train.filter(r=>r.wordId===entry.wordId)){
      const sense=m.senses.indexOf(row.correctSense);
      const terms=row.sentence.toLowerCase().match(/[a-z]+/g);
      for(const [i,w] of terms.entries()){
        if(i===row.targetIndex||settings.stopWords.includes(w))continue;
        const pos=i-row.targetIndex;
        for(const key of Math.abs(pos)>2?[w]:[w,pos+'|'+w]){
          if(!counts.has(key))counts.set(key,[0,0]);
          counts.get(key)[sense]++;totals[sense]++;
        }
      }
    }
    assert.deepEqual(m.totals,totals);
    assert.deepEqual(Object.keys(m.weights),[...counts.keys()].sort());
    for(const [key,amounts] of counts)for(const k of [0,1])
      assert.ok(Math.abs(Math.log((amounts[k]+1)/(totals[k]+counts.size))-m.weights[key][k])<1e-12);
    features+=counts.size;
  }
  assert.equal(features,21222);
});

test('打乱训练行不改变模型，不允许用验证行、少一条或错误目标位置拟合',()=>{
  assert.equal(sha(fit(catalog,train.toReversed(),settings)),freeze.modelSha256);
  assert.throws(()=>fit(catalog,train.slice(1),settings),/数量/);
  for(const edit of [{purpose:'validation'},{purpose:'test'},{targetIndex:-1},{correctSense:'bad'}])
    assert.throws(()=>fit(catalog,[{...train[0],...edit},...train.slice(1)],settings),/非训练行/);
});

test('实际分组训练集六折对照涵盖全部训练行，阈值选择只接受验证行',()=>{
  assert.deepEqual(training.cv.map(r=>[r.radius,r.total,r.correct]),[[0,3600,2163],[2,3600,2586]]);
  assert.throws(()=>calibrate(model,config,validation.slice(1)),/验证集/);
  assert.throws(()=>calibrate(model,config,[train[0],...validation.slice(1)]),/验证集/);
  const {selection}=calibrate(model,config,validation);
  assert.equal(sha(selection),sha(training.selection));
  const allowed=selection.grid.filter(r=>r.answered>=504);
  assert.equal(selection.grid.length,37);
  assert.equal(selection.best.accuracy,Math.max(...allowed.map(r=>r.accuracy)));
  assert.deepEqual(settings.thresholds,{margin:0.4,structure:1});
});

test('每词提示开关只由验证表现控制，45 词开启，15 词关闭',()=>{
  for(const [w,m] of Object.entries(training.selection.byWord))
    assert.equal(settings.practiceHints[w],m.answered>=6 && m.accuracy>=.8);
  assert.equal(Object.values(settings.practiceHints).filter(Boolean).length,45);
  assert.equal(settings.practiceHints.interest,false);
});

test('干净目录没有封存集、试题成品、评估或编写稿也能重建，再次训练逐字节一致',t=>{
  const tmp=copy(t,[...inputs,'packs/interest.v1.json','batches/practice','samples',
    'fixtures/3.4/edges.json','fixtures/3.4/development.json']);
  assert.ok(!existsSync(join(tmp,'corpus/v1/sealed')));
  const first=prepare(tmp,true),second=prepare(tmp,false);
  assert.equal(first.created,true);assert.equal(second.created,false);
  assert.equal(first.freezeSha256,sha(freeze));assert.equal(first.freezeSha256,second.freezeSha256);
  assert.equal(first.swiftCases,197);
  for(const path of ['packs/practice.v2.json','models/v1/model.json','models/v1/settings.json','models/v1/freeze.json',
    'models/v1/training.json','fixtures/3.4/swift-cases.v1.json'])
    assert.equal(digest(readFileSync(join(tmp,path))),digest(readFileSync(join(root,path))));
});

test('模型、设置、训练元信息和冻结清单被更改后均不能加载',t=>{
  for(const file of ['model.json','settings.json','training.json','freeze.json']){
    const tmp=copy(t,['models','batches/corpus/lock.v1.json']);
    changes(join(tmp,'models/v1',file),x=>{x.version=42});
    assert.throws(()=>loadModel(tmp),/摘要|锁定/);
  }
});

test('旧权重有改动时重建不会覆盖，训练源有改动时停止发布',t=>{
  const tmp=copy(t,[...inputs,'models/v1']);
  const file=join(tmp,'models/v1/model.json');
  writeFileSync(file,'{}');
  assert.throws(()=>prepareModel(tmp,true),/摘要/);
  assert.equal(readFileSync(file,'utf8'),'{}');
  writeFileSync(join(tmp,'corpus/v1/validation.json'),'[]');
  assert.throws(()=>prepareModel(tmp,true),/摘要/);
});

test('同词两义、大小写标点、原始位置和语法干扰均按实际上下文推断',()=>{
  const a=predict('My cousins showed INTEREST in jazz music!','Interest');
  assert.equal(a.sense,'interest.hobby');assert.deepEqual(a.cues.map(c=>c.index),[4,6]);
  const b=predict('The bank charged interest on the loan yesterday.','interest');
  assert.equal(b.sense,'interest.money');assert.deepEqual(b.cues.map(c=>c.index),[4,1]);
  assert.equal(predict('The bank showed interest in art.','interest').sense,'interest.hobby');
  assert.deepEqual(predict('MY cousins   showed interest in jazz  music.','INTEREST'),a);
});

test('拒绝未收录、错位、重复目标、未知线索、纯功能词和已知第三义，拒答不暴露猜测',()=>{
  for(const r of vectors.rows.filter(r=>r.kind==='guard'||r.kind==='fragment')){
    const p=predict(r.input.sentence,r.input.word);
    assert.equal(p.reason,r.expected.reason);assert.equal(p.status,'abstain');
    assert.equal(p.sense,null);assert.deepEqual(p.cues,[]);
  }
  for(const word of ['constructor','__proto__','toString',''])assert.equal(predict(word,word).reason,'unsupported');
});

test('恰好达到门槛才判断，平局拒答，方向和并列线索按原位置排序',()=>{
  const row={senses:['a','b'],logPrior:[-.7,-.7],weights:{red:[-1,-1.5],blue:[-2,-1.5]}};
  const fake={words:{term:row}};
  const cfg={...settings,thresholds:{margin:.5,structure:1}};
  const f=createPredictor(fake,cfg);
  assert.equal(f('Red term','term').sense,'a');
  assert.equal(f('Blue term','term').sense,'b');
  assert.equal(f('red term blue','term').reason,'low-margin');
  assert.deepEqual(f('Red red term red blue','term').cues.map(c=>c.index),[0,1]);
  assert.equal(createPredictor(fake,{...cfg,thresholds:{margin:.51,structure:1}})('Red term','term').sense,null);
});

test('197 条 Swift 对照覆盖两义、拒答和所有保留的开发失败样本',()=>{
  assert.equal(sha(makeCases(root,release)),sha(vectors));
  const groups=Object.groupBy(vectors.rows,r=>r.kind);
  assert.deepEqual([groups.sense.length,groups.fragment.length,groups.challenge.length,groups.guard.length],[120,60,4,13]);
  assert.equal(new Set(groups.sense.map(r=>r.gold)).size,120);
  assert.equal(new Set(groups.fragment.map(r=>r.input.word)).size,60);
  assert.equal(groups.challenge.filter(r=>r.expected.status==='abstain').length,3);
  assert.equal(groups.challenge.filter(r=>r.expected.sense && r.gold!==r.expected.sense).length,1);
  assert.ok(vectors.rows.every(r=>Object.keys(r.input).sort().join()==='sentence,word'));
  assert.equal(vectors.tolerance,0.000001);
});

test('只读参数的另一种算分写法能还原对照分差，全部线索来自胜出方向且最多两个',()=>{
  for(const r of vectors.rows){
    const {sentence,word}=r.input,p=predict(sentence,word);
    assert.deepEqual(p,r.expected);
    if(p.gap===null)continue;
    const w=model.words[word],parts=sentence.match(/[a-z]+/gi).map(s=>s.toLowerCase());
    const at=parts.indexOf(word);
    let gap=w.logPrior[0]-w.logPrior[1];
    const signs=parts.map((s,i)=>{
      const diff=([a,b]=[0,0])=>a-b;
      const v=diff(w.weights[s])+diff(w.weights[(i-at)+'|'+s]);
      gap+=v;return v;
    });
    assert.ok(Math.abs(gap-p.gap)<vectors.tolerance);
    if(p.sense!==null){
      assert.ok(p.cues.length>0&&p.cues.length<=2);
      for(const c of p.cues){
        assert.equal(c.word.toLowerCase(),parts[c.index]);
        assert.ok(c.delta*p.gap>0);assert.ok(Math.abs(signs[c.index]-c.delta)<1e-9);
        assert.notEqual(c.index,at);
      }
    }
  }
});

test('题号、词档、分组、线索、学生选项和标签均不进入模型',()=>{
  const q=questions[0];
  const infer=r=>predict(r.sentence,r.wordId);
  const altered={...q,correctSense:'garbage',choiceIds:[],selected:'x',groupId:0,questionId:null,wordLevel:'L3',cueIndices:[]};
  assert.equal(predict.length,2);
  assert.deepEqual(infer(altered),infer(q));
  assert.equal(predict(altered,'interest').reason,'missing-target');
});

test('误判的真实练习仍按标准答案评分，错误提示被隐藏，未作答不提前揭晓',()=>{
  const q=questions.find(q=>q.questionId==='P-b14a7d35734ef3b3');
  const p=predict(q.sentence,q.wordId);
  assert.equal(p.sense,'assume.accept');assert.equal(q.correctSense,'assume.suppose');
  const check=choice=>practiceFeedback(q,'built-in',q.sentence,q.wordId,q.targetIndex,choice,p,settings);
  assert.deepEqual(check(q.correctSense),{formal:true,answer:q.correctSense,correct:true,hint:null});
  assert.equal(check(p.sense).correct,false);
  assert.deepEqual(check(null),{formal:true,answer:null,correct:null,hint:null});
});

test('1,800 道题双选项回放，允许提示的场合须与审核答案一致',()=>{
  let shown=0,hidden=0;
  for(const q of questions){
    const p=predict(q.sentence,q.wordId);
    for(const choice of q.choiceIds){
      const a=practiceFeedback(q,'built-in',q.sentence,q.wordId,q.targetIndex,choice,p,settings);
      assert.equal(a.correct,choice===q.correctSense);
      assert.equal(a.answer,q.correctSense);
      if(a.hint){assert.ok(settings.practiceHints[q.wordId]);assert.equal(a.hint.sense,q.correctSense);shown++}
      else hidden++;
    }
  }
  assert.ok(shown>0&&hidden>0&&shown+hidden===3600);
});

test('样图匹配允许大小写、空白和尾标点，改实词、索引、来源或目标后不计分',()=>{
  const q=questions.find(r=>r.questionId==='P-0aee4ed6a0485e97');
  const mark=(s,w='interest',i=3,source='built-in')=>practiceFeedback(q,source,s,w,i,q.correctSense,predict(s,w),settings);
  const a=mark(' THE  bank charges interest on student loans? ');
  assert.ok(a.formal&&a.correct);assert.equal(a.hint,null);
  for(const r of [mark(q.sentence.replace('student','car')),mark(q.sentence,'bank',1),mark(q.sentence,'interest',4),
    mark(q.sentence,'interest',3,'paste'),mark(q.sentence,'interest',3,'photo')]){
    assert.equal(r.formal,false);assert.equal(r.correct,null);assert.equal(r.answer,null);
  }
});

test('三张 PNG 逐像素验证，正文同位置，空白图无文字，损坏文件拒收',t=>{
  const [clear,low,blank]=checkSamples(root);
  assert.equal(clear.min,31);assert.equal(low.min,218);
  assert.deepEqual(clear.box,low.box);assert.equal(blank.ink,0);assert.equal(blank.box,null);
  const tmp=copy(t,['packs','samples']);
  writeFileSync(join(tmp,'samples/blank.png'),'invalid');
  assert.throws(()=>checkSamples(tmp),/摘要/);
});

test('600 句独立评估已落盘，不允许覆盖首轮结果，开发输入无重复',()=>{
  assert.throws(()=>evaluate(root,'run'),/初次评估已保存/);
  const lock=data('models/lock.v1.json'),p=data('evaluation/plan.v1.json'),r=data('evaluation/lock.v1.json');
  assert.ok(Date.parse(lock.lockedAt)<Date.parse(p.registeredAt)&&Date.parse(p.registeredAt)<Date.parse(r.completedAt));
  assert.equal(result.summary.developmentOverlap,0);
  assert.equal(p.casesSha256,sha(vectors));assert.equal(p.freezeSha256,sha(freeze));
  assert.equal(result.summary.testSha256,data('corpus/v1/manifest.json').files['sealed/test.json']);
  assert.equal(r.receiptSha256,sha(result.summary));
});

test('从 600 个逐句预测独立重算三项数字与固定第一义基线，拒答不计对',()=>{
  const rows=data('evaluation/v1/predictions.json'),m=report.overall;
  assert.equal(new Set(rows.map(r=>r.sentenceId)).size,600);
  const first=Object.fromEntries(catalog.words.map(w=>[w.wordId,w.senses[0].id]));
  const answered=rows.filter(r=>r.predicted!==null);
  const correct=answered.filter(r=>r.predicted===r.gold).length;
  assert.equal(rows.filter(r=>first[r.wordId]===r.gold).length,300);
  assert.deepEqual([answered.length,correct,answered.length-correct,rows.length-answered.length],[485,437,48,115]);
  assert.equal(m.gain,137);assert.equal(m.baseline,300);
  assert.ok(Math.abs(m.accuracy-437/485)<1e-10);
  assert.ok(Math.abs(m.coverage-485/600)<1e-10);
  assert.ok(Math.abs(m.overall-437/600)<1e-10);
  assert.deepEqual(report.passed,{coverage:true,accuracy:true,beatsBaseline:true});
  assert.equal(summarize([{first:'a',gold:'b',predicted:null}]).accuracy,null);
});

test('60 个词、三档及整体的分子分母守恒，缺行与重复句 ID 均报错',()=>{
  const rows=data('evaluation/v1/predictions.json');
  for(const [items,count,size] of [[report.byWord,60,10],[report.byLevel,3,200]]){
    assert.equal(Object.keys(items).length,count);
    for(const r of Object.values(items)){
      assert.equal(r.total,size);assert.equal(r.correct+r.wrong+r.refused,size);
      assert.equal(r.answered,r.correct+r.wrong);assert.equal(r.baseline,size/2);
    }
    for(const k of ['total','correct','wrong','refused','answered','baseline'])
      assert.equal(Object.values(items).reduce((n,v)=>n+v[k],0),report.overall[k]);
  }
  assert.equal(report.byLevel.L1.coverage,.72);
  assert.throws(()=>metrics(catalog,rows.slice(1),report.targets),/数量/);
  assert.throws(()=>metrics(catalog,[rows[0],...rows.slice(0,-1)],report.targets),/数量/);
});

test('所有 48 条误判、115 条拒答保留原文，可逐句回放并定位原因',()=>{
  assert.deepEqual(report.reasons,{'low-margin':92,'no-match':22,'outside-senses':1});
  assert.equal(result.failures.length,163);
  for(const r of result.failures){
    const guess=predict(r.sentence,r.wordId);
    assert.equal(guess.sense,r.predicted);assert.equal(guess.reason,r.reason);assert.notEqual(guess.sense,r.gold);
    assert.equal(guess.gap,r.gap);
  }
});

test('评估报告无封存原文文件也能审核，损坏回执或逐句预测会失败',t=>{
  const tmp=copy(t,['evaluation','models','catalog','corpus/v1/manifest.json','batches/corpus/lock.v1.json','fixtures/3.4']);
  assert.ok(!existsSync(join(tmp,'corpus/v1/sealed/test.json')));
  assert.deepEqual(verifyResult(tmp).report,report);
  changes(join(tmp,'evaluation/v1/predictions.json'),rows=>{rows[0].predicted='fake'});
  assert.throws(()=>verifyResult(tmp),/摘要/);
  changes(join(tmp,'evaluation/v1/receipt.json'),r=>{r.predictionsSha256='fake'});
  assert.throws(()=>verifyResult(tmp),/摘要/);
});

test('离线实验室复建一致，直接嵌入同一推断函数，不附测试原文或逐句日志',()=>{
  const html=renderLab(root);
  assert.equal(digest(html),digest(readFileSync(join(root,'../docs/3.4-词义实验室.html'))));
  assert.ok(html.includes(createPredictor.toString()));
  for(const r of result.failures)assert.ok(!html.includes(r.sentenceId)&&!html.includes(r.sentence));
  assert.ok(!html.includes('<script src=')&&!html.includes('fetch('));
});

test('推断和评估 CLI 能跨目录使用，错误请求非零退出',()=>{
  const a=command('model','--predict','interest','There was interest.');
  assert.equal(a.status,0,a.stderr);assert.equal(JSON.parse(a.stdout).reason,'no-context');
  const b=command('model','--practice','Q101','interest.money');
  assert.equal(JSON.parse(b.stdout).feedback.correct,true);
  assert.equal(command('model','--practice','Q101','bad').status,1);
  assert.equal(command('evaluate','--word','unknown').status,1);
  assert.equal(command('evaluate','--run').status,1);
  assert.equal(command('prepare','--unknown').status,1);
});
