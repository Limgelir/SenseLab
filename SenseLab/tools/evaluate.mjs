import { dataRoot,sha } from './model-release.mjs';
import { evaluate,verifyResult } from './model-evaluation.mjs';
import { ensure,json } from './practice-core.mjs';

try {
  const [mode='--check',word,...rest]=process.argv.slice(2);
  ensure(!rest.length && (mode==='--word'?!!word:word===undefined&&['--run','--check','--replay'].includes(mode)),
    '用法 node tools/evaluate.mjs [--check | --word interest | --replay | --run]');
  if(mode==='--replay')verifyResult(dataRoot);
  const {report,summary}=mode==='--run'||mode==='--replay'?evaluate(dataRoot,mode.slice(2)):verifyResult(dataRoot);
  if(mode==='--word'){
    ensure(Object.hasOwn(report.byWord,word),'词表中没有 '+word);
    console.log(json({word,...report.byWord[word]}));
  }else{
    console.log(mode==='--run'?'首次独立评估已保存':mode==='--replay'?'冻结结果回归一致，不计为新的独立测试':'已核对冻结报告，未读取封存测试原文');
    console.log(json({overall:report.overall,passed:report.passed,byLevel:report.byLevel,reasons:report.reasons,
      developmentOverlap:summary.developmentOverlap,receiptSha256:sha(summary)}));
  }
} catch(error){console.error(error.message);process.exitCode=1;}
