// Evaluation only. Freeze the weights and decision settings in 3.4 before calling this entry point.
// This is a guard against accidental reuse, not an access-control boundary.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readJson } from './catalog.mjs';
import { digest, ensure } from './practice-core.mjs';
import { location, lock, verifiedBytes, verifiedManifest } from './corpus-access.mjs';

export function evaluationData(root) {
  const dir=join(root,'models','v1'),file=join(dir,'freeze.json');
  ensure(existsSync(file),'尚未锁定 3.4 模型和阈值，禁止读取封存测试');
  const freeze=readJson(file);
  ensure(freeze.version===1 && freeze.corpusSha256===lock(root).manifestSha256,'评估所用语料版本不匹配');
  const manifest=verifiedManifest(root);
  const model=verifiedBytes(join(dir,'model.json'),freeze.modelSha256);
  const settings=verifiedBytes(join(dir,'settings.json'),freeze.settingsSha256);
  const params=JSON.parse(settings);
  ensure(params.seed!==undefined && params.tokenizer && Array.isArray(params.stopWords) &&
    params.thresholds && Object.keys(params.thresholds).length>0,'评估前须锁定预处理与阈值');
  const weights=JSON.parse(model);
  ensure(weights && typeof weights==='object' && Object.keys(weights).length>0,'模型为空');
  const rows=JSON.parse(verifiedBytes(join(location(root),'sealed','test.json'),manifest.files['sealed/test.json']));
  ensure(rows.length===600 && rows.every(r=>r.purpose==='test'),'测试集用途或计数不符');
  return {rows,model:weights,settings:params,runSha256:digest(JSON.stringify(freeze))};
}
