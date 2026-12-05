// 九九乘法賓果 伺服器:房間搜尋、房主審核、電腦玩家、3 顆骰限時作答(骰子與計時皆由伺服器決定)
const http=require('http'),fs=require('fs'),path=require('path');const {WebSocketServer}=require('ws');
const TYPES={'.html':'text/html;charset=utf-8','.js':'text/javascript','.json':'application/json','.svg':'image/svg+xml'},ALLOWED=new Set(['index.html','manifest.json','icon.svg','sw.js']);
const PRODS=[...new Set([].concat(...Array.from({length:9},(_,i)=>Array.from({length:9},(_,j)=>(i+1)*(j+1)))))].sort((a,b)=>a-b);
const LC={};const linesFor=n=>LC[n]||(LC[n]=(()=>{const L=[];for(let i=0;i<n;i++){L.push(Array.from({length:n},(_,j)=>i*n+j),Array.from({length:n},(_,j)=>j*n+i))}
 L.push(Array.from({length:n},(_,i)=>i*n+i),Array.from({length:n},(_,i)=>i*n+n-1-i));return L})());
const rnd=n=>Math.random()*n|0;
const newCard=(n=5)=>{const a=PRODS.slice();for(let i=a.length-1;i>0;i--){const j=rnd(i+1);[a[i],a[j]]=[a[j],a[i]]}return a.slice(0,n*n)};
const nLines=(card,called,n=5)=>linesFor(n).filter(l=>l.every(i=>called.has(card[i]))).length;
const ANIM=2400,PAUSE=2200,GRACE=400,PASS=1600;                 // 骰子動畫時間、結果顯示時間、網路延遲寬限(毫秒)
const rooms=new Map(),clients=new Map();

const server=http.createServer((req,res)=>{let f=req.url.split('?')[0].slice(1)||'index.html';
 if(!ALLOWED.has(f)){res.writeHead(404);return res.end('not found')}
 fs.readFile(path.join(__dirname,f),(e,d)=>{if(e){res.writeHead(404);return res.end('not found')}res.writeHead(200,{'Content-Type':TYPES[path.extname(f)]||'application/octet-stream'});res.end(d)})});
const wss=new WebSocketServer({server});
const tx=(c,o)=>{if(c&&c.ws&&c.ws.readyState===1)c.ws.send(JSON.stringify(o))};

function replay(r){const M=r.members,S={marks:{},log:[],fin:null,level:0,win:null};M.forEach(m=>S.marks[m.id]=new Set());
 for(const c of r.calls){if(S.win)break;S.log.push({v:c.v,by:c.by});
  if(c.by===null)M.forEach(m=>S.marks[m.id].add(c.v));else if(S.marks[c.by])S.marks[c.by].add(c.v);
  const n=M.map(m=>nLines(m.card,S.marks[m.id],r.size));
  if(!S.fin){const t=M.map((_,i)=>i).filter(i=>n[i]>=1);
   if(t.length===1)S.win=t;else if(t.length>1){S.fin=t;S.level=Math.max(...t.map(i=>n[i]))}}
  else{const t=S.fin.filter(i=>n[i]>S.level);
   if(t.length===1)S.win=t;else if(t.length>1){S.fin=t;S.level=Math.max(...t.map(i=>n[i]))}}}
 return S}
const answerer=r=>r.members[(r.turnNo+r.turn.off)%r.members.length];
function stateFor(r,vid){const S=replay(r),M=r.members,T=r.turn,marks={};M.forEach(m=>marks[m.id]=[...S.marks[m.id]]);
 return {t:'state',id:r.id,name:r.name,status:r.status,phase:r.phase,gameNo:r.gameNo,size:r.size,limit:r.limit,level:r.level,hostId:r.hostId,seq:r.seq,
  members:M.map(m=>({id:m.id,name:m.name,card:m.card,bot:!!m.bot,streak:(r.streaks&&r.streaks[m.id])||0})),
  pending:vid===r.hostId?r.pending.map(p=>({id:p.id,name:p.name})):[],orderInfo:r.phase==='order'?r.orderInfo:null,
  turn:T?{dice:T.dice,free:T.free,phase:T.phase,off:T.off,ansId:answerer(r).id,msLeft:Math.max(0,T.ends-Date.now())}:null,lastCall:r.lastCall,
  S:{marks,log:S.log,fin:S.fin&&S.fin.map(i=>M[i].id),win:S.win&&S.win.map(i=>M[i].id),curId:M[r.turnNo%M.length].id}}}
