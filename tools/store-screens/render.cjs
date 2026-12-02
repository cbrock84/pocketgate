const {chromium}=require('playwright');
const [scheme,kind]=process.argv.slice(2);
const V=kind==='ipad'?{viewport:{width:1032,height:1376},deviceScaleFactor:2}:{viewport:{width:440,height:956},deviceScaleFactor:3};
const out=`shots/${kind}-${scheme}`;require('fs').mkdirSync(out,{recursive:true});
(async()=>{const b=await chromium.launch();const c=await b.newContext({...V,colorScheme:scheme});const p=await c.newPage();
const W=ms=>p.waitForTimeout(ms);
await p.goto('http://127.0.0.1:8099/');await W(1200);await p.getByText('Try the demo').click();await W(2500);
// approval chat
await p.getByText('New chat').last().click();await W(2000);
const box=p.getByPlaceholder(/message/i).first();
await box.fill('The server feels sluggish. Can you take a look?');await W(300);await p.getByLabel('Send',{exact:true}).click();await W(9000);
await p.screenshot({path:`${out}/3-approval.png`});
if(kind!=='ipad'){await p.goBack();await W(2500);await p.screenshot({path:`${out}/1-needs-you.png`});await p.getByText('Review').first().click();await W(3000);}
else await p.screenshot({path:`${out}/1-needs-you.png`});

const hb=await p.getByText('Hold to allow once').boundingBox();await p.mouse.move(hb.x+hb.width/2,hb.y+hb.height/2);await p.mouse.down();await W(2000);await p.mouse.up();await W(5000);
const send=async t=>{await box.fill(t);await W(300);await p.getByLabel('Send',{exact:true}).click();};
await send('Can we keep this from happening again?');await W(4000);await p.getByText('Sunday 3 AM').first().click();await W(1000);
const sub=p.getByText(/^(Send|Answer|Submit)/).last(); if(await sub.count()) {try{await sub.click({timeout:2000})}catch(e){}}
await W(6000);
await send('Yes, write a cleanup script for it.');await W(40000);
const j=p.getByLabel('Jump to latest');if(await j.count()){await j.first().click();await W(1500);}
await p.screenshot({path:`${out}/4-script.png`});
console.log((await p.innerText('body')).slice(-700));
await p.goto('http://127.0.0.1:8099/sessions');await W(2500);
await p.getByText('Why is the site slow?').first().click();await W(5000);await p.getByText(/2 steps/).first().click();await W(1500);
await p.screenshot({path:`${out}/2-steps.png`});
await p.goto('http://127.0.0.1:8099/connect');await W(2500);await p.screenshot({path:`${out}/5-connect.png`});

await b.close();})();
