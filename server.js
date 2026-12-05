// 九九乘法賓果 伺服器:房間搜尋、房主審核加入、骰子由伺服器產生(防作弊)
const http=require('http'),fs=require('fs'),path=require('path');const {WebSocketServer}=require('ws');
const TYPES={'.html':'text/html;charset=utf-8','.js':'text/javascript','.json':'application/json','.svg':'image/svg+xml'},ALLOWED=new Set(['index.html','manifest.json','icon.svg','sw.js']);
const PRODS=[...new Set([].concat(...Array.from({length:9},(_,i)=>Array.from({length:9},(_,j)=>(i+1)*(j+1)))))].sort((a,b)=>a-b);
const LC={};const linesFor=n=>LC[n]||(LC[n]=(()=>{const L=[];for(let i=0;i<n;i++){L.push(Array.from({length:n},(_,j)=>i*n+j),Array.from({length:n},(_,j)=>j*n+i))}
 L.push(Array.from({length:n},(_,i)=>i*n+i),Array.from({length:n},(_,i)=>i*n+n-1-i));return L})());
const rnd=n=>Math.random()*n|0;
const newCard=(n=5)=>{const a=PRODS.slice();for(let i=a.length-1;i>0;i--){const j=rnd(i+1);[a[i],a[j]]=[a[j],a[i]]}return a.slice(0,n*n)};
const nLines=(card,called,n=5)=>linesFor(n).filter(l=>l.every(i=>called.has(card[i]))).length;
const rooms=new Map(),clients=new Map();           // clients: id -> {id,name,ws,room,timer}

const server=http.createServer((req,res)=>{let f=req.url.split('?')[0].slice(1)||'index.html';
 if(!ALLOWED.has(f)){res.writeHead(404);return res.end('not found')}
 fs.readFile(path.join(__dirname,f),(e,d)=>{if(e){res.writeHead(404);return res.end('not found')}res.writeHead(200,{'Content-Type':TYPES[path.extname(f)]||'application/octet-stream'});res.end(d)})});
const wss=new WebSocketServer({server});
const tx=(c,o)=>{if(c&&c.ws&&c.ws.readyState===1)c.ws.send(JSON.stringify(o))};

function replay(r){const S={called:new Set(),prev:0,log:[],fin:null,level:0,win:null,lastEq:''};const M=r.members;
 for(let k=0;k<r.turns.length&&!S.win;k++){const rl=r.turns[k].rolls,a=k===0?rl[0]:S.prev,b=k===0?rl[1]:rl[0],pr=a*b;
  S.prev=rl[rl.length-1];S.called.add(pr);S.log.push(pr);S.lastEq=`${a} × ${b} = ${pr}`;
  const c=M.map(m=>nLines(m.card,S.called,r.size));
  if(!S.fin){const t=M.map((_,i)=>i).filter(i=>c[i]>=1);
   if(t.length===1)S.win=t;else if(t.length>1){S.fin=t;S.level=Math.max(...t.map(i=>c[i]))}}
  else{const t=S.fin.filter(i=>c[i]>S.level);
   if(t.length===1)S.win=t;else if(t.length>1){S.fin=t;S.level=Math.max(...t.map(i=>c[i]))}}}
 return S}
function stateFor(r,vid){const S=replay(r),M=r.members;
 return {t:'state',id:r.id,name:r.name,status:r.status,size:r.size,hostId:r.hostId,seq:r.seq,lastRoll:r.lastRoll,
  members:M.map(m=>({id:m.id,name:m.name,card:m.card,bot:!!m.bot})),
  pending:vid===r.hostId?r.pending.map(p=>({id:p.id,name:p.name})):[],
  S:{called:[...S.called],prev:S.prev,log:S.log,lastEq:S.lastEq,fin:S.fin&&S.fin.map(i=>M[i].id),win:S.win&&S.win.map(i=>M[i].id),curId:M[r.turns.length%M.length].id}}}
function pushRoom(r){r.members.forEach(m=>tx(clients.get(m.id),stateFor(r,m.id)))}
function pushList(){const rooms_=[...rooms.values()].filter(r=>r.status==='lobby'&&!r.solo).map(r=>({id:r.id,name:r.name,host:r.members[0]&&r.members.find(m=>m.id===r.hostId).name,count:r.members.length}));
 clients.forEach(c=>{if(!c.room)tx(c,{t:'list',rooms:rooms_})})}
