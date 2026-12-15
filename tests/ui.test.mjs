import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {openPanel} from './host.mjs';

const html = readFileSync('plugin/bin/panel.html', 'utf8');

test('the progress pane never submits a chat message', () => {
  // Check the app source because the bundled SDK defines its own sendMessage method.
  assert.doesNotMatch(readFileSync('src/panel.js', 'utf8'), /\.\s*sendMessage\s*\(/);
});

for (const width of [320, 480]) {
  for (const dark of [false, true]) {
    test(`progress only, ${width}px, ${dark ? 'dark' : 'light'}: empty → running → done`, async t => {
      const p = await openPanel({html, pane: true, data: {ready: true, runs: []}, width, dark});
      t.after(() => p.browser.close());
      p.page.setDefaultTimeout(4000);
      const f = p.frame;
      async function checkPane() {
        assert.equal(await f.locator('input, textarea, select, form, [contenteditable="true"]').count(), 0);
        assert.doesNotMatch(await f.innerText('body'), /只读检查|联网调研|修改测试|任务类型|独立页面|选择模式|\b(inspect|research|edit)\b/i);
        assert.ok(await f.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          'the progress pane must not scroll horizontally');
        assert.deepEqual(p.messages, []);
        assert.deepEqual(p.errors, []);
      }

      assert.equal(await f.locator('details').count(), 0);
      assert.match(await f.innerText('body'), /还没有|暂无|等待|尚无|尚未|暂时没有|空闲|未开始|没有任务/);
      await checkPane();

      const unsafe = 'src/<img data-injected src=x onerror=bad()>.py';
      const long = 'tests/' + 'long_filename_'.repeat(7) + '.py';
      const run = {
        id: 'one', project: '示例工程', start: Date.now() - 25000, end: null, mode: 'edit',
        commands: 4, failures: 0, searches: 1, status: 'running', files: ['src/lib.py', unsafe, long],
      };
      await p.update({ready: true, runs: [run]});
      const first = f.locator('details').first();
      await first.locator('summary').waitFor();
      assert.equal(await first.evaluate(el => el.open), true, 'latest task opens without a click');
      assert.match(await first.innerText(), /示例工程/);
      assert.match(await first.innerText(), /执行中|运行中|进行中|处理中/);
      assert.ok((await first.innerText()).includes('src/lib.py'));
      assert.ok((await first.innerText()).includes(unsafe), 'filename should be rendered as literal text');
      assert.equal(await f.locator('[data-injected]').count(), 0);
      await checkPane();

      await p.update({ready: true, runs: [{...run, status: 'done', end: Date.now(), files: ['src/final.py']}]});
      assert.equal(await f.locator('details[open]').count(), 1);
      assert.match(await first.innerText(), /已返回|已完成|已结束/);
      assert.doesNotMatch(await first.innerText(), /执行中|运行中|进行中|处理中/);
      assert.ok((await first.innerText()).includes('src/final.py'));
      assert.ok(!(await first.innerText()).includes('src/lib.py'));
      await checkPane();
    });
  }
}

test('confirmed model, override, runtime routing, timeline, tokens and history are interactive',async t=>{
  const start=Date.now()-40000;
  const older={id:'old',project:'旧项目',mode:'inspect',start:start-30000,end:start-10000,commands:1,failures:0,searches:0,files:[],status:'done'};
  const focus={...older,id:'current',project:'示例',start,end:start+32700,mode:'edit',live:true,
    requested:{model:'gpt-6.2-sol',effort:'high',tier:'default'},
    runtime:{model:'gpt-6.3-astra',effort:'xhigh',tier:'priority'},reroutes:['gpt-6.2-sol','gpt-6.3-astra'],
    usage:{total:1020,input:1000,cached:750,output:20,reasoning:4,context:100,window:1000},
    commands:2,unknown:0,failures:1,tools:1,searches:1,files:['foo.py'],
    changes:[{path:'foo.py',kind:'update',added:2,removed:1}],
    events:[{kind:'command',status:'error',start:start+100,end:start+520,exit:1},
        {kind:'file',status:'ok',start:start+550,end:start+1120},
        {kind:'search',status:'ok',start:start+1121,end:start+2210}]};
  const p=await openPanel({html,width:320,height:830,data:{ready:true,runs:[older,focus]}});
  t.after(()=>p.browser.close());
  p.page.setDefaultTimeout(4000);
  const f=p.frame;
  const active=f.locator('details[data-id=current]');
  const summary=await active.locator('summary').innerText();
  assert.match(summary,/gpt-6.3-astra/);
  assert.match(summary,/xhigh/);
  assert.match(summary,/Fast 开/);
  assert.doesNotMatch(summary,/6.2-sol/);
  assert.match(await active.innerText(),/gpt-6.2-sol → gpt-6.3-astra/);
  assert.match(await active.innerText(),/1,020/);
  assert.match(await active.innerText(),/75%/);
  assert.match(await active.innerText(),/20%/);
  assert.match(await active.innerText(),/10%/);
  assert.match(await active.innerText(),/\+2/);
  assert.equal(await active.locator('.mark').count(),3);
  await active.locator('.logtoggle').click();
  assert.match(await active.locator('.log').innerText(),/退出码 1/);
  await p.update({ready:true,runs:[{...focus,searches:2},older]});
  assert.equal(await active.locator('.log').isVisible(),true);
  await f.locator('.chart button').first().click();
  const previous=f.locator('details[data-id=old]');
  assert.ok(await previous.evaluate(n=>n.open));
  assert.match(await previous.innerText(),/未记录/);
  assert.doesNotMatch(await previous.innerText(),/Fast|xhigh|astra/);
  await p.update({ready:true,runs:[{...focus,runtime:null,reroutes:[],usage:{input:0,cached:0,output:0,reasoning:0,total:0,window:0,context:0}},older]});
  assert.match(await active.locator('summary').innerText(),/未确认/);
  assert.doesNotMatch(await active.locator('summary').innerText(),/Fast|xhigh|gpt/);
  assert.match(await active.innerText(),/请求值/);
  assert.doesNotMatch(await active.innerText(),/NaN|Infinity/);
  await p.update({ready:true,runs:[{...focus,runtime:{model:'a'.repeat(95),effort:'xhigh',tier:'default'}}]});
  assert.match(await active.locator('summary').innerText(),/Fast 关/);
  assert.ok(await f.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.deepEqual(p.messages,[]);
  assert.deepEqual(p.errors,[]);
});
