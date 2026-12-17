import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { readJson,checkData } from './catalog.mjs';
import { ensure,json } from './practice-core.mjs';
import { evaluationData } from './corpus-evaluation.mjs';
import { predictRows,summarize } from './model-training.mjs';
import { sha,commitment,loadModel,publish } from './model-release.mjs';
import { norm,publishCases } from './model-cases.mjs';
import { verifiedBytes,verifiedManifest } from './corpus-access.mjs';

export const resultDir=root=>join(root,'evaluation','v1');
const plan=root=>readJson(join(root,'evaluation','plan.v1.json'));

export function metrics(catalog,predictions,targets){
  const overall=summarize(predictions),byWord={},byLevel={};
  const words=Map.groupBy(predictions,r=>r.wordId);
  ensure(words.size===60 && overall.total===600 && overall.baseline===targets.baseline &&
    new Set(predictions.map(r=>r.sentenceId)).size===600,'评估数量或基线不符');
  for(const w of catalog.words){
    const rows=words.get(w.wordId);
    ensure(rows?.length===10 && w.senses.every(s=>rows.filter(r=>r.gold===s.id).length===5) &&
      rows.every(r=>r.first===w.senses[0].id && (r.predicted===null?!!r.reason:
        r.reason===null && w.senses.some(s=>s.id===r.predicted))),'测试词义不完整 '+w.wordId);
    byWord[w.wordId]=summarize(rows);
  }
  for(const [level,entries] of Map.groupBy(catalog.words,w=>w.wordLevel)){
    const rows=entries.flatMap(w=>words.get(w.wordId));
    ensure(rows.length===200,'词档数量不正确 '+level);
    byLevel[level]=summarize(rows);
  }
  const reasons={};
  for(const r of predictions)if(r.reason)reasons[r.reason]=(reasons[r.reason]??0)+1;
  const passed={coverage:overall.answered>=overall.total*targets.coverage,
    accuracy:overall.answered>0 && overall.correct>=overall.answered*targets.accuracy,
    beatsBaseline:overall.gain>0};
  return {version:1,targets,passed,overall,byLevel,byWord,reasons};
}

function headers(root){
  const release=loadModel(root),pin=commitment(root,release.freeze);
  const p=plan(root),manifest=verifiedManifest(root);
  ensure(p.freezeSha256===pin.freezeSha256 && p.testSha256===manifest.files['sealed/test.json'] &&
    p.casesSha256===sha(readJson(join(root,'fixtures','3.4','swift-cases.v1.json'))),'评估输入与事先登记的版本不同');
  return {pin,p,release,catalog:readJson(join(root,'catalog','words.v1.json'))};
}

export function evaluate(root,mode){
  ensure(['run','replay'].includes(mode),'需要显式指定独立评估或回归');
  const dir=resultDir(root),first=mode==='run';
  ensure(first?!existsSync(dir):existsSync(dir),first?'初次评估已保存，只能用 --replay 回归':'没有本轮冻结结果');
  const {pin,p,release,catalog}=headers(root);
  const cases=publishCases(root,release,false);
  // Single access to held-out rows. Model and thresholds were validated before this point.
  const {model,settings,rows,runSha256}=evaluationData(root);
  ensure(sha(model)===release.freeze.modelSha256 && sha(settings)===release.freeze.settingsSha256,'评估期间模型变化');
  const checks=checkData(catalog,[{kind:'corpus',source:'test',rows}]);
  ensure(!checks.errors.length,'测试结构不符');
  const predictions=predictRows(model,settings,rows);
  const report=metrics(catalog,predictions,pin.targets);
  const failures=predictions.flatMap((r,i)=>r.predicted===r.gold?[]:[{...r,sentence:rows[i].sentence}]);
  const dev=new Set(cases.rows.map(r=>norm(r.input.sentence)));
  const developmentOverlap=rows.filter(r=>dev.has(norm(r.sentence))).length;
  const summary={version:1,runSha256,planSha256:sha(p),freezeSha256:pin.freezeSha256,
    testSha256:p.testSha256,developmentOverlap,reportSha256:sha(report),predictionsSha256:sha(predictions),
    failuresSha256:sha(failures)};
  publish(dir,{'report.json':json(report),'predictions.json':json(predictions),
    'failures.json':json(failures),'receipt.json':json(summary)},first);
  return {report,summary};
}

// Integrity and arithmetic checks need only the previously saved results, not sealed/test.json.
export function verifyResult(root){
  const {p,pin,catalog}=headers(root);
  const dir=resultDir(root),receipt=readJson(join(dir,'receipt.json'));
  const record=readJson(join(root,'evaluation','lock.v1.json'));
  verifiedBytes(join(dir,'receipt.json'),record.receiptSha256);
  ensure(receipt.planSha256===sha(p) && receipt.freezeSha256===pin.freezeSha256 && receipt.testSha256===p.testSha256 &&
    receipt.developmentOverlap===0,'评估回执或开发集隔离不符');
  const fetch=name=>JSON.parse(verifiedBytes(join(dir,name+'.json'),receipt[name+'Sha256']));
  const predictions=fetch('predictions'),report=fetch('report'),failures=fetch('failures');
  ensure(sha(metrics(catalog,predictions,pin.targets))===sha(report),'分层统计与逐句结果不符');
  ensure(sha(failures.map(({sentence,...r})=>r))===sha(predictions.filter(r=>r.predicted!==r.gold)),'失败样本清单不完整');
  return {report,summary:receipt,failures};
}
