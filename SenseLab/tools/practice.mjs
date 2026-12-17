import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync } from 'node:fs';
import { ensure } from './practice-core.mjs';
import { readJson } from './catalog.mjs';
import { release, restore } from './practice-release.mjs';
import { auditLog, printSample, renderSheet, sample } from './practice-sample.mjs';

const root=fileURLToPath(new URL('../data/',import.meta.url));
function run() {
  const {values:v}=parseArgs({options:{
    check:{type:'boolean'},build:{type:'boolean'},restore:{type:'string'},review:{type:'string'},
    answers:{type:'string'},round:{type:'string'},worksheet:{type:'boolean'},audit:{type:'string'},help:{type:'boolean'}
  }});
  if(v.help) {
    console.log('node tools/practice.mjs [--check | --build | --restore 01 | --worksheet | --audit FILE | (--review 01|all | --answers 01|all) [--round 1..10]]');
    return;
  }
  ensure(Object.keys(v).filter(k=>k!=='round').length<=1,'一次只能选一种模式');
  const batch=v.review??v.answers;
  ensure(v.round===undefined||batch!==undefined,'--round 仅用于抽查');
  if(v.restore!==undefined) console.log('从已核准缓存补回 '+restore(root,v.restore)+' 行。');
  const result=release(root,{build:v.build});
  if(v.audit!==undefined) {
    const {passed,unresolved,flags,different}=auditLog(result,readJson(v.audit));
    console.log(`人工抽查 · 通过 ${passed} · 未审 ${unresolved} · 返工 ${flags.length} · 作答或依据不同 ${different}`);
    for(const f of flags)console.log(f.batch,f.questionId,f.reason);
    if(passed!==180)process.exitCode=1;
    return;
  }
  if(batch!==undefined){
    console.log(printSample(sample(result,batch,Number(v.round??1)),v.answers!==undefined));
    return;
  }
  if(v.worksheet) {
    const template=readFileSync(new URL('practice-sheet.html',import.meta.url),'utf8');
    writeFileSync(new URL('../docs/3.2-人工抽查.html',import.meta.url),renderSheet(template,result));
    console.log('已生成 docs/3.2-人工抽查.html');
  }
  const m=result.manifest;
  console.log(`PASS 练习 v2 · ${m.batches.length} 批 · ${m.words} 词 · ${m.senses} 义 · ${m.questions} 题 · ${m.paths} 条路径`);
  for (const [level,cells] of Object.entries(m.matrix)) console.log(level+'  '+Object.entries(cells).map(([k,n])=>k+' '+n).join(' / '));
  console.log('正确位置 A / B  '+m.firstChoiceCorrect+' / '+(m.questions-m.firstChoiceCorrect)+' · 未处理近似句 '+m.unresolvedPairs);
  console.log('SHA-256  '+m.packSha256);
  if(v.build) console.log(`复用 ${result.reused} 批 · 重建 ${m.batches.length-result.reused} 批`);
  console.log('AI 复判与数据检查通过，人工抽查单独记录。');
}
try{ run(); }catch(error){ console.error('FAIL '+error.message); process.exitCode=1; }
