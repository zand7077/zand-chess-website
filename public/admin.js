const $=id=>document.getElementById(id);
let accounts=[];
const pieceNames={P:'White pawn',N:'White knight',B:'White bishop',R:'White rook',Q:'White queen',K:'White king',p:'Black pawn',n:'Black knight',b:'Black bishop',r:'Black rook',q:'Black queen',k:'Black king','.':'Erase square'};
let editorBoard=Array(64).fill('.');
let selectedPiece='P';
let fenMetadata=['w','KQkq','-','0','1'];
const pieceGlyph={P:'♙',N:'♘',B:'♗',R:'♖',Q:'♕',K:'♔',p:'♟︎',n:'♞',b:'♝',r:'♜',q:'♛',k:'♚'};
function parseEditorFen(fen){
 const parts=fen.trim().split(/\s+/); const rows=(parts[0]||'').split('/');
 if(rows.length!==8) throw Error('The room returned an invalid board position.');
 const board=[];
 for(const row of rows){let rank=[];for(const ch of row){if(/[1-8]/.test(ch))rank.push(...Array(Number(ch)).fill('.'));else rank.push(ch);}if(rank.length!==8)throw Error('The room returned an invalid board position.');board.push(...rank);}
 editorBoard=board;fenMetadata=[parts[1]||'w',parts[2]||'-',parts[3]||'-',parts[4]||'0',parts[5]||'1'];$('board-turn').value=fenMetadata[0];renderBoardEditor();
}
function editorFen(){
 const ranks=[];for(let r=0;r<8;r++){let out='',empty=0;for(let c=0;c<8;c++){const p=editorBoard[r*8+c];if(p==='.')empty++;else{if(empty)out+=empty;empty=0;out+=p;}}if(empty)out+=empty;ranks.push(out);}
 return `${ranks.join('/')} ${$('board-turn').value} ${fenMetadata[1]} ${fenMetadata[2]} ${fenMetadata[3]} ${fenMetadata[4]}`;
}
function renderBoardEditor(){
 const host=$('board-editor');host.innerHTML='';
 editorBoard.forEach((piece,i)=>{const sq=document.createElement('button');sq.type='button';sq.className=`editor-square ${(Math.floor(i/8)+i%8)%2?'dark':'light'}`;sq.setAttribute('aria-label',`Rank ${8-Math.floor(i/8)}, file ${'abcdefgh'[i%8]}${piece==='.'?', empty':', '+pieceNames[piece]}`);if(piece!=='.'){const glyph=document.createElement('span');glyph.className=`editor-piece ${piece===piece.toUpperCase()?'white-piece':'black-piece'}`;glyph.textContent=pieceGlyph[piece];sq.append(glyph);}if(i%8===0){const rank=document.createElement('small');rank.className='editor-coordinate rank';rank.textContent=8-Math.floor(i/8);sq.append(rank);}if(i>=56){const file=document.createElement('small');file.className='editor-coordinate file';file.textContent='abcdefgh'[i%8];sq.append(file);}sq.onclick=()=>{editorBoard[i]=selectedPiece;renderBoardEditor();};host.append(sq);});
}
function selectTool(piece){selectedPiece=piece;document.querySelectorAll('.piece-tool').forEach(b=>b.classList.toggle('active',b.dataset.piece===piece));$('selected-tool-label').textContent=`Selected: ${pieceNames[piece]}`;}
document.querySelectorAll('.piece-tool').forEach(b=>b.addEventListener('click',()=>selectTool(b.dataset.piece)));
$('board-turn').addEventListener('change',()=>{fenMetadata[0]=$('board-turn').value;});
selectTool('P');
async function call(path,body){const r=await fetch(path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const d=await r.json();if(!r.ok)throw Error(d.error||'Request failed');return d}
function message(id,text,error=false){$(id).textContent=text;$(id).style.color=error?'#ff8888':''}
function showConsole(){ $('login').classList.add('hidden');$('console').classList.remove('hidden');$('logout').classList.remove('hidden');loadRooms();loadAccounts()}
$('global-pause').onclick=async()=>{try{const r=await call('/api/admin/timers',{paused:true});message('room-message',`Paused clocks in ${r.affected} active rooms.`);loadRooms()}catch(e){message('room-message',e.message,true)}};
$('global-resume').onclick=async()=>{try{const r=await call('/api/admin/timers',{paused:false});message('room-message',`Resumed clocks in ${r.affected} active rooms.`);loadRooms()}catch(e){message('room-message',e.message,true)}};
$('login-form').addEventListener('submit',async e=>{e.preventDefault();try{await call('/api/admin/login',{password:$('admin-password').value});$('admin-password').value='';showConsole()}catch(err){message('login-error',err.message,true)}});
$('logout').onclick=async()=>{await call('/api/admin/logout',{});location.reload()};
document.querySelectorAll('.tab').forEach(b=>b.onclick=()=>{document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x===b));document.querySelectorAll('.tab-panel').forEach(x=>x.classList.toggle('hidden',x.id!==b.dataset.tab))});
async function loadRooms(){try{const d=await call('/api/admin/overview');$('room-list').innerHTML='';for(const g of d.games){const el=document.createElement('div');el.className='list-item';const info=document.createElement('div');const strong=document.createElement('strong');strong.textContent=g.roomId;const small=document.createElement('small');small.textContent=`${g.white} vs ${g.black} · ${g.status} · ${g.timeControl}`;info.append(strong,small);const b=document.createElement('button');b.textContent='Manage';b.onclick=()=>{$('room-id').value=g.roomId;loadRoom()};el.append(info,b);$('room-list').append(el)}}catch(e){message('room-message',e.message,true)}}
$('refresh-rooms').onclick=loadRooms;
async function loadRoom(){try{const d=await call('/api/admin/rooms/'+encodeURIComponent($('room-id').value.trim().toUpperCase()));$('room-editor').classList.remove('hidden');$('room-summary').textContent=`${d.roomId} · ${d.white} vs ${d.black} · ${d.status} · ${d.paused?'Timers paused':'Timers running'} · Blocked: ${d.blocked.join(', ')||'none'}`;parseEditorFen(d.fen);$('white-time').value=d.whiteTimeMs;$('black-time').value=d.blackTimeMs;$('pause-timers').disabled=d.paused;$('resume-timers').disabled=!d.paused;message('room-message','Room loaded.')}catch(e){$('room-editor').classList.add('hidden');message('room-message',e.message,true)}}
$('load-room').onclick=loadRoom;
async function updateRoom(body){try{await call('/api/admin/rooms/'+encodeURIComponent($('room-id').value.trim().toUpperCase()),body);await loadRoom();await loadRooms();message('room-message','Changes applied.')}catch(e){message('room-message',e.message,true)}}
$('save-fen').onclick=()=>updateRoom({fen:editorFen()});$('apply-force-move').onclick=()=>updateRoom({forceMove:$('force-move').value.trim()});
$('save-times').onclick=()=>updateRoom({whiteTimeMs:Number($('white-time').value),blackTimeMs:Number($('black-time').value)});
$('pause-timers').onclick=()=>updateRoom({paused:true});$('resume-timers').onclick=()=>updateRoom({paused:false});
$('block-white').onclick=()=>updateRoom({blocked:'w'});$('block-black').onclick=()=>updateRoom({blocked:'b'});$('unblock').onclick=()=>updateRoom({blocked:null});
async function loadAccounts(){try{const d=await call('/api/admin/accounts');accounts=d.accounts;renderAccounts()}catch(e){message('account-message',e.message,true)}}
function renderAccounts(){const q=$('account-search').value.toLowerCase();$('account-list').innerHTML='';accounts.filter(a=>(a.username||'').toLowerCase().includes(q)||(a.email||'').toLowerCase().includes(q)).forEach(a=>{const el=document.createElement('div');el.className='list-item';const info=document.createElement('div');const strong=document.createElement('strong');strong.textContent=a.username;const small=document.createElement('small');small.textContent=`ID ${a.id} · ${a.email||'No email'} · Rating ${a.rating??'—'} · Coins ${a.coins??'—'}`;info.append(strong,small);const b=document.createElement('button');b.textContent='Edit';b.onclick=()=>selectAccount(a);el.append(info,b);$('account-list').append(el)})}
$('account-search').oninput=renderAccounts;$('refresh-accounts').onclick=loadAccounts;
function selectAccount(a){$('account-editor').classList.remove('hidden');$('account-id').value=a.id;$('account-title').textContent=`Edit ${a.username} · ID ${a.id}`;$('account-username').value=a.username||'';$('account-email').value=a.email||'';$('account-country').value=a.country||'';$('account-bio').value=a.bio||'';$('account-rating').value=a.rating??800;$('account-coins').value=a.coins??0;$('account-bullet').value=a.bullet_rating??800;$('account-blitz').value=a.blitz_rating??800;$('account-rapid').value=a.rapid_rating??800;$('new-password').value='';message('account-message','')}
$('save-account').onclick=async()=>{const id=$('account-id').value;try{await call(`/api/admin/accounts/${id}`,{username:$('account-username').value,email:$('account-email').value,country:$('account-country').value,bio:$('account-bio').value,rating:Number($('account-rating').value),coins:Number($('account-coins').value),bullet_rating:Number($('account-bullet').value),blitz_rating:Number($('account-blitz').value),rapid_rating:Number($('account-rapid').value)});await loadAccounts();message('account-message','Account updated.')}catch(e){message('account-message',e.message,true)}};
$('reset-password').onclick=async()=>{const id=$('account-id').value;try{await call(`/api/admin/accounts/${id}/password`,{password:$('new-password').value});$('new-password').value='';message('account-message','Password reset successfully.')}catch(e){message('account-message',e.message,true)}};
call('/api/admin/overview').then(showConsole).catch(()=>{});

async function loadFair(){try{const d=await call('/api/admin/fair-play');const host=$('fair-list');host.innerHTML='';if(!d.report.length){host.textContent='Nothing suspicious found in recent games.';return}for(const a of d.report){const el=document.createElement('div');el.className='list-item';const info=document.createElement('div');const strong=document.createElement('strong');strong.textContent=`${a.username} · score ${a.score} · ${a.flags}/${a.games} games flagged`;info.append(strong);for(const sig of a.signals){const small=document.createElement('small');small.style.display='block';small.textContent=`${sig.room}: ${sig.reasons.join('; ')}`;info.append(small)}el.append(info);host.append(el)}}catch(e){$('fair-list').textContent=e.message}}
$('refresh-fair').onclick=loadFair;
