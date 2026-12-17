import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { batches, readJson, tokens } from '../tools/catalog.mjs';
import { canonical, compile, digest, json, nearPairs, validate } from '../tools/practice-core.mjs';
import { release, restore, verifyReview } from '../tools/practice-release.mjs';
import { auditLog, printSample, renderSheet, sample } from '../tools/practice-sample.mjs';

const project=fileURLToPath(new URL('../',import.meta.url));
const root=join(project,'data'), dir='batches/practice', pack='packs/practice.v2.json';
const text=p=>readFileSync(p,'utf8');
const verified=release(root);
const {catalog,rows,manifest}=verified;
const legacy=readJson(join(root,'packs/interest.v1.json'));
const reviews=readJson(join(root,dir,'reviews.v2.json'));
const pilot=text(join(root,dir,'01.txt'));
const item=r=>r.questionId;
const commands=(...args)=>spawnSync(process.execPath,[join(project,'tools/practice.mjs'),...args],
  {cwd:tmpdir(),encoding:'utf8',windowsHide:true,timeout:30000});
function sandbox(t) {
  const temp=mkdtempDisposableSync(join(tmpdir(),'SenseLab 题库-'));
  t.after(()=>temp.remove());
  const p=temp.path;
  mkdirSync(join(p,'packs'));
  cpSync(join(root,'catalog'),join(p,'catalog'),{recursive:true});
  cpSync(join(root,dir),join(p,dir),{recursive:true,filter:src=>!src.endsWith('.cache')});
  cpSync(join(root,'packs/interest.v1.json'),join(p,'packs/interest.v1.json'));
  return p;
}

