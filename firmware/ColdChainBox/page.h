#pragma once
// Page served at http://192.168.4.1/ while the box's Wi-Fi is on.
static const char PAGE_HTML[] PROGMEM = R"HTML(<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cold-chain box</title>
<style>
:root{--bg:#f6f7f9;--card:#fff;--text:#14181f;--muted:#5b6472;--line:#e2e5ea;--accent:#1f5fae;--ok:#1b7a46;--okbg:#e5f4ea;--bad:#b42318;--badbg:#fdecea}
@media (prefers-color-scheme:dark){:root{--bg:#111418;--card:#1a1e24;--text:#e8eaee;--muted:#98a1ae;--line:#2b313a;--accent:#6ea8f7;--ok:#5cc98a;--okbg:#5cc98a22;--bad:#f48a7f;--badbg:#f48a7f22}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,-apple-system,sans-serif}
main{max-width:480px;margin:0 auto;padding:20px 16px}h1{font-size:1.4rem;margin:0 0 4px}
.muted{color:var(--muted);font-size:.9rem}.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;margin:14px 0}
.state{display:inline-block;padding:3px 10px;border-radius:99px;font-weight:700;font-size:.85rem}
.NORMAL{background:var(--okbg);color:var(--ok)}.ALARM,.RECOVERED,.ACKED{background:var(--badbg);color:var(--bad)}
.temps{display:flex;gap:10px;margin-top:10px}.temps div{flex:1;text-align:center;background:var(--bg);border-radius:10px;padding:8px}
.temps b{display:block;font-size:1.3rem}
a.btn,button{display:block;width:100%;text-align:center;padding:14px;border-radius:12px;border:1px solid var(--line);font:inherit;font-weight:600;text-decoration:none;margin-top:10px;background:var(--card);color:var(--text)}
a.primary{background:var(--accent);border-color:var(--accent);color:#fff}button.danger{color:var(--bad)}
</style></head><body><main>
<h1 id="dev">Cold-chain box</h1><div class="muted" id="sub">Loading…</div>
<div class="card"><div class="muted" id="live" style="float:right">connecting…</div><span id="state" class="state">…</span>
<div class="temps"><div>T1<b id="t0">–</b></div><div>T2<b id="t1">–</b></div><div>T3<b id="t2">–</b></div></div>
<canvas id="g" style="width:100%;height:160px;margin-top:12px"></canvas>
<div class="muted"><b style="color:#2f7df6">T1</b> <b style="color:#8b5cf6">T2</b> <b style="color:#e08a00">T3</b> · live, last 10 min. Kept only while this page is open.</div>
<div class="muted" id="when" style="margin-top:8px"></div></div>
<a class="btn primary" href="/log.csv?dl=1">Download CSV</a>
<p class="muted">Then open the file in the Cold-chain trips app. Or, in the app, use <b>Download from box</b> while connected to this network.</p>
<form method="post" action="/clear" onsubmit="return confirm('Clear the log on the box? Download it first. This cannot be undone.')">
<button class="danger">Clear log and start fresh</button></form>
</main><script>
const $=id=>document.getElementById(id);
function show(s){
 $('dev').textContent=s.device;
 $('sub').textContent=s.readings+' readings · every '+Math.round(s.interval_s/60)+' min · safe '+s.low_c+'–'+s.high_c+' °C'+(s.clock_ok?'':' · clock not set');
 $('state').textContent=s.state;$('state').className='state '+s.state;
 $('when').textContent=(s.last_utc?'Last saved '+new Date(s.last_utc).toLocaleString()+(s.clock_ok?'':' (time not sure)'):'Nothing saved yet')+' · next in '+Math.max(0,s.next_s)+' s'+(s.save_errors?' · '+s.save_errors+' FAILED TO SAVE':'');
}
const pts=[];let lastOk=0;
function draw(lo,hi){
 const c=$('g'),r=devicePixelRatio||1,W=c.clientWidth,H=c.clientHeight;c.width=W*r;c.height=H*r;
 const x=c.getContext('2d');x.scale(r,r);x.font='11px system-ui';
 const now=Date.now(),t0=now-600000,vals=pts.flatMap(p=>p.v).filter(v=>v!==null);
 const a=Math.floor(Math.min(lo-1,...vals)),b=Math.ceil(Math.max(hi+1,...vals));
 const X=t=>30+(t-t0)/600000*(W-34),Y=v=>6+(b-v)/(b-a)*(H-12);
 x.fillStyle='rgba(27,122,70,.14)';x.fillRect(30,Y(hi),W-34,Y(lo)-Y(hi));
 x.fillStyle='#888';for(const v of [a,lo,hi,b])x.fillText(v+'°',2,Y(v)+4);
 ['#2f7df6','#8b5cf6','#e08a00'].forEach((col,i)=>{x.strokeStyle=x.fillStyle=col;x.lineWidth=2;x.beginPath();let pt=0;
  for(const p of pts){const v=p.v[i];if(v===null){pt=0;continue}const px=X(p.t),py=Y(v);
   if(!pt||p.t-pt>10000){x.moveTo(px,py);x.fillRect(px-1,py-1,2,2)}else x.lineTo(px,py);pt=p.t}x.stroke()});
}
const get=(u,o)=>{const a=new AbortController(),k=setTimeout(()=>a.abort(),5000);return fetch(u,{...o,signal:a.signal}).then(r=>{if(!r.ok)throw 0;return r.json()}).finally(()=>clearTimeout(k))};
async function tick(){
 try{
  const d=await get('/live.json',{cache:'no-store'});show(d.status);lastOk=Date.now();
  if(!d.status.clock_ok)setTime();
  d.live.forEach((v,i)=>$('t'+i).textContent=v===null?'missing':v.toFixed(1)+'°');
  pts.push({t:lastOk,v:d.live});while(pts.length&&pts[0].t<lastOk-600000)pts.shift();
  $('live').textContent='● live'+(d.alarm?' · out of range':'');draw(d.status.low_c,d.status.high_c);
 }catch(e){$('live').textContent=lastOk?'○ lost contact '+Math.round((Date.now()-lastOk)/1000)+' s ago':'○ no contact';
  for(let i=0;i<3;i++)$('t'+i).textContent='–'}
 setTimeout(tick,2000);
}
// Give the box this phone's time.
const setTime=()=>get('/time',{method:'POST',headers:{'Content-Type':'text/plain'},body:String(Math.floor(Date.now()/1000))}).catch(()=>{});
setTime().then(tick);
</script></body></html>)HTML";
