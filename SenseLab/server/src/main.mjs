import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { start } from './http.mjs';

try {
  const { values } = parseArgs({options:{
    port:{type:'string',default:'8787'}, db:{type:'string'}, demo:{type:'boolean',default:false}
  }});
  if (!/^\d+$/.test(values.port) || Number(values.port)>65535) throw new Error('端口应在 0 到 65535 之间。');
  const filename = values.db ? resolve(values.db)
    : fileURLToPath(new URL(values.demo ? '../var/demo.sqlite' : '../var/senselab.sqlite', import.meta.url));
  const service = await start({port:Number(values.port),filename,demo:values.demo});
  console.log('词境服务已启动  ' + service.url + '/health');
  console.log('SQLite  ' + filename);
  if (values.demo) console.log('演示面板  ' + service.url + '/demo');
  if (!service.multi) console.log('旧库保留 v1。要启用 v2，请用 tools/upgrade.mjs 另存升级副本。');
  else if (values.demo) console.log('多词观察台  ' + service.url + '/demo/v2');
  console.log('按 Ctrl+C 停止服务。');
  let stopping=false;
  async function shutdown() {
    if (stopping) return;
    stopping=true;
    await service.close();
    if (process.connected) process.disconnect();
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  if (process.send) {
    process.on('message',msg=>{ if (msg==='stop') shutdown(); });
    process.on('disconnect',shutdown);
    process.send({url:service.url});
  }
} catch(err) {
  console.error(err.code==='EADDRINUSE' ? '端口已被占用，请改用 --port 指定空闲端口。' : err.message);
  process.exitCode=1;
}
