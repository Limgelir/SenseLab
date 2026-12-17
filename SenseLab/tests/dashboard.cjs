// Optional end-to-end test, using a fresh local SQLite file and actual CLI processes.
const { chromium } = require('playwright');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: wait } = require('node:timers/promises');
const { resolve,join } = require('node:path');
const { tmpdir } = require('node:os');
const { mkdirSync,mkdtempSync,existsSync,unlinkSync,rmdirSync } = require('node:fs');
const assert = require('node:assert/strict');
const execute = promisify(execFile);

async function main(){
  const { start }=await import('../server/src/http.mjs');
  const dir=mkdtempSync(join(tmpdir(),'senselab-ui-'));
  const filename=join(dir,'test.sqlite');
  const shots=resolve(__dirname,'../docs/preview');
  const save=process.argv.includes('--shots');
  let app,browser;
  try {
    if(save) mkdirSync(shots,{recursive:true});
    app=await start({filename,demo:true});
    const origin=app.url,port=new URL(origin).port;
    const replay=async (...args)=>{
      const {stdout}=await execute(process.execPath,[resolve(__dirname,'../tools/replay.mjs'),'--port',port,...args],
        {windowsHide:true,timeout:12000});
      console.log(stdout.trim());
      return stdout;
    };
    const path=process.env.SENSELAB_TEST_BROWSER;
    browser=await chromium.launch({headless:true,...(path ? {executablePath:path} :
      process.platform==='win32' ? {channel:'msedge'} : {})});
    const page=await browser.newPage({viewport:{width:1366,height:900},timezoneId:'Asia/Hong_Kong'});
    page.setDefaultTimeout(7500);
    const issues=[];
    page.on('pageerror',e=>issues.push(e.message));
    page.on('request',req=>{if(req.method()!=='GET' || new URL(req.url()).origin!==origin) issues.push(req.url());});
    const snap=name=>save && page.screenshot({path:join(shots,name+'.png'),fullPage:true});
    const checkWidth=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    const expectText=async(id,value)=>page.waitForFunction(([id,value])=>document.querySelector(id).textContent===value,[id,value]);
    await page.goto(app.url+'/demo',{waitUntil:'domcontentloaded'});
    await expectText('#connection','实时连接');await expectText('#saved','0');
    assert.equal(await page.locator('article').count(),3);
    await checkWidth();
    await replay('--first');
    await expectText('#saved','3');
    assert.deepEqual(await page.locator('article .pending b').allTextContents(),['Q102','Q103','Q104']);
    await expectText('#correct','2');await expectText('#finished','0 / 3');
    await snap('server-first');
    const next=await replay();
    assert.match(next,/新增 5 条，重复 3 条/);
    await expectText('#saved','8');await expectText('#correct','7');await expectText('#finished','3 / 3');
    assert.equal(await page.locator('tbody tr').count(),8);
    await snap('server-complete');
    for(const [key,count] of [['B',2],['C',3],['A',3],['全部',8]]) {
      await page.getByRole('button',{name:key,exact:true}).click();
      assert.equal(await page.locator('tbody tr').count(),count);
      if(key!=='全部') for(const txt of await page.locator('tbody td:first-child').allTextContents()) assert.ok(txt.startsWith(key));
    }
    assert.match(await replay(),/新增 0 条，重复 8 条/);
    await expectText('#saved','8');
    for(const width of [1024,790,393,320]) {
      await page.setViewportSize({width,height:800});await checkWidth();
    }
    await page.setViewportSize({width:1366,height:900});
    await app.close();app=null;
    await expectText('#connection','连接中断，正在重连');
    await expectText('#saved','8');
    // Leave enough time for a reconnect to hit a closed port, as during a manual restart.
    await wait(5000);
    await expectText('#connection','连接中断，正在重连');
    await expectText('#saved','8');
    app=await start({port:Number(port),filename,demo:true});
    await expectText('#connection','实时连接');await expectText('#saved','8');
    assert.equal(await page.locator('tbody tr').count(),8);
    await replay('--check');
    await page.reload({waitUntil:'domcontentloaded'});
    await expectText('#saved','8');
    assert.deepEqual(issues,[]);
    console.log('PASS 真实 CLI 回放、三条首题路径、计数、筛选、重发、五种宽度、停服重连、刷新与只读检查');
  } finally {
    await browser?.close(); await app?.close();
    for(const suffix of ['','-shm','-wal','-journal']) if(existsSync(filename+suffix)) unlinkSync(filename+suffix);
    rmdirSync(dir);
  }
}
main().catch(err=>{console.error(err);process.exitCode=1});
