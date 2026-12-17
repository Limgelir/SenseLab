
import { batches, format, tokens } from './catalog.mjs';
import { digest, ensure } from './practice-core.mjs';

export function sample({catalog,rows},batch='all',round=1) {
  ensure(batch==='all'||batches.includes(batch),'批次应为 01～20 或 all');
  ensure(Number.isInteger(round)&&round>=1&&round<=10,'轮次应为 1～10');
  const cells=Map.groupBy(rows,r=>r.wordId+'/'+r.questionLevel);
  const out=[];
  for(const w of catalog.words) {
    if (batch!=='all'&&w.batch!==batch) continue;
    const labels=Object.fromEntries(w.senses.map(s=>[s.id,s.label]));
    for(const [i,q] of Object.keys(format.perSense.practice).entries()) {
      // Fixed by version and word. Rotate senses, then slots, so ten rounds cover the entire bank.
      const first=(parseInt(digest(w.wordId)[0],16)+i+round)%2;
      const pool=cells.get(w.wordId+'/'+q).filter(r=>r.correctSense===w.senses[first].id);
      pool.sort((a,b)=>a.questionId<b.questionId?-1:1);
      const r=pool[Math.floor((round-1)/2)];
      out.push({...r,wordLevel:w.wordLevel,options:r.choiceIds.map(id=>labels[id]),answer:r.choiceIds.indexOf(r.correctSense)});
    }
  }
  return out;
}

export function printSample(items,reveal) {
  return items.map(r=>{
    const title=`${r.batch} · ${r.wordLevel}/${r.questionLevel} · ${r.wordId}`;
    const question=title+'\n'+r.sentence+'\nA. '+r.options[0]+'    B. '+r.options[1];
    if (!reveal) return question;
    return question+'\n'+r.questionId+'  '+('AB'[r.answer])+'  '+r.options[r.answer]+
      '  依据 '+r.cueWords.map((w,i)=>w+'['+r.cueIndices[i]+']').join(' / ')+
      '\n'+r.translation+' '+r.explanation+(r.hint?'\n引导时显示　'+r.hint:'');
  }).join('\n\n');
}

export function renderSheet(template,verified) {
  const data={hash:verified.manifest.packSha256,questions:sample(verified)};
  return template.replace('/*SAMPLE_DATA*/null',()=>JSON.stringify(data).replace(/</g,'\\u003c'));
}

// Human review is separate from the AI decisions and cannot modify the published pack.
export function auditLog(verified,log) {
  const items=sample(verified);
  ensure(log?.packSha256===verified.manifest.packSha256,'抽查版本与题包不符');
  ensure(Array.isArray(log.rows)&&log.rows.length===items.length,'抽查文件应含 180 行');
  const flags=[];
  let passed=0,unresolved=0,different=0;
  for(const [i,q] of items.entries()){
    const r=log.rows[i],id=q.questionId;
    ensure(r?.questionId===id && r.batch===q.batch && r.word===q.wordId &&
      r.level===q.questionLevel && r.wordLevel===q.wordLevel,'抽查题号或顺序不符，预期 '+id);
    if (r.selectedSense===null && r.status==null){unresolved++;continue;}
    const size=tokens(q.sentence).length;
    ensure([0,1].includes(r.choice) && r.selectedSense===q.choiceIds[r.choice] &&
      r.correctSense===q.correctSense && JSON.stringify(q.cueIndices)===JSON.stringify(r.cueIndices) &&
      Number.isFinite(Date.parse(r.answeredAt)) && Array.isArray(r.indices) &&
      [1,2].includes(r.indices.length) && new Set(r.indices).size===r.indices.length &&
      r.indices.every(n=>Number.isInteger(n)&&n>=0&&n<size&&n!==q.targetIndex),id+' 答卷记录异常');
    if (r.choice!==q.answer || !r.indices.some(n=>q.cueIndices.includes(n))) different++;
    if(r.status==null){unresolved++;continue;}
    ensure(['flag','pass'].includes(r.status) && Date.parse(r.checkedAt)>=Date.parse(r.answeredAt),id+' 审核记录异常');
    if(r.status==='pass')passed++;
    else {
      ensure(typeof r.note==='string'&&r.note.trim(),id+' 缺少返工原因');
      flags.push({batch:r.batch,questionId:id,reason:r.note});
    }
  }
  return {passed,unresolved,flags,different};
}
