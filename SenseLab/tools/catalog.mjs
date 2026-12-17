// Offline checks for the 60-word release. The v1 exercise engine stays independent.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export const readJson = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
export const format = readJson(new URL('../data/catalog/format.v1.json', import.meta.url));
export const batches = Array.from({length: format.batches}, (_, i) => String(i+1).padStart(2,'0'));
export const tokens = text => text.match(/[a-z]+/gi) ?? [];
export function modelTokens(sentence, wordId, stopWords) {
  // Filter *after* indexing. The caller supplies the versioned stop list at training time.
  const stop = new Set([...stopWords, wordId].map(word => word.toLowerCase()));
  return tokens(sentence).map((word,index) => ({word:word.toLowerCase(),index}))
    .filter(t => !stop.has(t.word));
}

const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const text = x => typeof x === 'string' && x.trim().length > 0 && x === x.trim();
const id = x => text(x) && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(x);
const word = x => text(x) && /^[a-z]+$/.test(x);
const distinct = xs => Array.isArray(xs) && xs.length > 0 && new Set(xs).size === xs.length;
const chinese = s => text(s) && /\p{Script=Han}/u.test(s);
const validDate = s => text(s) && /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);

function reporter(errors, source, path, key) {
  return (field,code,message) => errors.push({
    source, id: id(key) ? key : '-', path: field ? path+'.'+field : path, code, message
  });
}

function checkFields(row, fields, fail) {
  for (const key of fields) if (!Object.hasOwn(row,key)) fail(key,'MISSING','缺少字段');
  for (const key of Object.keys(row)) if (!fields.includes(key)) fail(key,'EXTRA','该格式不接收此字段');
}

function mark(seen, key, where, field, fail) {
  if (seen.has(key)) fail(field,'DUPLICATE','重复，第一次出现于 '+seen.get(key));
  else seen.set(key,where);
}

export function checkCatalog(catalog, source='catalog') {
  const errors=[];
  const root = reporter(errors, source, '$');
  if (!object(catalog)) {
    root('', 'FORMAT', '词表必须是对象');
    return errors;
  }
  checkFields(catalog,['catalogVersion','checkedOn','sources','words'],root);
  if (catalog.catalogVersion !== format.catalogVersion) root('catalogVersion','VERSION','词表版本不匹配');
  if (!validDate(catalog.checkedOn)) root('checkedOn','DATE','需要有效的核对日期');
  const refs = catalog.sources;
  if (!object(refs) || !text(refs.syllabus) || !/^https:\/\/cet\.neea\.edu\.cn\/.+\.pdf$/.test(refs.syllabus) ||
      !text(refs.sha256) || !/^[a-f0-9]{64}$/.test(refs.sha256) ||
      refs.dictionary !== 'https://dictionary.cambridge.org/dictionary/english/' ||
      !text(refs.constituteExtra) || !/^https:\/\/www\.oxfordlearnersdictionaries\.co\.uk\/.+\/constitute$/.test(refs.constituteExtra)) {
    root('sources','SOURCE','缺少可核对的大纲、摘要或词典来源');
  }
  const rows = catalog.words;
  if (!Array.isArray(rows)) {
    root('words','FORMAT','需要词条数组');
    return errors;
  }
  const words = new Map(), senses = new Map(), slots = new Map();
  if (rows.length !== batches.length * format.wordLevels.length) root('words','SIZE','应有 60 个词');
  for (const [i,w] of rows.entries()) {
    const path = 'words['+i+']';
    const fail = reporter(errors,source,path,w?.wordId);
    if (!object(w)) { fail('','FORMAT','词条必须是对象'); continue; }
    checkFields(w,['wordId','batch','wordLevel','entry','pdfPage','senses','distinction','levelReason','exclude'],fail);
    if (!word(w.wordId)) fail('wordId','WORD','词 ID 应为完整的小写原形');
    else mark(words,w.wordId,path,'wordId',fail);
    if (!batches.includes(w.batch)) fail('batch','BATCH','需要 01 至 20 的批次字符串');
    if (!format.wordLevels.includes(w.wordLevel)) fail('wordLevel','LEVEL','词档应为 L1、L2 或 L3');
    if (batches.includes(w.batch) && format.wordLevels.includes(w.wordLevel))
      mark(slots,w.batch+'/'+w.wordLevel,path,'wordLevel',fail);
    if (w.entry !== (w.wordId==='reference' ? 'refer' : w.wordId))
      fail('entry','SOURCE','大纲所在行与词不匹配');
    if (!Number.isInteger(w.pdfPage) || w.pdfPage<21 || w.pdfPage>148)
      fail('pdfPage','SOURCE','不在本版大纲的词表页范围内');
    for (const f of ['distinction','levelReason','exclude']) {
      if (!chinese(w[f])) fail(f,'TEXT','需写明辨析、定级或排除依据');
    }
    if (!Array.isArray(w.senses) || w.senses.length!==2) {
      fail('senses','PAIR','每词需要两个义项');
      continue;
    }
    const labels = new Map(), patterns = new Map();
    for (const [n,s] of w.senses.entries()) {
      const loc=path+'.senses['+n+']';
      const bad=reporter(errors,source,loc,w.wordId);
      if (!object(s)) { bad('','FORMAT','义项必须是对象'); continue; }
      checkFields(s,['id','pos','label','pattern'],bad);
      if (!id(s.id) || !/^[a-z]+\.[a-z][a-z0-9-]*$/.test(s.id) || s.id.split('.')[0]!==w.wordId)
        bad('id','SENSE','义项 ID 必须属于该词');
      if (id(s.id)) mark(senses,s.id,loc,'id',bad);
      if (!format.partsOfSpeech.includes(s.pos)) bad('pos','POS','不支持的词性');
      if (!chinese(s.label)) bad('label','TEXT','缺少中文释义');
      else mark(labels,s.label,loc,'label',bad);
      if (!text(s.pattern) || !tokens(s.pattern.toLowerCase()).includes(w.wordId))
        bad('pattern','PATTERN','搭配中需要出现该词原形');
      else mark(patterns,s.pattern.toLowerCase(),loc,'pattern',bad);
    }
  }
  for (const b of batches) for (const level of format.wordLevels) {
    if (!slots.has(b+'/'+level)) root('words','SLOT','批次 '+b+' 缺少 '+level);
  }
  // A reordered list or an edited label must not silently reassign a stored sense.
  if (!errors.length) {
    const mapping=rows.map(w=>[w.wordId,w.batch,w.wordLevel,w.pdfPage,w.entry,
      w.senses.map(s=>s.id+'/'+s.pos).sort()].join('|')).sort();
    const hash=createHash('sha256').update(mapping.join('\n')).digest('hex');
    if (hash!==format.catalogMappingSha256)
      root('words','MAPPING','与已核对的 v1 词、义项、词性、批次、词档或大纲页不一致，请检查版本');
  }
  return errors;
}

