// 九九乘法賓果 伺服器:房間搜尋、房主審核、電腦玩家、3 顆骰限時作答(骰子與計時皆由伺服器決定)
const http=require('http'),fs=require('fs'),path=require('path');const {WebSocketServer}=require('ws');
const TYPES={'.html':'text/html;charset=utf-8','.js':'text/javascript','.json':'application/json','.svg':'image/svg+xml'},ALLOWED=new Set(['index.html','manifest.json','icon.svg','sw.js']);
const PRODS=[...new Set([].concat(...Array.from({length:9},(_,i)=>Array.from({length:9},(_,j)=>(i+1)*(j+1)))))].sort((a,b)=>a-b);
const LC={};const linesFor=n=>LC[n]||(LC[n]=(()=>{const L=[];for(let i=0;i<n;i++){L.push(Array.from({length:n},(_,j)=>i*n+j),Array.from({length:n},(_,j)=>j*n+i))}
 L.push(Array.from({length:n},(_,i)=>i*n+i),Array.from({length:n},(_,i)=>i*n+n-1-i));return L})());
const rnd=n=>Math.random()*n|0;
const newCard=(n=5)=>{const a=PRODS.slice();for(let i=a.length-1;i>0;i--){const j=rnd(i+1);[a[i],a[j]]=[a[j],a[i]]}return a.slice(0,n*n)};
const nLines=(card,called,n=5)=>linesFor(n).filter(l=>l.every(i=>called.has(card[i]))).length;
const ANIM=2400,PAUSE=2200,GRACE=400;                 // 骰子動畫時間、結果顯示時間、網路延遲寬限(毫秒)
const rooms=new Map(),clients=new Map();

const server=http.createServer((req,res)=>{let f=req.url.split('?')[0].slice(1)||'index.html';
 if(!ALLOWED.has(f)){res.writeHead(404);return res.end('not found')}
 fs.readFile(path.join(__dirname,f),(e,d)=>{if(e){res.writeHead(404);return res.end('not found')}res.writeHead(200,{'Content-Type':TYPES[path.extname(f)]||'application/octet-stream'});res.end(d)})});
const wss=new WebSocketServer({server});
const tx=(c,o)=>{if(c&&c.ws&&c.ws.readyState===1)c.ws.send(JSON.stringify(o))};

function replay(r){const S={called:new Set(),log:[],fin:null,level:0,win:null};const M=r.members;
 for(const v of r.calls){if(S.win)break;S.called.add(v);S.log.push(v);
  const c=M.map(m=>nLines(m.card,S.called,r.size));
  if(!S.fin){const t=M.map((_,i)=>i).filter(i=>c[i]>=1);
   if(t.length===1)S.win=t;else if(t.length>1){S.fin=t;S.level=Math.max(...t.map(i=>c[i]))}}
  else{const t=S.fin.filter(i=>c[i]>S.level);
   if(t.length===1)S.win=t;else if(t.length>1){S.fin=t;S.level=Math.max(...t.map(i=>c[i]))}}}
 return S}
function stateFor(r,vid){const S=replay(r),M=r.members,T=r.turn;
 return {t:'state',id:r.id,name:r.name,status:r.status,size:r.size,limit:r.limit,hostId:r.hostId,seq:r.seq,
  members:M.map(m=>({id:m.id,name:m.name,card:m.card,bot:!!m.bot})),
  pending:vid===r.hostId?r.pending.map(p=>({id:p.id,name:p.name})):[],
  turn:T?{dice:T.dice,free:T.free,phase:T.phase,msLeft:Math.max(0,T.ends-Date.now())}:null,lastCall:r.lastCall,
  S:{called:[...S.called],log:S.log,fin:S.fin&&S.fin.map(i=>M[i].id),win:S.win&&S.win.map(i=>M[i].id),curId:M[r.turnNo%M.length].id}}}
function pushRoom(r){r.members.forEach(m=>tx(clients.get(m.id),stateFor(r,m.id)))}
function pushList(){const L=[...rooms.values()].filter(r=>r.status==='lobby'&&!r.solo).map(r=>({id:r.id,name:r.name,host:r.members.find(m=>m.id===r.hostId).name,count:r.members.length}));
 clients.forEach(c=>{if(!c.room)tx(c,{t:'list',rooms:L})})}
