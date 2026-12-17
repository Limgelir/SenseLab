import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { batches, checkData, format, readJson, tokens } from './catalog.mjs';

const here = relative => fileURLToPath(new URL(relative,import.meta.url));
const example = kind => here('../data/fixtures/3.1/'+kind+'.json');
const defaultCatalog = here('../data/catalog/words.v1.json');

function describe(w, sources) {
  console.log('\n'+w.batch+'  '+w.wordLevel+'  '+w.wordId+'  大纲 PDF 第 '+w.pdfPage+' 页，查 '+w.entry);
  for (const s of w.senses) console.log('  '+s.id+'  '+s.pos+'. '+s.label+' · '+s.pattern);
  console.log('  辨析  '+w.distinction+'\n  定级  '+w.levelReason+'\n  排除  '+w.exclude);
  console.log('  '+sources.syllabus+'#page='+w.pdfPage+'\n  '+sources.dictionary+w.wordId);
}

function guide({words,sources,checkedOn,catalogVersion}) {
  const lines=[
    '# 词境 · 60 词辨析表',
    '',
    '词表 v'+catalogVersion+'，核对日期 '+checkedOn+'。按批次查阅，每批三档各一词。点击单词查 Cambridge Dictionary，点击页码查看[教育考试院大纲]('+sources.syllabus+'#page=20)原表。页码从 PDF 第一页开始计数，纸面印刷页码小 5。',
    '',
    '大纲词表用星号区分六级词。此处依据无星号的词目核对词形，reference 在 refer 行。两种核心用法、搭配、排除项和分档是本项目的教学选择。排除项列举一种容易误入的用法。另参考 [Oxford 对 constitute 的解释]('+sources.constituteExtra+')。',
    '',
    'n. 表示名词，v. 表示动词，adj. 表示形容词。两义展示顺序与答题选项顺序无关。具体定级理由和稳定 ID 见[词表源文件](../data/catalog/words.v1.json)，命令与字段说明见[3.1 验收单](3.1-验收单.md)。'
  ];
  const pos = s => s.pos+'. '+s.label+' · '+s.pattern;
  for (const [i,level] of format.wordLevels.entries()) {
    lines.push('','## '+level+'　'+['简单','中等','困难'][i],'',
      '| 批次 | 词与大纲 PDF 页 | 义项一 | 义项二 | 辨析与排除项 |',
      '|---|---|---|---|---|');
    const part=words.filter(w=>w.wordLevel===level).sort((a,b)=>Number(a.batch)-Number(b.batch));
    for (const w of part) {
      const link='['+w.wordId+']('+sources.dictionary+w.wordId+') · ['+w.pdfPage+']('+sources.syllabus+'#page='+w.pdfPage+')';
      lines.push(['',w.batch,link,...w.senses.map(pos),w.distinction+' 排除'+w.exclude+'。',''].join(' | ').trim());
    }
  }
  return lines.join('\n');
}

function load(path) {
  try { return readJson(path); }
  catch (err) { throw new Error(path+'  读取 JSON 失败。'+err.message); }
}

function run(){
  const {values:v}=parseArgs({options:{
    catalog:{type:'string',default:defaultCatalog},practice:{type:'string',multiple:true},corpus:{type:'string',multiple:true},
    complete:{type:'string'},batch:{type:'string'},word:{type:'string'},question:{type:'string'},
    guide:{type:'boolean'},json:{type:'boolean'},help:{type:'boolean'}
  }});
  if (v.help) {
    console.log('node tools/check-catalog.mjs [--catalog FILE] [--practice FILE] [--corpus FILE] [--complete practice|corpus|all]\n  [--batch 01 | --word interest | --question Q101 | --guide | --json]\n默认检查正式词表和开发样例。传入练习或语料文件后，只检查指定数据，文件选项可重复。');
    return;
  }
  if (['batch','word','question','guide','json'].filter(k=>v[k]!==undefined).length>1)
    throw new Error('请选择一种输出模式。');
  if (v.complete!==undefined && !['practice','corpus','all'].includes(v.complete))
    throw new Error('--complete 需要 practice、corpus 或 all。');

  const catalog=load(v.catalog);
  const demo=!v.practice && !v.corpus;
  const datasets=[];
  for (const kind of ['practice','corpus']) {
    const paths=demo ? [example(kind)] : v[kind]??[];
    for (const source of paths) datasets.push({source,kind,rows:load(source)});
  }
  const result=checkData(catalog,datasets,{catalogPath:v.catalog,complete:v.complete});
  const {errors,counts}=result;
  const info={
    ok:!errors.length, developmentExamples:demo, complete:v.complete??null,
    words:catalog?.words?.length, ...result
  };
  if (v.json) console.log(JSON.stringify(info,null,2));
  if (errors.length) {
    if (!v.json) {
      for (const e of errors.slice(0,20))
        console.error('['+e.code+'] '+e.source+' '+e.path+' ('+e.id+') '+e.message);
      console.error('FAIL 共 '+errors.length+' 个问题。'+(errors.length>20?'仅显示前 20 个，使用 --json 查看完整清单。':''));
    }
    process.exitCode=1;
    return;
  }
  if (v.json) return;
  if (v.guide) { console.log(guide(catalog)); return; }
  const words=catalog.words;
  const levels=format.wordLevels.map(l=>l+' '+words.filter(w=>w.wordLevel===l).length);
  const selected=words.filter(w=>(v.batch===undefined || w.batch===v.batch) && (v.word===undefined || w.wordId===v.word));
  if (!selected.length) throw new Error('未找到指定单词或批次。批次格式为 01～20。');
  const q=v.question===undefined ? undefined : datasets.filter(d=>d.kind==='practice')
    .map(d=>d.rows.find(row=>row.questionId===v.question)).find(Boolean);
  if (!q && v.question!==undefined) throw new Error('指定练习文件中没有该题号。');
  console.log('PASS 词表 v'+catalog.catalogVersion+' · '+words.length+' 词 · '+words.reduce((n,w)=>n+w.senses.length,0)+' 义 · '+batches.length+' 批 · '+levels.join(' / '));
  console.log((demo?'开发样例，不计入正式题量':'指定文件')+' · 练习 '+counts.practice+' · 训练 '+counts.train+' · 验证 '+counts.validation+' · 测试 '+counts.test);
  console.log(v.complete?'已检查全部词义的 '+v.complete+' 数量配额。':'结构与引用检查通过。未检查全库缺额或语义质量。');
  if (v.batch!==undefined || v.word!==undefined) for (const w of selected) describe(w,catalog.sources);
  if (q) {
    console.log(q.questionId+'  '+tokens(q.sentence).map((s,i)=>i+'='+s).join('  '));
    console.log('目标 '+q.targetIndex+'='+q.wordId+' · 依据 '+q.cueIndices.map((k,i)=>k+'='+q.cueWords[i]).join(' / ')+' · '+q.correctSense);
  }
}
try { run(); }
catch(err) { console.error('ERROR '+err.message); process.exitCode=2; }