function checkPractice(row, entry, words, fail) {
  if (!id(row.questionId)) fail('questionId','ID','需要有效题号');
  const choices = row.choiceIds;
  if (!distinct(choices) || choices.length!==2 || !choices.includes(row.correctSense) ||
      !entry?.senses.every(s=>choices.includes(s.id)))
    fail('choiceIds','CHOICES','选项必须是本词的两个不同义项，并包含正确义');
  if (!Object.keys(format.perSense.practice).includes(row.questionLevel))
    fail('questionLevel','LEVEL','题档应为 Q1、Q2 或 Q3');
  if (!distinct(row.roles) || !row.roles.every(r=>format.roles.includes(r)))
    fail('roles','ROLES','需要非空、不重复的合法练习角色');
  const guided=Array.isArray(row.roles) && row.roles.includes('guided');
  if (guided ? !chinese(row.hint) : row.hint!==null)
    fail('hint','HINT','引导角色必须有中文提示，其他题使用 null');
  for (const f of ['scene','translation','explanation']) {
    if (!chinese(row[f])) fail(f,'TEXT','需要填写中文内容');
  }
  const cues = row.cueIndices;
  if (!distinct(cues)) {
    fail('cueIndices','CUES','至少一个参考位置，且不能重复');
    return;
  }
  if (!Array.isArray(row.cueWords) || row.cueWords.length!==cues.length) {
    fail('cueWords','CUE_WORD','每个位置都要有对应的原词');
    return;
  }
  for (const [i,index] of cues.entries()) {
    if (!Number.isInteger(index) || index<0 || index>=words.length || index===row.targetIndex)
      fail('cueIndices['+i+']','CUE_INDEX','线索越界、不是整数或选中了目标位置');
    else if (words[index]!==row.cueWords[i])
      fail('cueWords['+i+']','CUE_WORD','与原句位置 '+index+' 的单词不符');
  }
}

