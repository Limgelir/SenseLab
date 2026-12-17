import { readJson, format } from '../../tools/catalog.mjs';
import { digest, json, validate, ensure } from '../../tools/practice-core.mjs';
import { ApiError, v1 } from './learning.mjs';

const data = name => readJson(new URL('../../data/'+name, import.meta.url));
const hash = value => digest(json(value));
export const ruleVersion = '1.0.0';
export function bundled() {
  const manifest = data('packs/practice.v2.manifest.json');
  const freeze = data('models/v1/freeze.json');
  ensure(hash(freeze) === data('models/lock.v1.json').freezeSha256 &&
    freeze.catalogSha256 === manifest.catalogSha256, '模型元数据和冻结记录不符');
  return {
    manifest: {...manifest, apiVersion:2, ruleVersion, modelVersion:freeze.modelVersion,
      modelFreezeSha256:hash(freeze)},
    catalog: data('catalog/words.v1.json'), rows:data('packs/practice.v2.json')
  };
}

// A trusted release contains a complete catalog and practice set. Never read model corpora here.
export function compileBundle(bundle) {
  const {manifest:m, catalog, rows} = bundle;
  ensure(m.apiVersion === 2 && m.ruleVersion === ruleVersion &&
    Number.isSafeInteger(m.packVersion) && m.packVersion >= 2 &&
    m.schemaVersion === format.schemaVersion && m.formatSha256 === hash(format) &&
    m.catalogVersion === catalog.catalogVersion && m.legacySha256 === hash(v1.data) &&
    /^\d+\.\d+\.\d+$/.test(m.modelVersion) && /^[\da-f]{64}$/.test(m.modelFreezeSha256),
    '未支持的接口、规则、词表或题包版本');
  ensure(hash(catalog) === m.catalogSha256 && hash(rows) === m.packSha256, '词表或题包摘要不符');
  const {paths,matrix} = validate(catalog, rows);
  const questions = new Map(rows.map(q=>[q.questionId,q]));
  const words = new Map(catalog.words.map(w=>[w.wordId,w]));
  const senses = new Map(catalog.words.flatMap(w=>w.senses.map(s=>[s.id,{...s,word:w}])));
  ensure(questions.size === m.questions && words.size === m.words && senses.size === m.senses &&
    paths === m.paths && json(matrix) === json(m.matrix), '题包规模或难度分布不符');
  ensure(Object.keys(m.legacyMap).length === v1.byId.size, '旧题映射不完整');
  for (const [id,old] of v1.byId) {
    const q = questions.get(m.legacyMap[id]);
    ensure(q && q.sentence === old.sentence && q.correctSense === old.correctSense &&
      q.targetIndex === old.targetIndex && json(q.cueIndices) === json(old.cueIndices), '旧题引用错误 '+id);
  }
  const pools = Map.groupBy(rows,q=>q.correctSense+'/'+q.questionLevel);
  return {manifest:m, catalog, rows, questions, words, senses, pools};
}

let cached;
export function standardPack() {
  return cached ??= compileBundle(bundled());
}
export function registry(packs=[standardPack()]) {
  const byVersion = new Map();
  const current = () => byVersion.get(Math.max(...byVersion.keys()));
  function add(pack) {
    const m = pack.manifest;
    if (byVersion.has(m.packVersion)) throw new Error('同版本不能替换');
    if (byVersion.size) {
      const previous = current();
      ensure(m.catalogSha256 === previous.manifest.catalogSha256, '本版仅支持同一词表');
      for (const q of pack.rows) {
        for (const old of byVersion.values()) {
          const prior = old.questions.get(q.questionId);
          ensure(!prior || (prior.sentence===q.sentence && prior.correctSense===q.correctSense),
            '不可复用旧题号指向其他题目');
        }
      }
    }
    byVersion.set(m.packVersion,pack);
  }
  packs.forEach(add);
  function get(version) {
    if (version === undefined) return current();
    if (!byVersion.has(version)) throw new ApiError(422,'UNKNOWN_PACK',{packVersion:version});
    return byVersion.get(version);
  }
  return {get,add,versions:()=>[...byVersion.keys()].sort((a,b)=>a-b)};
}