const genId=()=>{let id;do{id=Array.from({length:4},()=>'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[rnd(31)]).join('')}while(rooms.has(id));return id};
function doRoll(r){const cur=r.members[r.turns.length%r.members.length];const rolls=r.turns.length===0?[1+rnd(9),1+rnd(9)]:[1+rnd(9)];
 r.turns.push({rolls,by:cur.id});r.seq++;r.lastRoll={by:cur.id,rolls};if(replay(r).win)r.status='over';pushRoom(r);maybeBot(r)}
function maybeBot(r){if(r.status!=='play')return;const cur=r.members[r.turns.length%r.members.length];if(!cur.bot)return;
 setTimeout(()=>{if(rooms.get(r.id)!==r||r.status!=='play')return;if(r.members[r.turns.length%r.members.length].bot)doRoll(r)},r.turns.length===0?4500:3500)}
const mk=(c,n=5)=>({id:c.id,name:c.name,card:newCard(n)});
function removeFrom(r,id){r.members=r.members.filter(m=>m.id!==id);r.pending=r.pending.filter(p=>p.id!==id);const c=clients.get(id);if(c)c.room=null}
function leave(c){const r=rooms.get(c.room);if(!r){c.room=null;return}
 if(r.status!=='over'&&(c.id===r.hostId||r.status==='play')){ // 房主離開或遊戲中離開:結束房間
  r.members.forEach(m=>{const x=clients.get(m.id);if(x){x.room=null;if(x.id!==c.id)tx(x,{t:'closed',why:c.id===r.hostId?'房主已離開':'有玩家離開,遊戲結束'})}});
  r.pending.forEach(p=>tx(clients.get(p.id),{t:'denied',name:r.name,why:'房間已關閉'}));rooms.delete(r.id)}
 else{removeFrom(r,c.id);if(!r.members.length)rooms.delete(r.id);else pushRoom(r)}
 c.room=null;pushList()}

wss.on('connection',ws=>{let c=null;
 ws.on('message',raw=>{let m;try{m=JSON.parse(raw)}catch(e){return}
  if(m.t==='hello'){const id=String(m.id||'').slice(0,40);if(!id)return;c=clients.get(id)||{id,room:null};clearTimeout(c.timer);c.ws=ws;c.name=String(m.name||'玩家').slice(0,12);clients.set(id,c);
   const r=rooms.get(c.room);if(r){const mem=r.members.find(x=>x.id===id);if(mem)mem.name=c.name;tx(c,stateFor(r,id))}else{c.room=null;pushList()}return}
  if(!c)return;const r=rooms.get(c.room);
  if(m.t==='name'){c.name=String(m.name||'玩家').slice(0,12);return}
  if(m.t==='create'&&!c.room){let id;do{id=Array.from({length:4},()=>'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[rnd(31)]).join('')}while(rooms.has(id));
   const nr={id,name:String(m.name||c.name+' 的房間').slice(0,20),hostId:c.id,status:'lobby',size:5,members:[mk(c)],pending:[],turns:[],seq:0,lastRoll:null};
   rooms.set(id,nr);c.room=id;pushRoom(nr);pushList();return}
  if(m.t==='solo'&&!c.room){const k=Math.min(3,Math.max(1,m.bots|0)),id=genId(),sz=[3,4].includes(m.size)?m.size:5;
   const nr={id,name:c.name+' vs 電腦',hostId:c.id,status:'play',solo:true,size:sz,members:[mk(c,sz)],pending:[],turns:[],seq:0,lastRoll:null};
   for(let i=1;i<=k;i++)nr.members.push({id:'bot-'+i+Math.random().toString(36).slice(2,6),name:'電腦'+i,card:newCard(sz),bot:true});
   rooms.set(id,nr);c.room=id;pushRoom(nr);return}
  if(m.t==='request'&&!c.room){const q=rooms.get(m.roomId);if(!q||q.status!=='lobby'||q.members.length>=6)return tx(c,{t:'denied',name:'',why:'房間已滿或已開始'});
   if(!q.pending.find(p=>p.id===c.id))q.pending.push({id:c.id,name:c.name});tx(c,{t:'wait',roomId:q.id,name:q.name});tx(clients.get(q.hostId),stateFor(q,q.hostId));return}
  if(m.t==='cancel'){rooms.forEach(q=>{if(q.pending.some(p=>p.id===c.id)){q.pending=q.pending.filter(p=>p.id!==c.id);tx(clients.get(q.hostId),stateFor(q,q.hostId))}});return}
  if(!r)return;
  if(m.t==='decide'&&c.id===r.hostId&&r.status==='lobby'){const p=r.pending.find(x=>x.id===m.id);if(!p)return;r.pending=r.pending.filter(x=>x!==p);const t=clients.get(p.id);
   if(m.ok&&t&&!t.room&&r.members.length<6){t.room=r.id;r.members.push(mk(t,r.size));pushRoom(r);pushList()}else{tx(t,{t:'denied',name:r.name,why:'房主未同意'});pushRoom(r)}return}
  if(m.t==='addbot'&&c.id===r.hostId&&r.status==='lobby'&&r.members.length<6){const n=r.members.filter(x=>x.bot).length+1;
   r.members.push({id:'bot-'+Math.random().toString(36).slice(2,8),name:'電腦'+n,card:newCard(r.size),bot:true});pushRoom(r);pushList();return}
  if(m.t==='rmbot'&&c.id===r.hostId&&r.status==='lobby'){const b=r.members.find(x=>x.id===m.id&&x.bot);if(b){r.members=r.members.filter(x=>x!==b);pushRoom(r);pushList()}return}
  if(m.t==='size'&&c.id===r.hostId&&r.status==='lobby'&&[3,4,5].includes(m.n)){r.size=m.n;r.members.forEach(x=>x.card=newCard(m.n));pushRoom(r);return}
  if(m.t==='reroll'&&r.status==='lobby'){const mem=r.members.find(x=>x.id===c.id);if(mem){mem.card=newCard(r.size);pushRoom(r)}return}
  if(m.t==='start'&&c.id===r.hostId&&r.status==='lobby'&&r.members.length>=2){r.status='play';r.pending.forEach(p=>tx(clients.get(p.id),{t:'denied',name:r.name,why:'遊戲已開始'}));r.pending=[];pushRoom(r);pushList();maybeBot(r);return}
  if(m.t==='roll'&&r.status==='play'&&!replay(r).win){const cur=r.members[r.turns.length%r.members.length];if(cur.id!==c.id)return;doRoll(r);return}
  if(m.t==='leave'){leave(c);tx(c,{t:'left'})}});
 ws.on('close',()=>{if(!c||c.ws!==ws)return;c.ws=null;c.timer=setTimeout(()=>{if(c.ws)return;if(c.room)leave(c);rooms.forEach(q=>{q.pending=q.pending.filter(p=>p.id!==c.id)});clients.delete(c.id)},30000)})});
server.listen(process.env.PORT||3000,()=>console.log('九九乘法賓果伺服器已啟動'));