// All inputs share the same ID and group registries, including separate batch files.
export function checkData(catalog, datasets, {catalogPath,complete}={}) {
  const errors=checkCatalog(catalog,catalogPath);
  if (errors.length) return {errors};
  const index=new Map(catalog.words.map(w=>[w.wordId,w]));
  const sentences=new Map(), questions=new Map(), groups=new Map(), normalized=new Map();
  const practiceLevels=Object.keys(format.perSense.practice);
  const purposes=Object.keys(format.perSense.corpus);
  const counts=Object.fromEntries(['practice',...purposes].map(k=>[k,0]));
  const quota=new Map();
  const matrix=Object.fromEntries(format.wordLevels.map(level=>[
    level, Object.fromEntries(practiceLevels.map(q=>[q,0]))
  ]));
  for (const {source,kind,rows} of datasets) {
    const practice=kind==='practice';
    if (!Object.hasOwn(format.perSense,kind) || !Array.isArray(rows) || !rows.length) {
      reporter(errors,source,'$')('','FORMAT','需要非空的练习或语料数组');
      continue;
    }
    const fields=practice ? [...format.commonFields,...format.practiceFields] : format.commonFields;
    for (const [i,r] of rows.entries()) {
      const path='['+i+']', where=source+path;
      const fail=reporter(errors,source,path,r?.questionId ?? r?.sentenceId);
      if (!object(r)) { fail('','FORMAT','记录必须是对象'); continue; }
      const before=errors.length;
      checkFields(r,fields,fail);
      for (const f of ['schemaVersion','catalogVersion']) {
        if (r[f]!==format[f]) fail(f,'VERSION','格式或词表版本不匹配');
      }
      if (practice ? r.purpose!=='practice' : !purposes.includes(r.purpose))
        fail('purpose','PURPOSE','与文件用途不匹配');
      if (!id(r.sentenceId)) fail('sentenceId','ID','缺少有效句子 ID');
      else mark(sentences,r.sentenceId,where,'sentenceId',fail);
      if (!id(r.groupId)) fail('groupId','ID','缺少有效句型组 ID');
      else if (groups.has(r.groupId) && groups.get(r.groupId).purpose!==r.purpose) {
        fail('groupId','GROUP_LEAK','与 '+groups.get(r.groupId).where+' 跨用途共用句型组');
      } else groups.set(r.groupId,{purpose:r.purpose,where});
      const entry=index.get(r.wordId);
      if (!entry) fail('wordId','WORD','词表中不存在此单词');
      if (entry && r.batch!==entry.batch) fail('batch','BATCH','词表中该词的批次为 '+entry.batch);
      if (!entry?.senses.some(s=>s.id===r.correctSense))
        fail('correctSense','SENSE','正确义不属于目标词');
      const pieces=text(r.sentence) ? tokens(r.sentence) : [];
      if (!pieces.length) fail('sentence','TEXT','缺少有效英文原句');
      else {
        const normalizedSentence=r.sentence.toLowerCase().replace(/\s+/g,' ').replace(/[.?!。！？]+$/,'').trim();
        mark(normalized,normalizedSentence,where,'sentence',fail);
      }
      if (!Number.isInteger(r.targetIndex) || !pieces[r.targetIndex] ||
          pieces[r.targetIndex].toLowerCase()!==r.wordId)
        fail('targetIndex','TARGET','该位置未指向目标词原形，位置从 0 开始');
      if (practice) {
        if (id(r.questionId)) mark(questions,r.questionId,where,'questionId',fail);
        checkPractice(r,entry,pieces,fail);
      }
      if (errors.length!==before) continue;
      counts[r.purpose]++;
      if (practice) matrix[entry.wordLevel][r.questionLevel]++;
      const bucket=practice ? r.questionLevel : r.purpose;
      const cell=r.correctSense+'/'+bucket;
      quota.set(cell,(quota.get(cell)??0)+1);
      if (quota.get(cell)>format.perSense[kind][bucket])
        fail(practice?'questionLevel':'purpose','QUOTA','已超过单义配额 '+cell);
    }
  }
  // Small development fixtures check structure and caps. Full releases must fill every slot.
  if (complete) {
    if (!['practice','corpus','all'].includes(complete)) throw new Error('完整检查仅支持 practice、corpus 或 all');
    const limits=complete==='all' ? {...format.perSense.practice,...format.perSense.corpus} : format.perSense[complete];
    for (const entry of index.values()) for (const s of entry.senses) {
      for (const [bucket,expected] of Object.entries(limits)) {
        const found=quota.get(s.id+'/'+bucket)??0;
        if (found<expected) reporter(errors,'quota',s.id,entry.wordId)(bucket,'MISSING_QUOTA',
          '只有 '+found+' 条，需要 '+expected+' 条');
      }
    }
  }
  return {errors,counts,matrix};
}
