import { readFileSync,writeFileSync,mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { standardPack } from '../server/src/pack-v2.mjs';
import { offline } from './offline-v2.mjs';
import { reviews } from '../server/src/engine-v2.mjs';
import { json } from './practice-core.mjs';
import assert from 'node:assert/strict';

export function buildCases() {
  const pack=standardPack();
  const mixed={profileId:'MIX',steps:[]}, smart={profileId:'SPACED',steps:[]};
  const money={mode:'fixed',wordId:'interest',wordLevel:'L1',questionLevel:'Q3',targetSense:'interest.money'};
  const duty={mode:'fixed',wordId:'assume',wordLevel:'L3',questionLevel:'Q1',targetSense:'assume.accept'};
  const resume=wordId=>({mode:'smart',wordId});
  function run(fixture,script) {
    const client=offline(':memory:',fixture.profileId);
    try {
      for (const [select,time,kind='pass'] of script) {
        const selection={...select,selectedAt:'2026-12-'+time+':00Z'};
        const card=client.next(selection);
        const q=pack.questions.get(card.questionId);
        const chosenSense=kind==='wrong'?q.choiceIds.find(x=>x!==q.correctSense):q.correctSense;
        fixture.steps.push(client.answer(selection,{
          eventId:`5e550035-8db1-4846-b171-${fixture===mixed?'1':'2'}000000000${String(fixture.steps.length+1).padStart(2,'0')}`,
          chosenSense,cueIndices:kind==='pass'?q.cueIndices.slice(0,1):[],
          answeredAt:selection.selectedAt.replace(':00Z',':15Z')
        }));
      }
      fixture.reviews=reviews(pack,client.state());
    } finally { client.close(); }
  }
  run(mixed,[
    [money,'12T15:55','wrong'],[duty,'12T15:56','weak'],
    [resume('interest'),'12T15:57'],[resume('assume'),'12T15:58'],
    [resume('interest'),'12T15:59'],[resume('assume'),'12T16:00']
  ]);
  const auto={mode:'smart'};
  run(smart,[
    [{...auto,targetSense:'issue.topic'},'10T12:00'],[auto,'10T12:01'],
    [auto,'11T01:00'],[auto,'14T01:00'],[auto,'21T01:00','wrong'],[auto,'21T01:01']
  ]);
  const first=mixed.steps[0];
  const http={
    header:{'X-Profile-ID':'MIX','Content-Type':'application/json'},
    preview:{path:'/v2/next?'+new URLSearchParams(first.request.selection),
      body:{lastSequence:0,selection:first.request.selection,card:first.expected.card}},
    submit:{path:'/v2/attempts',status:200,...first},
    errors:[
      {after:0,request:{...first.request,cueIndices:[999]},status:422,expected:{code:'INVALID_ATTEMPT',field:'cueIndices'}},
      {after:1,request:{...first.request,chosenSense:'interest.money'},status:409,expected:{code:'EVENT_CONFLICT',lastSequence:1}},
      {after:6,request:{...first.request,eventId:'5e550035-8db1-4846-b171-100000000008',sequence:8},
        status:409,expected:{code:'SEQUENCE_GAP',lastSequence:6}}
    ]
  };
  return {'paths.v2.json':{apiVersion:2,packVersion:2,ruleVersion:pack.manifest.ruleVersion,
    packSha256:pack.manifest.packSha256,profiles:[mixed,smart]},'http.v2.json':http};
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const dest=new URL('../data/fixtures/3.5/',import.meta.url);
  const check=process.argv.includes('--check');
  if (!check) mkdirSync(dest,{recursive:true});
  for(const [name,value] of Object.entries(buildCases())) {
    const url=new URL(name,dest);
    if (check) assert.deepEqual(JSON.parse(readFileSync(url,'utf8')),value);
    else writeFileSync(url,json(value));
    console.log('PASS',name);
  }
}
