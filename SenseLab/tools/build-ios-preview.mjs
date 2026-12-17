import {readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {bundled} from '../server/src/pack-v2.mjs';
import {createPredictor,practiceFeedback} from './model-core.mjs';
import {root} from './ios-assets.mjs';

export function preview(){
  const read=file=>readFileSync(join(root,file),'utf8').replaceAll('\r\n','\n');
  const learn=read('server/src/learning.mjs'),engine=read('server/src/engine-v2.mjs');
  const core=[
    learn.slice(learn.indexOf('export class ApiError'),learn.indexOf('const tokens')),
    learn.slice(learn.indexOf('const fields'),learn.indexOf('export function decide')),
    'const tokens = s=>s.match(/[a-z]+/gi)??[];',
    engine.slice(engine.indexOf('const fail'),engine.indexOf('export function importLegacy')),
    createPredictor.toString(),practiceFeedback.toString()
  ].join('\n').replaceAll('export ','');
  const data={...bundled(),model:JSON.parse(read('data/models/v1/model.json')),settings:JSON.parse(read('data/models/v1/settings.json'))};
  const art=read('docs/4-界面风格对比.html').split('const art=[\n`')[1].split('${[')[0];
  if(!art.includes('circle'))throw new Error('缺少青岚书房插画');
  const sample=readFileSync(join(root,'data/samples/normal.png')).toString('base64');
  return read('tools/ios-preview.html').replace('/*ENGINE*/',()=>core).replace('/*DATA*/',()=>JSON.stringify(data).replaceAll('<','\\u003c'))
    .replace('<!--ILLUSTRATION-->',()=>art).replace('/*SAMPLE*/',()=>sample);
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const output=join(root,'docs/4-青岚书房体验.html'),html=preview();
  if(process.argv.includes('--build'))writeFileSync(output,html);
  if(readFileSync(output,'utf8')!==html)throw new Error('请运行 node tools/build-ios-preview.mjs --build');
  console.log('PASS 青岚书房离线体验页与 v2 规则一致');
}