function pushRoom(r){r.members.forEach(m=>tx(clients.get(m.id),stateFor(r,m.id)))}
function pushList(){const L=[...rooms.values()].filter(r=>r.status==='lobby'&&!r.solo).map(r=>({id:r.id,name:r.name,host:r.members.find(m=>m.id===r.hostId).name,count:r.members.length}));
 clients.forEach(c=>{if(!c.room)tx(c,{t:'list',rooms:L})})}
const genId=()=>{let id;do{id=Array.from({length:4},()=>'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[rnd(31)]).join('')}while(rooms.has(id));return id};
const mk=(c,n=5)=>({id:c.id,name:c.name,card:newCard(n)});
const mkBot=(i,n)=>({id:'bot-'+i+Math.random().toString(36).slice(2,6),name:'電腦'+i,card:newCard(n),bot:true});
const newRoom=(o)=>({calls:[],turnNo:0,turn:null,phase:'lobby',gameNo:0,orderInfo:null,tk:0,lastCall:null,timer:null,seq:0,pending:[],streaks:{},size:5,limit:10,level:2,...o});

/* 開局:每人擲骰決定順序(平手的人重擲)→ 3 顆骰限時作答 → 答錯/超時由下一位補答 */
const pairs=d=>[d[0]*d[1],d[0]*d[2],d[1]*d[2]];
function rollOrder(ids){const rounds=[];
 const rec=(g,tie)=>{const rolls=g.map(id=>({id,v:1+rnd(9)}));rounds.push({rolls,tie});const by={};rolls.forEach(x=>(by[x.v]=by[x.v]||[]).push(x.id));
  return Object.keys(by).map(Number).sort((a,b)=>b-a).flatMap(v=>by[v].length>1?rec(by[v],true):by[v])};
 const order=rec(ids,false);return {rounds,order}}
function newGame(r){r.status='play';r.gameNo++;r.calls=[];r.turnNo=0;r.turn=null;r.lastCall=null;r.streaks={};r.members.forEach(m=>r.streaks[m.id]=0);clearTimeout(r.timer);
 const info=rollOrder(r.members.map(m=>m.id));r.members=info.order.map(id=>r.members.find(m=>m.id===id));
 r.phase='order';r.orderInfo=info;r.seq++;pushRoom(r);
 r.timer=setTimeout(()=>{if(rooms.get(r.id)!==r)return;r.phase='turn';r.orderInfo=null;startTurn(r)},info.rounds.length*2300+info.order.length*250+1900)}
function startTurn(r){if(r.status!=='play'||rooms.get(r.id)!==r)return;
 const dice=[1+rnd(9),1+rnd(9),1+rnd(9)],free=dice[0]===dice[1]&&dice[1]===dice[2];
 r.turn={dice,free,phase:'answer',off:0,ends:Date.now()+(free?ANIM+1200:ANIM)+r.limit*1000,key:0};r.seq++;schedule(r,true)}
function schedule(r,first){const T=r.turn,key=++r.tk;T.key=key;pushRoom(r);clearTimeout(r.timer);
 r.timer=setTimeout(()=>resolve(r,key,null),T.ends-Date.now()+GRACE);const a=answerer(r);
 if(a.bot)botPlay(r,a,key,T.ends-Date.now()-r.limit*1000)}
function resolve(r,key,v){if(rooms.get(r.id)!==r||r.status!=='play'||!r.turn||r.turn.key!==key||r.turn.phase!=='answer')return;
 clearTimeout(r.timer);const T=r.turn,a=answerer(r),d=T.dice,n=r.members.length;
 r.streaks=r.streaks||{};

 // 豹子(三顆相同)專屬邏輯:若超時未選或無效輸入，直接隨機選一數，不理會逾時/答錯補答規則
 if(T.free){
  const isAuto=!(v!=null&&PRODS.includes(v));
  const picked=isAuto?PRODS[rnd(PRODS.length)]:v;
  r.calls.push({v:picked,by:null});
  const st=(r.streaks[a.id]||0)+1;
  const bonus=st>0&&st%5===0;
  r.streaks[a.id]=st;
  r.lastCall={by:a.id,v:picked,eq:(isAuto?'隨機選 ':'任選 ')+picked,solo:false,autoFree:isAuto,bonus,streak:st};
  T.phase='done';
  if(replay(r).win)r.status='over';
  pushRoom(r);
  if(r.status==='play'){
   r.timer=setTimeout(()=>{
    if(rooms.get(r.id)!==r)return;
    if(bonus){
     // 連續答對5次獎勵：多玩一次，讓答對者成為下一回合主擲者
     const idx=r.members.findIndex(m=>m.id===a.id);
     if(idx>=0)r.turnNo=idx;else r.turnNo++;
    }else{
     r.turnNo++;
    }
    startTurn(r);
   },PAUSE);
  }
  return;
 }

 const valid=v!=null&&pairs(d).includes(v);
 if(valid){
  r.calls.push({v,by:T.off===0?null:a.id});
  const p=[[0,1],[0,2],[1,2]].find(([i,j])=>d[i]*d[j]===v);
  const eq=`${d[p[0]]} × ${d[p[1]]} = ${v}`;
  const st=(r.streaks[a.id]||0)+1;
  const bonus=st>0&&st%5===0;
  r.streaks[a.id]=st;
  r.lastCall={by:a.id,v,eq,solo:T.off>0,bonus,streak:st};
  T.phase='done';
  if(replay(r).win)r.status='over';
  pushRoom(r);
  if(r.status==='play'){
   r.timer=setTimeout(()=>{
    if(rooms.get(r.id)!==r)return;
    if(bonus){
     // 連續答對5次獎勵：多玩一次，讓答對者立即獲得下一回合
     const idx=r.members.findIndex(m=>m.id===a.id);
     if(idx>=0)r.turnNo=idx;else r.turnNo++;
    }else{
     r.turnNo++;
    }
    startTurn(r);
   },PAUSE);
  }
  return;
 }

 // 答錯或超時：連勝歸零，交由下一位補答
 r.streaks[a.id]=0;
 r.lastCall={by:a.id,timeout:v==null,wrong:v!=null};T.off++;
 if(T.off>=n){r.lastCall.none=true;T.off=n-1;T.phase='done';pushRoom(r);
  r.timer=setTimeout(()=>{if(rooms.get(r.id)!==r)return;r.turnNo++;startTurn(r)},PAUSE);return}
 T.ends=Date.now()+PASS+r.limit*1000;schedule(r)}

/* 電腦強度:1 弱 / 2 中 / 3 強 —— 差別在答對率、反應速度、選號策略 */
const LV={1:{acc:.55,lo:.45,hi:.95},2:{acc:.8,lo:.2,hi:.7},3:{acc:.97,lo:.02,hi:.3}};
function gain(card,marked,v,n){const i=card.indexOf(v);if(i<0||marked.has(v))return 0;
 return linesFor(n).filter(l=>l.includes(i)).reduce((g,l)=>{const k=l.filter(j=>marked.has(card[j])).length;return g+(k+1)**2-k**2+(k+1===n?1000:0)},0)}
function botPlay(r,cur,key,lead){const S=replay(r),mine=S.marks[cur.id],lv=LV[r.level]||LV[2],T=r.turn,all=T.off===0;
 const opts=T.free?cur.card.filter(v=>!mine.has(v)):pairs(T.dice);if(!opts.length)return;
 let pick;
 if(r.level===1)pick=opts[rnd(opts.length)];                                   // 弱:亂選
 else if(r.level===2){const g=opts.filter(v=>cur.card.includes(v)&&!mine.has(v));const pool=g.length?g:opts;pick=pool[rnd(pool.length)]}   // 中:優先選自己模板有的
 else{const sc=v=>gain(cur.card,mine,v,r.size)-(all?.7*Math.max(0,...r.members.filter(m=>m!==cur).map(m=>gain(m.card,S.marks[m.id],v,r.size))):0);   // 強:算分,盡量幫自己、不幫對手
  pick=opts.slice().sort((a,b)=>sc(b)-sc(a)||rnd(3)-1)[0]}
 let ans=pick;if(!T.free&&Math.random()>lv.acc){if(Math.random()<.5)return;ans=pick+1}                        // 失手:超時或答錯(豹子必選)
 const delay=Math.min(800+r.limit*1000*(lv.lo+Math.random()*(lv.hi-lv.lo)),r.limit*1000-500);
 setTimeout(()=>resolve(r,key,ans),Math.max(0,lead)+delay)}

function removeFrom(r,id){r.members=r.members.filter(m=>m.id!==id);r.pending=r.pending.filter(p=>p.id!==id);if(r.streaks)delete r.streaks[id];const c=clients.get(id);if(c)c.room=null}
function leave(c){const r=rooms.get(c.room);if(!r){c.room=null;return}
 if(r.status!=='over'&&(c.id===r.hostId||r.status==='play')){
  r.members.forEach(m=>{const x=clients.get(m.id);if(x){x.room=null;if(x.id!==c.id)tx(x,{t:'closed',why:c.id===r.hostId?'房主已離開':'有玩家離開,遊戲結束'})}});
  r.pending.forEach(p=>tx(clients.get(p.id),{t:'denied',name:r.name,why:'房間已關閉'}));clearTimeout(r.timer);rooms.delete(r.id)}
 else{removeFrom(r,c.id);const h=r.members.find(m=>!m.bot);if(!h){clearTimeout(r.timer);rooms.delete(r.id)}else{if(r.hostId===c.id)r.hostId=h.id;pushRoom(r)}}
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
   const nr=newRoom({id,name:c.name+' vs 電腦',hostId:c.id,status:'play',solo:true,size:sz,limit:[5,20].includes(m.limit)?m.limit:10,level:[1,3].includes(m.level)?m.level:2,members:[mk(c,sz)]});
   for(let i=1;i<=k;i++)nr.members.push(mkBot(i,sz));rooms.set(id,nr);c.room=id;newGame(nr);return}
  if(m.t==='request'&&!c.room){const q=rooms.get(m.roomId);if(!q||q.status!=='lobby'||q.members.length>=6)return tx(c,{t:'denied',name:'',why:'房間已滿或已開始'});
   if(!q.pending.find(p=>p.id===c.id))q.pending.push({id:c.id,name:c.name});tx(c,{t:'wait',roomId:q.id,name:q.name});tx(clients.get(q.hostId),stateFor(q,q.hostId));return}
  if(m.t==='cancel'){rooms.forEach(q=>{if(q.pending.some(p=>p.id===c.id)){q.pending=q.pending.filter(p=>p.id!==c.id);tx(clients.get(q.hostId),stateFor(q,q.hostId))}});return}
  if(!r)return;
  if(m.t==='decide'&&c.id===r.hostId&&r.status==='lobby'){const p=r.pending.find(x=>x.id===m.id);if(!p)return;r.pending=r.pending.filter(x=>x!==p);const t=clients.get(p.id);
   if(m.ok&&t&&!t.room&&r.members.length<6){t.room=r.id;r.members.push(mk(t,r.size));pushRoom(r);pushList()}else{tx(t,{t:'denied',name:r.name,why:'房主未同意'});pushRoom(r)}return}
  if(m.t==='addbot'&&c.id===r.hostId&&r.status==='lobby'&&r.members.length<6){r.members.push(mkBot(r.members.filter(x=>x.bot).length+1,r.size));pushRoom(r);pushList();return}
  if(m.t==='rmbot'&&c.id===r.hostId&&r.status==='lobby'){const b=r.members.find(x=>x.id===m.id&&x.bot);if(b){r.members=r.members.filter(x=>x!==b);pushRoom(r);pushList()}return}
  if(m.t==='size'&&c.id===r.hostId&&r.status==='lobby'&&[3,4,5].includes(m.n)){r.size=m.n;r.members.forEach(x=>x.card=newCard(m.n));pushRoom(r);return}
  if(m.t==='limit'&&c.id===r.hostId&&r.status==='lobby'&&[5,10,20].includes(m.n)){r.limit=m.n;pushRoom(r);return}
  if(m.t==='level'&&c.id===r.hostId&&r.status==='lobby'&&[1,2,3].includes(m.n)){r.level=m.n;pushRoom(r);return}
  if(m.t==='reroll'&&r.status==='lobby'){const mem=r.members.find(x=>x.id===c.id);if(mem){mem.card=newCard(r.size);pushRoom(r)}return}
  if(m.t==='start'&&c.id===r.hostId&&r.status==='lobby'&&r.members.length>=2){r.status='play';r.pending.forEach(p=>tx(clients.get(p.id),{t:'denied',name:r.name,why:'遊戲已開始'}));r.pending=[];pushList();newGame(r);return}
  if(m.t==='ans'&&r.status==='play'&&r.turn&&r.turn.phase==='answer'){if(answerer(r).id!==c.id)return;
   if(Date.now()>r.turn.ends+GRACE)return;resolve(r,r.turn.key,Number.isFinite(+m.v)?+m.v:-1);return}
  if(m.t==='again'&&c.id===r.hostId&&r.status==='over'){r.members.forEach(x=>x.card=newCard(r.size));newGame(r);return}
  if(m.t==='leave'){leave(c);tx(c,{t:'left'})}});
 ws.on('close',()=>{if(!c||c.ws!==ws)return;c.ws=null;c.timer=setTimeout(()=>{if(c.ws)return;if(c.room)leave(c);rooms.forEach(q=>{q.pending=q.pending.filter(p=>p.id!==c.id)});clients.delete(c.id)},30000)})});
server.listen(process.env.PORT||3000,()=>console.log('九九乘法賓果伺服器已啟動'));