const genId=()=>{let id;do{id=Array.from({length:4},()=>'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[rnd(31)]).join('')}while(rooms.has(id));return id};
const mk=(c,n=5)=>({id:c.id,name:c.name,card:newCard(n)});
const mkBot=(i,n)=>({id:'bot-'+i+Math.random().toString(36).slice(2,6),name:'電腦'+i,card:newCard(n),bot:true});
const newRoom=(o)=>({calls:[],turnNo:0,turn:null,lastCall:null,timer:null,seq:0,pending:[],size:5,limit:10,...o});

/* 回合:擲 3 顆骰 → 限時作答 → 結算 → 下一位 */
const pairs=d=>[d[0]*d[1],d[0]*d[2],d[1]*d[2]];
function startTurn(r){if(r.status!=='play'||rooms.get(r.id)!==r)return;
 const cur=r.members[r.turnNo%r.members.length],dice=[1+rnd(9),1+rnd(9),1+rnd(9)],no=r.turnNo;
 r.turn={dice,free:dice[0]===dice[1]&&dice[1]===dice[2],phase:'answer',ends:Date.now()+ANIM+r.limit*1000,no};
 r.seq++;pushRoom(r);clearTimeout(r.timer);r.timer=setTimeout(()=>finish(r,no,null),ANIM+r.limit*1000+GRACE);
 if(cur.bot)botPlay(r,cur,no)}
function finish(r,no,v){if(rooms.get(r.id)!==r||r.status!=='play'||!r.turn||r.turn.no!==no||r.turn.phase!=='answer')return;
 clearTimeout(r.timer);const cur=r.members[r.turnNo%r.members.length],d=r.turn.dice;r.turn.phase='done';
 if(v==null)r.lastCall={by:cur.id,timeout:true};
 else{r.calls.push(v);let eq='任選 '+v;if(!r.turn.free){const p=[[0,1],[0,2],[1,2]].find(([i,j])=>d[i]*d[j]===v);eq=`${d[p[0]]} × ${d[p[1]]} = ${v}`}r.lastCall={by:cur.id,v,eq}}
 if(replay(r).win)r.status='over';
 pushRoom(r);if(r.status==='play')r.timer=setTimeout(()=>{if(rooms.get(r.id)!==r)return;r.turnNo++;startTurn(r)},PAUSE)}
function botPlay(r,cur,no){const S=replay(r);const opts=r.turn.free?cur.card.filter(v=>!S.called.has(v)):pairs(r.turn.dice);
 const good=opts.filter(v=>cur.card.includes(v)&&!S.called.has(v)),pool=good.length?good:opts;
 if(!pool.length||Math.random()<0.15)return;                       // 15% 機率答不出來
 const pick=pool[rnd(pool.length)];setTimeout(()=>finish(r,no,pick),ANIM+800+rnd(r.limit*700))}

function removeFrom(r,id){r.members=r.members.filter(m=>m.id!==id);r.pending=r.pending.filter(p=>p.id!==id);const c=clients.get(id);if(c)c.room=null}
function leave(c){const r=rooms.get(c.room);if(!r){c.room=null;return}
 if(r.status!=='over'&&(c.id===r.hostId||r.status==='play')){
  r.members.forEach(m=>{const x=clients.get(m.id);if(x){x.room=null;if(x.id!==c.id)tx(x,{t:'closed',why:c.id===r.hostId?'房主已離開':'有玩家離開,遊戲結束'})}});
  r.pending.forEach(p=>tx(clients.get(p.id),{t:'denied',name:r.name,why:'房間已關閉'}));clearTimeout(r.timer);rooms.delete(r.id)}
 else{removeFrom(r,c.id);if(!r.members.some(m=>!m.bot)){clearTimeout(r.timer);rooms.delete(r.id)}else pushRoom(r)}
 c.room=null;pushList()}

wss.on('connection',ws=>{let c=null;
 ws.on('message',raw=>{let m;try{m=JSON.parse(raw)}catch(e){return}
  if(m.t==='hello'){const id=String(m.id||'').slice(0,40);if(!id)return;c=clients.get(id)||{id,room:null};clearTimeout(c.timer);c.ws=ws;c.name=String(m.name||'玩家').slice(0,12);clients.set(id,c);
   const r=rooms.get(c.room);if(r){const mem=r.members.find(x=>x.id===id);if(mem)mem.name=c.name;tx(c,stateFor(r,id))}else{c.room=null;pushList()}return}
  if(!c)return;const r=rooms.get(c.room);
  if(m.t==='name'){c.name=String(m.name||'玩家').slice(0,12);return}
  if(m.t==='create'&&!c.room){const id=genId(),nr=newRoom({id,name:String(m.name||c.name+' 的房間').slice(0,20),hostId:c.id,status:'lobby',members:[mk(c)]});
   rooms.set(id,nr);c.room=id;pushRoom(nr);pushList();return}
  if(m.t==='solo'&&!c.room){const k=Math.min(3,Math.max(1,m.bots|0)),sz=[3,4].includes(m.size)?m.size:5,id=genId();
   const nr=newRoom({id,name:c.name+' vs 電腦',hostId:c.id,status:'play',solo:true,size:sz,limit:m.limit===5?5:10,members:[mk(c,sz)]});
   for(let i=1;i<=k;i++)nr.members.push(mkBot(i,sz));rooms.set(id,nr);c.room=id;startTurn(nr);return}
  if(m.t==='request'&&!c.room){const q=rooms.get(m.roomId);if(!q||q.status!=='lobby'||q.members.length>=6)return tx(c,{t:'denied',name:'',why:'房間已滿或已開始'});
   if(!q.pending.find(p=>p.id===c.id))q.pending.push({id:c.id,name:c.name});tx(c,{t:'wait',roomId:q.id,name:q.name});tx(clients.get(q.hostId),stateFor(q,q.hostId));return}
  if(m.t==='cancel'){rooms.forEach(q=>{if(q.pending.some(p=>p.id===c.id)){q.pending=q.pending.filter(p=>p.id!==c.id);tx(clients.get(q.hostId),stateFor(q,q.hostId))}});return}
  if(!r)return;
  if(m.t==='decide'&&c.id===r.hostId&&r.status==='lobby'){const p=r.pending.find(x=>x.id===m.id);if(!p)return;r.pending=r.pending.filter(x=>x!==p);const t=clients.get(p.id);
   if(m.ok&&t&&!t.room&&r.members.length<6){t.room=r.id;r.members.push(mk(t,r.size));pushRoom(r);pushList()}else{tx(t,{t:'denied',name:r.name,why:'房主未同意'});pushRoom(r)}return}
  if(m.t==='addbot'&&c.id===r.hostId&&r.status==='lobby'&&r.members.length<6){r.members.push(mkBot(r.members.filter(x=>x.bot).length+1,r.size));pushRoom(r);pushList();return}
  if(m.t==='rmbot'&&c.id===r.hostId&&r.status==='lobby'){const b=r.members.find(x=>x.id===m.id&&x.bot);if(b){r.members=r.members.filter(x=>x!==b);pushRoom(r);pushList()}return}
  if(m.t==='size'&&c.id===r.hostId&&r.status==='lobby'&&[3,4,5].includes(m.n)){r.size=m.n;r.members.forEach(x=>x.card=newCard(m.n));pushRoom(r);return}
  if(m.t==='limit'&&c.id===r.hostId&&r.status==='lobby'&&[5,10].includes(m.n)){r.limit=m.n;pushRoom(r);return}
  if(m.t==='reroll'&&r.status==='lobby'){const mem=r.members.find(x=>x.id===c.id);if(mem){mem.card=newCard(r.size);pushRoom(r)}return}
  if(m.t==='start'&&c.id===r.hostId&&r.status==='lobby'&&r.members.length>=2){r.status='play';r.pending.forEach(p=>tx(clients.get(p.id),{t:'denied',name:r.name,why:'遊戲已開始'}));r.pending=[];pushList();startTurn(r);return}
  if(m.t==='ans'&&r.status==='play'&&r.turn&&r.turn.phase==='answer'){if(r.members[r.turnNo%r.members.length].id!==c.id)return;
   if(Date.now()>r.turn.ends+GRACE)return;const v=+m.v;
   const ok=r.turn.free?PRODS.includes(v):pairs(r.turn.dice).includes(v);if(!ok)return tx(c,{t:'bad'});finish(r,r.turn.no,v);return}
  if(m.t==='leave'){leave(c);tx(c,{t:'left'})}});
 ws.on('close',()=>{if(!c||c.ws!==ws)return;c.ws=null;c.timer=setTimeout(()=>{if(c.ws)return;if(c.room)leave(c);rooms.forEach(q=>{q.pending=q.pending.filter(p=>p.id!==c.id)});clients.delete(c.id)},30000)})});
server.listen(process.env.PORT||3000,()=>console.log('九九乘法賓果伺服器已啟動'));
