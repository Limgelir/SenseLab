import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname,join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readJson } from './catalog.mjs';
import { trainingData,verifiedManifest,verifiedBytes,lock } from './corpus-access.mjs';
import { canonical,digest,ensure,json } from './practice-core.mjs';
import { fit,defaults,calibrate,compareWindows,version } from './model-training.mjs';

export const dataRoot=fileURLToPath(new URL('../data/',import.meta.url));
export const modelDir=root=>join(root,'models','v1');
export const sha=x=>digest(json(x));
export const engineHash=()=>sha(['catalog.mjs','model-core.mjs','model-training.mjs'].map(name=>
  [name,digest(canonical(readFileSync(new URL(name,import.meta.url),'utf8')))]));

// Only first publication creates files. Never repair a changed artifact by overwriting it.
export function publish(dir,files,build) {
  const create=!existsSync(dir);
  if(create){
    ensure(build,'缺少交付目录 '+dir);
    const stage=dir+'.'+randomUUID()+'.tmp';
    mkdirSync(dirname(dir),{recursive:true});
    mkdirSync(stage);
    for(const [name,bytes] of Object.entries(files)){
      writeFileSync(join(stage,name),bytes,{flag:'wx',flush:true});
      verifiedBytes(join(stage,name),digest(bytes));
    }
    renameSync(stage,dir);
  }
  for(const [name,bytes] of Object.entries(files))verifiedBytes(join(dir,name),digest(bytes));
  return create;
}

export function trainRelease(root) {
  const manifest=verifiedManifest(root),catalog=readJson(join(root,'catalog','words.v1.json'));
  const {train,validation}=trainingData(root);
  const config=defaults(catalog,manifest.seed);
  const cv=compareWindows(catalog,train,config);
  const model=fit(catalog,train,config);
  const {settings,selection}=calibrate(model,config,validation);
  const training={version,cv,selection,words:Object.keys(model.words).length,
    featureCount:Object.values(model.words).reduce((n,w)=>n+Object.keys(w.weights).length,0),
    train:train.length,validation:validation.length,seed:manifest.seed};
  const freeze={version:1,modelVersion:version,corpusSha256:lock(root).manifestSha256,
    catalogSha256:manifest.inputs.catalog,trainSha256:manifest.files['train.json'],validationSha256:manifest.files['validation.json'],
    engineSha256:engineHash(),modelSha256:sha(model),settingsSha256:sha(settings),trainingSha256:sha(training)};
  return {model,settings,training,freeze};
}

export function commitment(root,freeze){
  const pin=readJson(join(root,'models','lock.v1.json'));
  ensure(pin.version===1 && pin.freezeSha256===sha(freeze) && freeze.engineSha256===engineHash() &&
    freeze.corpusSha256===lock(root).manifestSha256 && freeze.modelVersion===version,
    '模型、语料或推断代码与评估前锁定版本不同');
  return pin;
}

export function prepareModel(root,build=false) {
  const release=trainRelease(root);
  commitment(root,release.freeze);
  const files=Object.fromEntries(Object.entries(release).map(([k,obj])=>[k+'.json',json(obj)]));
  const created=publish(modelDir(root),files,build);
  return {...release,created};
}

// Does not load any sentences. Only an already pinned model can be loaded here.
export function loadModel(root) {
  const dir=modelDir(root),freeze=readJson(join(dir,'freeze.json'));
  const pin=commitment(root,freeze);
  verifiedBytes(join(dir,'freeze.json'),pin.freezeSha256);
  const read=(name,sha)=>JSON.parse(verifiedBytes(join(dir,name+'.json'),sha));
  return {model:read('model',freeze.modelSha256),settings:read('settings',freeze.settingsSha256),
    training:read('training',freeze.trainingSha256),freeze};
}
