import { fileURLToPath } from 'node:url';
import { ensure, json } from './practice-core.mjs';
import { check, build, restore, examples, sample } from './corpus-release.mjs';
import { hash } from './corpus-core.mjs';

const root=fileURLToPath(new URL('../data/',import.meta.url));
const args=process.argv.slice(2),[action='--check',value]=args;
try {
  const usage='用法 node tools/corpus.mjs [--check | --build | --word interest | --review 19 | --sample 01 | --answers 01 | --restore 01]';
  ensure(['--check','--build'].includes(action)?args.length<=1:
    ['--word','--review','--restore','--sample','--answers'].includes(action) && args.length===2,usage);
  if(action==='--build') {
    const {publish,counts,rebuilt,reused}=build(root);
    console.log(json({publish,counts,rebuilt:rebuilt.length,reused:reused.length}));
  }else if(action==='--restore') {
    console.log(json(restore(root,value)));
  }else{
    const result=check(root),{manifest,byWord,audit}=result;
    if(action==='--word') {
      ensure(Object.hasOwn(byWord,value),'词表中没有 '+value);
      console.log(json(byWord[value]));
    }else if(action==='--sample'||action==='--answers'){
      for(const r of sample(result,value,action==='--answers')){
        const label=r.label?'  ['+r.label+' · '+r.purpose+' · '+r.id+']':'';
        console.log(String(r.number).padStart(2,'0')+'  '+r.word+'  '+r.sentence+label);
      }
    }else if(action==='--review'){
      const rows=examples(result,value);
      console.log(json({batch:value,visibleChanges:rows.length,examples:rows.slice(0,4)}));
    }else{
      console.log(json({version:manifest.version,words:Object.keys(byWord).length,senses:Object.values(byWord).flat().length,
        counts:manifest.counts,groups:manifest.groups,excluded:audit.excluded,changes:audit.changes,
        changedIds:audit.changedIds,unresolved:audit.unresolved.length,remaining:audit.remaining,
        manifestSha256:hash(manifest),testSha256:manifest.files['sealed/test.json'],sealed:'SHA-256 only'}));
    }
  }
} catch(error) {console.error(error.message);process.exitCode=1;}
