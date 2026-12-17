// The model builder only needs trainingData. It never traverses the authoring directory or opens test bytes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, format } from './catalog.mjs';
import { digest, ensure, json } from './practice-core.mjs';

export const location = root=>join(root,'corpus','v1');
export const lock = root=>readJson(join(root,'batches','corpus','lock.v1.json'));
export const paths=['train.json','validation.json','sealed/test.json','groups.json','excluded.json','audit.json'];

export function verifiedBytes(path,sha) {
  const bytes=readFileSync(path);
  ensure(digest(bytes)===sha,'文件摘要不符 '+path);
  return bytes;
}

export function verifiedManifest(root) {
  const frozen=lock(root);
  const data=verifiedBytes(join(location(root),'manifest.json'),frozen.manifestSha256);
  const manifest=JSON.parse(data);
  ensure(manifest.version===1 && manifest.reviewSha256===frozen.reviewSha256 &&
    manifest.inputs.format===digest(json(format)) && manifest.inputs.catalog===digest(json(readJson(join(root,'catalog','words.v1.json')))),
    '封存版本、词表或格式不符');
  return manifest;
}

export function trainingData(root) {
  const manifest=verifiedManifest(root),result={};
  for(const kind of ['train','validation']){
    const file=kind+'.json';
    const rows=JSON.parse(verifiedBytes(join(location(root),file),manifest.files[file]));
    ensure(rows.length===manifest.counts[kind] && rows.every(r=>r.purpose===kind),'训练入口拒绝混入其他用途 '+kind);
    result[kind]=rows;
  }
  return result;
}
