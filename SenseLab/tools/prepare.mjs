// Rebuild only approved assets. Neither sealed/test.json nor the held-out reports are needed.
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { ensure } from './practice-core.mjs';
import { release } from './practice-release.mjs';
import { prepareModel,sha,dataRoot } from './model-release.mjs';
import { publishCases } from './model-cases.mjs';
import { checkSamples } from './ocr-samples.mjs';

export function prepare(root,build=false){
  const {manifest}=release(root,{build});
  const result=prepareModel(root,build);
  const cases=publishCases(root,result,build);
  const images=checkSamples(root);
  const {training,freeze,settings}=result;
  return {practice:manifest.questions,words:training.words,train:training.train,validation:training.validation,
    features:training.featureCount,thresholds:settings.thresholds,practiceHints:training.selection.enabled,
    swiftCases:cases.rows.length,images:images.length,freezeSha256:sha(freeze),created:result.created};
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const [flag='--build',...extra]=process.argv.slice(2);
    ensure(!extra.length&&['--build','--check'].includes(flag),'用法 node tools/prepare.mjs [--build | --check]');
    const info=prepare(dataRoot,flag==='--build');
    console.log('PASS   题包、模型、阈值、Swift 对照与 PNG 样图一致。未读取封存测试。');
    console.log(JSON.stringify(info,null,2));
  }catch(error){console.error(error.message);process.exitCode=1;}
}
