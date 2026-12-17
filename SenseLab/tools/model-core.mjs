// Portable inference. No filesystem, practice answers, catalog labels or example IDs in this module.
// Keep all helpers local so the exact same function can run in the single-file Windows demo.
export function createPredictor(model,settings) {
  const stop=new Set(settings.stopWords);
  const structural=new Set(settings.structureWords);
  const round=n=>Math.round(n*1e12)/1e12;
  const alphabet=s=>s.match(/[a-z]+/gi)??[];
  const refuse=(reason,extra={})=>({status:'abstain',reason,sense:null,cues:[],scores:null,gap:null,...extra});

  return function predict(sentence,word){
    if(typeof word!=='string'||!/^[a-z]+$/i.test(word.trim()))return refuse('unsupported');
    const wordId=word.trim().toLowerCase();
    if(!Object.hasOwn(model.words,wordId))return refuse('unsupported');
    const surface=alphabet(typeof sentence==='string'?sentence:'');
    const pieces=surface.map(w=>w.toLowerCase());
    const target=pieces.indexOf(wordId);
    if(target<0)return refuse('missing-target');
    if(target!==pieces.lastIndexOf(wordId))return refuse('ambiguous-target');
    const joined=' '+pieces.join(' ')+' ';
    if(settings.outOfScope[wordId].some(example=>joined.includes(' '+example+' ')))return refuse('outside-senses');
    const row=model.words[wordId],scores=row.logPrior.slice(),matches=[];
    const active=pieces.map((w,index)=>({w,index})).filter(t=>t.index!==target&&!stop.has(t.w));
    if(!active.some(t=>!structural.has(t.w)))return refuse('no-context');
    for(const {w,index} of active){
      const delta=index-target;
      const keys=[w];
      if(Math.abs(delta)<=settings.radius)keys.push(String(delta)+'|'+w);
      let found=false,local=0;
      for(const k of keys){
        if(!Object.hasOwn(row.weights,k))continue;
        const [a,b]=row.weights[k];
        scores[0]+=a;scores[1]+=b;
        local+=a-b;
        found=true;
      }
      if(found)matches.push({index,word:surface[index],delta:round(local),structure:structural.has(w)});
    }
    const gap=round(scores[0]-scores[1]);
    const numeric={scores:scores.map(round),gap};
    if(!matches.length)return refuse('no-match',numeric);
    const direction=Math.sign(gap);
    const support=matches.filter(m=>m.delta*direction>0)
      .sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)||a.index-b.index);
    const floor=support.some(m=>!m.structure)?settings.thresholds.margin:settings.thresholds.structure;
    if(!support.length||Math.abs(gap)<floor)return refuse('low-margin',{...numeric,floor});
    return {status:'answer',reason:null,sense:row.senses[gap>0?0:1],
      cues:support.slice(0,2).map(({word,index,delta})=>({word,index,delta})),...numeric,floor};
  };
}

// Only approved built-in text can enter formal marking. Scope and matching precede any UI feedback.
// Compare complete text and the ORIGINAL target position. Never apply this rule to arbitrary imports.
export function practiceFeedback(question,source,sentence,word,index,choice,prediction,settings){
  const normalize=value=>value.toLowerCase().trim().replace(/[.!?。！？]+$/,'').trim().replace(/\s+/g,' ');
  const formal=source==='built-in' && !!question && normalize(question.sentence)===normalize(sentence) &&
    question.wordId===word.toLowerCase() && index===question.targetIndex;
  if(!formal)return {formal:false,correct:null,answer:null,hint:prediction.status==='answer'?prediction:null};
  if(!question.choiceIds.includes(choice))return {formal:true,correct:null,answer:null,hint:null};
  const answer=question.correctSense;
  const safe=settings.practiceHints[question.wordId] && prediction.status==='answer' && prediction.sense===answer;
  return {formal:true,correct:choice===answer,answer,hint:safe?prediction:null};
}
