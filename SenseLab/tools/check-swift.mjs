// Optional Foundation-only check on a host with a Swift compiler. No simulator needed.
import { spawn } from 'node:child_process';
import { mkdtempDisposableSync,readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { start } from '../server/src/http.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
async function run(exe,args,env=process.env) {
  const task=spawn(exe,args,{cwd:root,env,stdio:'inherit'});
  const [code]=await once(task,'exit');
  if (code!==0) throw new Error(exe+' 退出码 '+code);
}
const temp=mkdtempDisposableSync(join(tmpdir(),'sense-swift-'));
let app;
try {
  const domain='ios/SenseLab/Domain';
  const sources=readdirSync(join(root,domain)).filter(f=>f.endsWith('.swift')).map(f=>join(domain,f));
  const binary=join(temp.path,'checks');
  await run('swiftc',['-swift-version','5','-module-cache-path',join(temp.path,'modules'), ...sources,
    'ios/SenseLab/Services/Sync.swift','ios/SenseLabTests/ReferenceChecks.swift','ios/Checks/Runner.swift','-o',binary]);
  app=await start({filename:':memory:',demo:true});
  await run(binary,[],{...process.env,SENSELAB_TEST_URL:app.url+'/v2/'});
  console.log('PASS Swift core + URLSession + SQLite');
} finally {
  await app?.close();
  temp.remove();
}
