const {chromium}=require('playwright');const kind=process.argv[2];
const V=kind==='ipad'?{viewport:{width:1032,height:1376},deviceScaleFactor:2}:{viewport:{width:440,height:956},deviceScaleFactor:3};
const out='/tmp/frames/assets/raw/pocketgate';const pre=kind==='ipad'?'ipad-13-':'iphone-6.9-';
(async()=>{const b=await chromium.launch();const c=await b.newContext({...V,colorScheme:'dark'});const p=await c.newPage();
const W=ms=>p.waitForTimeout(ms);const shot=async k=>p.screenshot({path:`${out}/${pre}${k}.png`});
const go=async r=>{await p.evaluate(r=>{history.pushState({},'',r);dispatchEvent(new PopStateEvent('popstate'));},r);await W(3500);};
await p.goto('http://127.0.0.1:8099/');await W(1500);await p.getByText('Try the demo').click();await W(2500);
await p.getByLabel('New chat',{exact:true}).first().click();await W(2000);
const box=p.getByPlaceholder(/message/i).first();
await box.fill('The server feels sluggish. Can you take a look?');await W(300);await p.getByLabel('Send',{exact:true}).click();await W(9000);
await shot('3-approval');
if(kind!=='ipad'){await p.goBack();await W(2500);await shot('1-needs-you');await p.getByText('Review').first().click();await W(3000);}
const hb=await p.getByText('Hold to allow once').boundingBox();await p.mouse.move(hb.x+hb.width/2,hb.y+hb.height/2);await p.mouse.down();await W(2000);await p.mouse.up();await W(6000);
const send=async t=>{await box.fill(t);await W(300);await p.getByLabel('Send',{exact:true}).click();};
await send('Can we keep this from happening again?');await W(4000);await p.getByText('Sunday 3 AM').first().click();await W(1000);
const sub=p.getByText(/^(Send|Answer|Submit)/).last(); if(await sub.count()) {try{await sub.click({timeout:2000})}catch(e){}}
await W(6000);
await send('Yes, write a cleanup script for it.');await W(40000);
const j=p.getByLabel('Jump to latest');if(await j.count()){await j.first().click();await W(1500);}
await shot('4-script');
await go('/server');await shot('6-status');
await go('/server/activity');await shot('7-jobs');
await go('/sessions');await p.getByText('Why is the site slow?').first().click();await W(5000);
// On iPad the chat list stays on screen and its row says "2 steps" too, so click the chip by its full label and wait for the output it opens.
await p.getByText(/2 steps · terminal/).click();await p.getByText(/autovacuum worker/).waitFor();await W(1500);
await shot('2-steps');
await go('/connect');await shot('9-connect');
await b.close();})();