test('独立数格，120 义各 15 题，360 个义项题档各 5 题，九格各 200',()=>{
  const words=Map.groupBy(rows,r=>r.wordId);
  assert.equal(words.size,60);
  const levels=new Map();
  for(const w of catalog.words) {
    const items=words.get(w.wordId);
    assert.equal(items.length,30);
    for(const q of ['Q1','Q2','Q3']){
      const cell=items.filter(r=>r.questionLevel===q);
      for(const s of w.senses)assert.equal(cell.filter(r=>r.correctSense===s.id).length,5);
      const key=w.wordLevel+q;
      levels.set(key,(levels.get(key)??0)+cell.length);
      assert.equal(cell.filter(r=>r.correctSense===r.choiceIds[0]).length,5);
    }
  }
  assert.deepEqual([...levels.values()],Array(9).fill(200));
  assert.equal(manifest.firstChoiceCorrect,900);
});
test('20 批从源文件独立重建，发布文件与复核指纹、版本、汇总一致',()=>{
  assert.equal(manifest.packVersion,2);
  assert.equal(manifest.batches.length,20);
  assert.equal(digest(canonical(text(join(root,pack)))),reviews.packSha256);
  assert.equal(manifest.paths,5400);
  for(const b of manifest.batches){
    assert.equal(b.target,90);assert.equal(b.accepted,90);assert.equal(b.pending,0);
    assert.equal(b.blind,90);assert.ok(b.elapsedSeconds>0);
    assert.equal(digest(json(rows.filter(r=>r.batch===b.batch))),b.outputSha256);
  }
});
test('v1 六句逐项对应且仅出现一次，保留词义和坐标，v2 另编号',()=>{
  assert.equal(legacy.questions.length,6);
  for(const q of legacy.questions){
    const matches=rows.filter(r=>q.sentence===r.sentence);
    assert.equal(matches.length,1);
    const [r]=matches;
    assert.equal(manifest.legacyMap[q.id],r.questionId);
    assert.notEqual(q.id,r.questionId);
    assert.equal(r.correctSense,q.correctSense);
    assert.equal(r.targetIndex,q.targetIndex);
    assert.deepEqual(r.cueIndices,q.cueIndices);
    assert.ok(r.roles.includes(Object.keys(legacy.route).find(k=>legacy.route[k]===q.id)));
  }
  assert.equal(rows.find(r=>r.questionId===manifest.legacyMap.Q103).questionLevel,'Q2');
});
test('所有原句、译文、题号和句子 ID 唯一，题面无人工符号',()=>{
  for(const f of ['sentenceId','questionId','translation','sentence'])assert.equal(new Set(rows.map(r=>r[f])).size,1800);
  for(const r of rows){
    assert.doesNotMatch(r.sentence,/[*~|\u4e00-\u9fff]/);
    const parts=tokens(r.sentence);
    assert.equal(parts.filter(w=>w.toLowerCase()===r.wordId).length,1);
    assert.equal(parts[r.targetIndex].toLowerCase(),r.wordId);
    assert.deepEqual(r.cueIndices.map(i=>parts[i]),r.cueWords);
    assert.ok(r.cueWords.every(c=>r.explanation.includes(c)));
    assert.ok(r.explanation.includes('别只看')===(r.questionLevel==='Q3'));
    assert.ok(r.translation.endsWith(r.sentence.endsWith('?')?'？':'。'));
  }
});
test('每一档两义共用两个中性提示，换句和复习均无提示',()=>{
  for(const w of catalog.words) for (const level of ['Q1','Q2','Q3']){
    const groups=w.senses.map(s=>rows.filter(r=>r.correctSense===s.id&&r.questionLevel===level));
    const hints=groups.map(g=>g.filter(r=>r.roles.includes('guided')).map(r=>r.hint));
    assert.deepEqual(hints[0],hints[1]);assert.equal(new Set(hints[0]).size,2);
    for(const r of groups.flat()){
      if(r.roles.includes('retry')||r.roles.includes('transfer'))assert.equal(r.hint,null);
      if(r.hint)for(const s of w.senses)assert.ok(!r.hint.includes(s.label));
    }
  }
});
test('枚举每道首题和每个可能的中间题，独立换句、复习均不重复',()=>{
  const pools=Map.groupBy(rows,r=>r.correctSense+r.questionLevel);
  let checked=0;
  for(const r of rows){
    const same=pools.get(r.correctSense+r.questionLevel);
    const other=pools.get(r.choiceIds.find(id=>id!==r.correctSense)+r.questionLevel);
    const branches=[
      other.filter(x=>x.roles.includes('contrast')),
      same.filter(x=>x!==r&&x.roles.includes('guided')),
      [null]
    ];
    for(const branch of branches){
      assert.ok(branch.length);
      for(const mid of branch){
        const next=same.filter(x=>x!==r&&x!==mid&&x.roles.includes('transfer'));
        assert.ok(next.length);
        for(const last of next)assert.ok(same.some(x=>x!==r&&x!==mid&&x!==last&&x.roles.includes('retry')));
      }
      checked++;
    }
  }
  assert.equal(checked,5400);
});
test('按义项和题档拒绝引导、对照、独立或复习缺口',()=>{
  for(const role of ['guided','contrast','transfer','retry']){
    const part=structuredClone(rows.slice(0,90));
    for(const r of part.slice(0,5)){
      r.roles=r.roles.filter(v=>v!==role);
      if(role==='guided')r.hint=null;
    }
    assert.throws(()=>validate(catalog,part,'01'),new RegExp('无可用 '+role));
  }
});
test('规范化后全库无近似命中，故意替换人名、数值或套用整句都能发现',()=>{
  assert.deepEqual(nearPairs(rows),[]);
  for(const [a,b] of [
    ['Mia read a book today.','Jo read a book today.'],
    ['The bank charges five dollars.','The bank charges fifty dollars.'],
    ['Neither side would yield.','Even with new data neither side would yield.'],
    ['What is your mailing address?','What is your current address?']
  ]){
    const result=nearPairs([{questionId:'a',sentence:a},{questionId:'b',sentence:b}]);
    assert.equal(result.length,1);assert.deepEqual(result[0].slice(0,2),['a','b']);
  }
});
test('候选格式、线索、唯一原形、提示泄题、干扰标注与次序错误均拒绝',()=>{
  for(const bad of [pilot.replace('Q1.2','Q1.1'),pilot.replace('*music','music').replace('*concert','concert'),
    pilot.replace('Her interest','Interest and her interest'),pilot.replace('先看是谁','兴趣是谁'),
    pilot.replace('~bank','bank'),pilot.replace('*music','~music'),pilot.replace('Her interest','Her *interest'),
    pilot.replace('音乐会后','改动|音乐会后')])assert.throws(()=>compile(catalog,'01',bad));
  const dos='\uFEFF'+canonical(pilot).replace(/\n/g,'\r\n');
  assert.deepEqual(compile(catalog,'01',dos),rows.slice(0,90));
});
test('乱序重判无法漏题、改答案、标歧义放行或漏掉改写后的再审',()=>{
  const b=reviews.batches[11],words=catalog.words.filter(w=>w.batch===b.batch);
  const part=rows.filter(r=>r.batch===b.batch);
  for(const mutate of [r=>r.order[0][0]=r.order[0][1],r=>r.answers[1]=r.answers[1].replace(/^./,c=>c==='1'?'2':'1'),
    r=>r.pending.push('两义皆可'),r=>r.decision='rejected',r=>r.secondPass=[],r=>r.secondPass[0][2]='nonsense']){
    const copy=structuredClone(b);mutate(copy);assert.throws(()=>verifyReview(words,part,copy));
  }
  const total=key=>manifest.batches.reduce((sum,r)=>sum+r[key],0);
  assert.deepEqual(['edited','rewritten','secondPass'].map(total),[232,25,92]);
});
test('每轮 180 题，每批 9 格，十轮恰好覆盖 1,800 个题号',()=>{
  const seen=new Set();
  for(let round=1;round<=10;round++){
    const picked=sample(verified,'all',round);
    assert.equal(picked.length,180);
    for(const b of batches){
      const part=picked.filter(r=>r.batch===b);
      assert.equal(part.length,9);
      assert.equal(new Set(part.map(r=>r.wordLevel+r.questionLevel)).size,9);
      assert.equal(new Set(part.map(r=>r.correctSense)).size,6);
    }
    for(const q of picked)seen.add(item(q));
  }
  assert.equal(seen.size,1800);
  assert.throws(()=>sample(verified,'21'));
  assert.throws(()=>sample(verified,'01',11));
});
test('离线页能从正式包再生成，命令行盲题不含场景、题号、译文和提示',()=>{
  const sheet=text(join(project,'docs/3.2-人工抽查.html'));
  const template=text(join(project,'tools/practice-sheet.html'));
  assert.equal(canonical(sheet),canonical(renderSheet(template,verified)));
  const first=sample(verified,'01');
  const blind=printSample(first,false),keys=printSample(first,true);
  for(const r of first){
    assert.ok(blind.includes(r.sentence)&&keys.includes(r.sentence));
    for(const field of ['questionId','translation','explanation','hint','scene','correctSense']){
      if(r[field])assert.ok(!blind.includes(r[field]));
    }
    assert.ok(keys.includes(r.translation)&&keys.includes(item(r)));
  }
});
test('从项目外运行只读检查、预览、揭晓，非法参数退出非零',()=>{
  for(const [args,expected] of [[['--check'],/5400/],[['--review','20'],/20 · L3\/Q3/],
    [['--answers','01','--round','2'],/依据/]]){
    const cli=commands(...args);
    assert.equal(cli.status,0,cli.stderr);assert.match(cli.stdout,expected);
  }
  assert.notEqual(commands('--review','01','--answers','01').status,0);
  assert.notEqual(commands('--restore','..').status,0);
});
test('人工抽查记录只读验收，合成记录覆盖错版、重复、漏审、空理由和返工',t=>{
  const log={packSha256:manifest.packSha256,rows:sample(verified).map(q=>({
    questionId:q.questionId,batch:q.batch,word:q.wordId,wordLevel:q.wordLevel,level:q.questionLevel,
    correctSense:q.correctSense,selectedSense:q.correctSense,choice:q.answer,indices:[q.cueIndices[0]],
    cueIndices:q.cueIndices,answeredAt:'2026-01-01T00:00:00Z',checkedAt:'2026-01-01T00:00:02Z',status:'pass'
  }))};
  const temp=mkdtempDisposableSync(join(tmpdir(),'SenseLab log-'));
  t.after(()=>temp.remove());
  const path=join(temp.path,'synthetic.json');
  writeFileSync(path,json(log));
  const ok=commands('--audit',path);
  assert.equal(ok.status,0,ok.stderr);assert.match(ok.stdout,/通过 180 .*未审 0 .*返工 0/);
  for(const mutate of [x=>x.packSha256='wrong',x=>x.rows.pop(),x=>x.rows[0]=x.rows[1],
    x=>x.rows[1].indices=[-1],x=>x.rows[0].status='flag']){
    const bad=structuredClone(log);mutate(bad);assert.throws(()=>auditLog(verified,bad));
  }
  log.rows[0].status='flag';log.rows[0].note='合成意见';log.rows[2].status=null;
  writeFileSync(path,json(log));
  const pending=commands('--audit',path);
  assert.equal(pending.status,1);assert.match(pending.stdout,/通过 178 .*未审 1 .*返工 1/);
  assert.match(pending.stdout,/合成意见/);
});
test('第 7 批中断不发布，续跑复用七批，重复导入不增加题量',t=>{
  const dest=sandbox(t);
  assert.throws(()=>release(dest,{build:true,onBatch:b=>{if(b==='07')throw Error('模拟中断');}}),/模拟中断/);
  assert.equal(existsSync(join(dest,pack)),false);
  assert.equal(readdirSync(join(dest,dir,'.cache')).length,7);
  assert.equal(release(dest,{build:true}).reused,7);
  assert.equal(release(dest,{build:true}).reused,20);
  assert.equal(readJson(join(dest,pack)).length,1800);
  assert.equal(digest(text(join(dest,pack))),manifest.packSha256);
});
test('临时副本删一条只补一条，拒绝覆盖人为改动，旧包与历史不变',t=>{
  const dest=sandbox(t);
  const one=join(dest,dir,'01.txt'), old=join(dest,'packs/interest.v1.json');
  const log=join(dest,'attempts.json');
  const history=text(join(root,'fixtures/paths.v1.json')),v1=text(old);
  writeFileSync(log,history);
  release(dest,{build:true});
  const original=canonical(text(one));
  writeFileSync(one,original.replace(/^Q1\.3 .*?\n/m,''));
  assert.throws(()=>release(dest,{build:true}),/01 候选已改变/);
  assert.equal(restore(dest,'01'),1);
  assert.equal(restore(dest,'01'),0);
  assert.equal(text(one),original);
  assert.equal(release(dest,{build:true}).reused,20);
  const edited=original.replace('concert','jazz');
  writeFileSync(one,edited);
  assert.throws(()=>restore(dest,'01'),/保留现场/);
  assert.equal(text(one),edited);
  assert.equal(text(old),v1);assert.equal(text(log),history);
  assert.equal(digest(text(join(dest,pack))),manifest.packSha256);
});
test('单批缓存替换和损坏只重建该批，正常批不变',t=>{
  const dest=sandbox(t);
  release(dest,{build:true});
  const file=b=>join(dest,dir,'.cache',b+'.json');
  const copy=readJson(file('09'));copy.rows[0].sentence='Bad copy.';
  writeFileSync(file('09'),json(copy));
  assert.equal(release(dest,{build:true}).reused,19);
  writeFileSync(file('05'),'{');
  assert.equal(release(dest,{build:true}).reused,19);
  assert.deepEqual(readJson(join(dest,pack)),rows);
});
test('未决审核不能发布，即使之前已缓存，v2 如有不符也不会被静默覆盖',t=>{
  const dest=sandbox(t),file=join(dest,dir,'reviews.v2.json');
  const edited=structuredClone(reviews);edited.batches.at(-1).pending.push('未确认');
  writeFileSync(file,json(edited));
  assert.throws(()=>release(dest,{build:true}),/未处理/);
  assert.ok(!existsSync(join(dest,pack)));
  writeFileSync(file,json(reviews));
  release(dest,{build:true});
  writeFileSync(join(dest,pack),'[]');
  assert.throws(()=>release(dest,{build:true}),/拒绝覆盖/);
  assert.equal(text(join(dest,pack)),'[]');
});
