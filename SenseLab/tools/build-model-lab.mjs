import { existsSync,readFileSync,writeFileSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson } from './catalog.mjs';
import { digest,ensure } from './practice-core.mjs';
import { createPredictor,practiceFeedback } from './model-core.mjs';
import { dataRoot,loadModel } from './model-release.mjs';
import { verifyResult } from './model-evaluation.mjs';
import { caseDir,publishCases } from './model-cases.mjs';

export function renderLab(root){
  const release=loadModel(root);
  const {model,settings}=release;
  const {report}=verifyResult(root);
  publishCases(root,release,false);
  const words=readJson(join(root,'catalog','words.v1.json')).words.map(w=>({
    word:w.wordId,level:w.wordLevel,labels:w.senses.map(s=>s.label),explain:w.distinction}));
  const examples=readJson(join(caseDir(root),'development.json'));
  const ids=['P-b14a7d35734ef3b3','P-4f071d458d5ba8ec','P-0aee4ed6a0485e97'];
  const questions=readJson(join(root,'packs','practice.v2.json'));
  const items=ids.map(id=>questions.find(q=>q.questionId===id));
  ensure(items.every(Boolean),'缺少判分核对题');
  // Only aggregates and development material are sent to this page. No prediction log or test rows.
  const payload=JSON.stringify({model,settings,words,examples,report,items}).replaceAll('<','\\u003c');
  const template=readFileSync(new URL('./model-lab.html',import.meta.url),'utf8');
  return template.replace('/*INFERENCE*/',()=>createPredictor.toString()+'\n'+practiceFeedback.toString())
    .replace('/*INPUTS*/',()=>payload).replace(/\r\n/g,'\n');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const [mode='--check',...extra]=process.argv.slice(2);
    ensure(!extra.length&&['--check','--build'].includes(mode),'使用 --check 或 --build');
    const path=join(dataRoot,'../docs/3.4-词义实验室.html'),text=renderLab(dataRoot);
    if(mode==='--build')writeFileSync(path,text);
    ensure(existsSync(path)&&readFileSync(path,'utf8')===text,'实验室未更新');
    console.log('PASS   离线词义实验室  '+digest(text));
  }catch(error){console.error(error.message);process.exitCode=1;}
}
