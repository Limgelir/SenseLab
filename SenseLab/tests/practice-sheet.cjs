// Local file only. An isolated browser context keeps synthetic answers out of the user's log.
const assert=require('node:assert/strict');
const { chromium }=require('playwright');
const { pathToFileURL }=require('node:url');
const { resolve }=require('node:path');

async function main(){
  const binary=process.env.SENSELAB_TEST_BROWSER;
  const browser=await chromium.launch({headless:true,...(binary?{executablePath:binary}:
    process.platform==='win32'?{channel:'msedge'}:{})});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:880},acceptDownloads:true});
    const issues=[];
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>issues.push(e.message));
    page.on('console',m=>{if(m.type()==='error') issues.push(m.text());});
    await page.route(/^https?:/,r=>{issues.push('unexpected network');return r.abort();});
    const el=s=>page.locator(s);
    await page.goto(pathToFileURL(resolve(__dirname,'../docs/3.2-人工抽查.html')).href);
    assert.equal(await el('#dots button').count(),9);
    assert.equal(await el('#batch option').count(),20);
    assert.ok(await el('#answer').isHidden());
    assert.ok(await el('#reveal').isDisabled());
    assert.equal(await el('#sentence strong').innerText(),'interest');
    assert.doesNotMatch(await el('body').innerText(),/参考选项|银行对学生/);
    const token=name=>el('#sentence').getByRole('button',{name,exact:true});
    if(process.argv.includes('--preview')) await page.screenshot({path:resolve(__dirname,'../data/batches/practice/.cache/preview.png')});
    await el('#choices button').first().click();
    assert.ok(await el('#reveal').isDisabled());
    await token('bank').click();
    await token('loans').click();
    await token('student').click();
    assert.equal(await el('.picked').count(),2);
    assert.match(await el('#alert').innerText(),/最多/);
    await token('loans').click();
    await el('#reveal').click();
    assert.match(await el('#verdict').innerText(),/词义一致.*命中/);
    assert.equal(await el('.proof').count(),2);
    assert.equal(await el('.picked').count(),1);
    assert.match(await el('#status').innerText(),/已审核 0 /);
    await el('#pass').click();
    await el('#next').click();
    assert.ok(await el('#answer').isHidden());
    await el('#choices button').last().click();
    await token('The').click();
    await el('#reveal').click();
    assert.match(await el('#verdict').innerText(),/词义不同.*依据不同/);
    await el('#flag').click();
    assert.match(await el('#alert').innerText(),/原因/);
    await el('#note').fill('合成测试意见');
    await el('#flag').click();
    await page.reload();
    assert.match(await el('#status').innerText(),/已审核 2 .*返工 1/);
    await el('#pending').click();
    assert.match(await el('#tag').innerText(),/第 3 题/);
    await el('#batch').selectOption('20');
    await el('#dots button').last().click();
    assert.equal(await el('#word').innerText(),'contract');
    assert.ok(await el('#next').isDisabled());
    for(const width of [1280,768,393,320]){
      await page.setViewportSize({width,height:800});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    await el('#batch').selectOption('01');
    await el('#next').click();
    assert.equal(await el('#note').inputValue(),'合成测试意见');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const [file]=await Promise.all([page.waitForEvent('download'),el('#export').click()]);
    const chunks=[];
    for await(const data of await file.createReadStream()) chunks.push(data);
    const report=JSON.parse(Buffer.concat(chunks).toString());
    assert.equal(report.packSha256,require('../data/packs/practice.v2.manifest.json').packSha256);
    assert.equal(report.rows.length,180);
    assert.equal(report.rows[0].status,'pass');
    assert.equal(report.rows[1].status,'flag');
    assert.equal(report.rows[1].note,'合成测试意见');
    assert.equal(report.rows[2].selectedSense,null);
    assert.equal(report.rows[2].correctSense,undefined);
    const {auditLog}=await import('../tools/practice-sample.mjs');
    const {release}=await import('../tools/practice-release.mjs');
    const result=auditLog(release(resolve(__dirname,'../data')),report);
    assert.deepEqual([result.passed,result.unresolved,result.flags.length,result.different],[1,178,1,1]);
    await el('#note').fill('修改后的意见');
    assert.match(await el('#status').innerText(),/已审核 1 .*返工 0/);
    assert.deepEqual(issues,[]);
    console.log('PASS 本地抽查 · 答前隐藏、选词上限、命中与错选、独立复核、返工、刷新、跨批、四宽度、180 条导出，无外联或脚本错误');
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
