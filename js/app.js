(() => {
const $=id=>document.getElementById(id), cfg=window.APP_CONFIG;
const money=c=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format((Number(c)||0)/100);
const dt=v=>v?new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'—';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const levelNumber=v=>Number(Number(v??3).toFixed(1));
const levelText=v=>levelNumber(v).toFixed(1);
const validLevel=v=>Number.isFinite(Number(v))&&Number(v)>=1&&Number(v)<=5&&Math.abs(Number(v)*10-Math.round(Number(v)*10))<0.00001;
const show=(id,on=true)=>$(id).classList.toggle('hidden',!on);
let db, session, admin=false, members=[], matches=[], publicPlayers=[], publicAutomaticTeams=[], publicToken=null, publicGroupToken=null, publicGroupMatches=[], activePublicMatchId=null;
let activeGroupId=null, activeGroupName=null, userGroups=[];
let teamDrafts=new Map(), dirtyTeamDivisions=new Set(), matchHistoryById=new Map();
const cfgReady=cfg&&cfg.SUPABASE_URL?.startsWith('https://')&&!cfg.SUPABASE_URL.includes('SEU-PROJETO')&&cfg.SUPABASE_PUBLISHABLE_KEY&&!cfg.SUPABASE_PUBLISHABLE_KEY.includes('SUA_CHAVE');
function toast(s){$('toast').textContent=s;show('toast');setTimeout(()=>show('toast',false),3500)}
function msg(id,s,error=false){$(id).textContent=s;$(id).classList.toggle('error',error)}
function setup(){if(!cfgReady||!window.supabase){show('setup');$('setup').textContent='Edite js/config.js com a URL e a publishable key do Supabase.';return false}db=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_PUBLISHABLE_KEY);return true}
async function init(){
 const q=new URLSearchParams(location.search);
 if(q.has('historico')){if(!setup())return;show('public-history');const token=q.get('historico');await loadMatchHistory('history-games-public',token==='1'?null:token);return}
 if(q.has('grupo')){if(!setup())return;show('public-attendance');await loadGroupAttendance(q.get('grupo'));return}
 if(q.has('attendance')){if(!setup())return;show('public-attendance');await loadAttendance(q.get('attendance'));return}
 if(q.has('caixa')){if(!setup())return;show('public-balance');await loadPublicBalance(q.get('caixa'));return}
 if(!setup()){show('login');return}
 const {data}=await db.auth.getSession();session=data.session;renderAuth();
 db.auth.onAuthStateChange((_e,s)=>{session=s;renderAuth();if(session)loadApp().catch(e=>msg('login-message',e.message,true));else{activeGroupId=null;userGroups=[];}});
 if(session)await loadApp();
}
function renderAuth(){show('login',!session);show('dashboard',!!session);show('logout',!!session);if(!session){show('group-switcher-wrap',false);document.querySelectorAll('.header-link.admin-only').forEach(el=>show(el.id,false));}}
$('login-form').addEventListener('submit',async e=>{e.preventDefault();msg('login-message','Entrando…');const {data,error}=await db.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});if(error)return msg('login-message',error.message,true);session=data.session;renderAuth();try{await loadApp()}catch(err){msg('login-message',err.message,true)}});
$('logout').addEventListener('click',async()=>{await db.auth.signOut();session=null;activeGroupId=null;userGroups=[];renderAuth()});
$('signup-form').addEventListener('submit',async e=>{
 e.preventDefault();
 const displayName=$('signup-name').value.trim(),groupName=$('signup-group').value.trim(),email=$('signup-email').value.trim(),password=$('signup-password').value;
 if(displayName.length<2||groupName.length<2||password.length<8)return msg('signup-message','Informe seu nome, um nome para o grupo e uma senha com pelo menos 8 caracteres.',true);
 const button=$('signup-button');button.disabled=true;msg('signup-message','Criando sua conta e seu grupo…');
 try{
  const {data,error}=await db.auth.signUp({email,password,options:{data:{display_name:displayName,group_name:groupName,meufut_create_group:true}}});
  if(error)throw error;
  if(data.session){session=data.session;renderAuth();await loadApp();msg('signup-message','Conta e grupo criados com sucesso.');}
  else{msg('signup-message','Conta criada! Confira seu e-mail para confirmar o cadastro. Seu grupo será criado automaticamente junto com a conta.');}
 }catch(error){msg('signup-message',error.message||'Não foi possível criar a conta.',true)}
 finally{button.disabled=false;}
});
$('group-switcher').addEventListener('change',async e=>{
 const next=e.target.value;
 if(!userGroups.some(g=>g.group_id===next))return;
 activeGroupId=next;localStorage.setItem('meufut.activeGroupId',next);
 const selected=userGroups.find(g=>g.group_id===next);activeGroupName=selected?.group_name||'Meu grupo';
 try{await loadApp()}catch(error){toast(error.message)}
});
$('refresh').addEventListener('click',()=>loadApp().catch(e=>toast(e.message)));
document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x===b));document.querySelectorAll('.tabpage').forEach(x=>x.classList.toggle('hidden',x.id!=='tab-'+b.dataset.tab));if(b.dataset.tab==='history')loadMatchHistory('history-games-admin')}));
$('refresh-history').addEventListener('click',()=>loadMatchHistory('history-games-admin'));
// Back button intentionally behaves exactly like the browser's Back action.
const historyBack=$('history-back');
if(historyBack)historyBack.addEventListener('click',e=>{
 e.preventDefault();
 window.history.back();
});
// Prevent overlapping loads (e.g. form submit + Supabase SIGNED_IN event).
let appLoadPromise = null;
function loadApp() {
 if (!session) return Promise.resolve();
 if (appLoadPromise) return appLoadPromise;
 appLoadPromise = loadAppInternal().finally(() => { appLoadPromise = null; });
 return appLoadPromise;
}
async function refreshGroupPublicLinks(){
 const {data:token,error}=await db.rpc('get_group_attendance_link',{p_group_id:activeGroupId});
 if(error||!token)return;
 const historyLink=document.querySelector('[data-public-history-link]');
 const balanceLink=document.querySelector('[data-public-balance-link]');
 if(historyLink)historyLink.href=`?historico=${encodeURIComponent(token)}`;
 if(balanceLink)balanceLink.href=`?caixa=${encodeURIComponent(token)}`;
}
async function loadAppInternal(){
 if(!session)return;
 teamDrafts.clear();dirtyTeamDivisions.clear();
 const userId = session.user.id;
 const {data:groupRows,error:groupsError}=await db.rpc('get_my_football_groups');
 if(groupsError)throw groupsError;
 userGroups=(groupRows||[]).map(row=>({member_id:row.member_id,group_id:row.group_id,role:row.member_role,group_name:row.group_name||'Meu grupo'}));
 if(!userGroups.length)throw new Error('Sua conta ainda não possui um grupo ativo. Se acabou de se cadastrar, confirme seu e-mail e entre novamente.');
 const remembered=localStorage.getItem('meufut.activeGroupId');
 const selected=userGroups.find(g=>g.group_id===remembered)||userGroups[0];
 activeGroupId=selected.group_id;activeGroupName=selected.group_name;localStorage.setItem('meufut.activeGroupId',activeGroupId);
 const switcher=$('group-switcher');
 switcher.innerHTML=userGroups.map(g=>`<option value="${g.group_id}">${esc(g.group_name)}</option>`).join('');
 switcher.value=activeGroupId;show('group-switcher-wrap',userGroups.length>1);
 const me={id:selected.member_id,role:selected.role};
 admin=me.role==='admin';document.querySelectorAll('.admin-only').forEach(el=>show(el.id?el.id:el,admin));
 const a=await db.from('group_members').select('id,user_id,role,display_name,skill_level,attack_level,defense_level,historical_level,active,is_goalkeeper,is_line_goalkeeper,is_fixed').eq('group_id',activeGroupId).eq('active',true).order('display_name');if(a.error)throw a.error;members=a.data||[];populateCashMembers();updateCashFields();
 const b=await db.from('matches').select('id,title,starts_at,location,player_limit,status,closed_at,vest_washer_member_id,vest_washer_name').eq('group_id',activeGroupId).order('starts_at');if(b.error)throw b.error;
 // Keep the next open games at the top, followed by history (newest completed first).
 const statusRank={scheduled:0,completed:1,cancelled:2};
 matches=Array.from(new Map((b.data||[]).map(match=>[match.id,match])).values())
  .sort((a,b)=>{
   const rank=(statusRank[a.status]??9)-(statusRank[b.status]??9);
   if(rank!==0)return rank;
   const aDate=new Date(a.starts_at).getTime(),bDate=new Date(b.starts_at).getTime();
   return a.status==='scheduled'?aDate-bDate:bDate-aDate;
  });
 show('quick-match-admin',admin&&matches.length>0&&!matches.some(match=>match.status==='scheduled'));
 await renderPlayers();await renderMatches();await renderTeams();await renderCash();renderStats();populateMatches();await loadMatchHistory('history-games-admin');
 await refreshGroupPublicLinks();
}
$('player-form').addEventListener('submit',async e=>{
 e.preventDefault();
 const attack=Number($('player-attack').value),defense=Number($('player-defense').value),history=Number($('player-history').value);
 if(!validLevel(attack)||!validLevel(defense)||!validLevel(history))return toast('Informe os três níveis entre 1,0 e 5,0, com uma casa decimal.');
 const payload={
  group_id:activeGroupId,
  display_name:$('player-name').value.trim(),
  skill_level:Math.round((attack+defense+history)/3),
  attack_level:attack,
  defense_level:defense,
  historical_level:history,
  historical_level_base:history,
  role:'player',
  is_goalkeeper:$('player-is-goalkeeper').checked,
  is_line_goalkeeper:$('player-is-line-goalkeeper').checked,
  is_fixed:$('player-is-fixed').checked
 };
 const {error}=await db.from('group_members').insert(payload);
 if(error)return toast(error.message);
 $('player-name').value='';
 $('player-attack').value='3.0';$('player-defense').value='3.0';$('player-history').value='3.0';
 $('player-is-goalkeeper').checked=false;
 $('player-is-line-goalkeeper').checked=false;
 $('player-is-fixed').checked=false;
 toast('Jogador cadastrado.');
 await loadApp();
});
async function renderPlayers(){
 const el=$('players');el.innerHTML='';
 if(!members.length){el.innerHTML='<div class="empty">Nenhum jogador cadastrado.</div>';return;}
 members.forEach(p=>{
  const isOwnAdmin=p.role==='admin'&&p.user_id===session?.user?.id;
  const badges=[p.role==='admin'?'Administrador':null,p.is_goalkeeper?'Goleiro':null,p.is_line_goalkeeper?'Goleiro linha':null,p.is_fixed?'Fixo · mensalista':null].filter(Boolean);
  const badgeMarkup=badges.length?badges.map(label=>`<span class="player-badge">${label}</span>`).join(''):'<span class="muted small">Sem marcações</span>';
  const attack=levelText(p.attack_level??p.skill_level??3),defense=levelText(p.defense_level??p.skill_level??3),history=levelText(p.historical_level??p.skill_level??3);
  const levelEditor=(field,label,value)=>`<label class="player-level-edit">${label}<input type="number" min="1" max="5" step="0.1" value="${value}" data-level-member="${p.id}" data-level-field="${field}" aria-label="${label} de ${esc(p.display_name)}"></label>`;
  const d=document.createElement('article');d.className='item player-item';
  d.innerHTML=`<div class="player-main"><div class="player-name-row"><b>${esc(p.display_name)}</b></div><div class="player-ratings"><span class="rating-chip">Ataque ${attack}</span><span class="rating-chip">Defesa ${defense}</span><span class="rating-chip">Histórico ${history}</span></div><div class="player-badges">${badgeMarkup}</div></div>${admin?`<div class="player-admin-controls"><label class="check-label"><input type="checkbox" data-player-flag="is_goalkeeper" data-player="${p.id}" ${p.is_goalkeeper?'checked':''}> Goleiro</label><label class="check-label"><input type="checkbox" data-player-flag="is_line_goalkeeper" data-player="${p.id}" ${p.is_line_goalkeeper?'checked':''}> Goleiro linha</label><label class="check-label"><input type="checkbox" data-player-flag="is_fixed" data-player="${p.id}" ${p.is_fixed?'checked':''}> Fixo</label>${levelEditor('attack_level','Ataque',attack)}${levelEditor('defense_level','Defesa',defense)}${levelEditor('historical_level','Histórico',history)}${isOwnAdmin?'<span class="muted small">Sua conta é administradora deste grupo e não pode ser desativada.</span>':`<button class="secondary" data-disable="${p.id}">Desativar</button>`}</div>`:''}`;
  el.appendChild(d);
 });
 el.querySelectorAll('[data-level-field]').forEach(x=>x.onchange=async()=>{
  const id=x.dataset.levelMember,player=members.find(p=>p.id===id);
  if(!player)return;
  const controls=Array.from(el.querySelectorAll(`[data-level-member="${id}"]`));
  const valueFor=field=>Number(controls.find(input=>input.dataset.levelField===field)?.value);
  const levels={attack_level:valueFor('attack_level'),defense_level:valueFor('defense_level'),historical_level:valueFor('historical_level')};
  if(Object.values(levels).some(value=>!validLevel(value))){
   controls.forEach(input=>input.value=levelText(player[input.dataset.levelField]??player.skill_level??3));
   return toast('Use valores entre 1,0 e 5,0, com no máximo uma casa decimal.');
  }
  controls.forEach(input=>input.disabled=true);
  const {data,error}=await db.rpc('update_member_skill_levels',{
   p_member_id:id,p_attack_level:levels.attack_level,p_defense_level:levels.defense_level,p_historical_level:levels.historical_level
  });
  controls.forEach(input=>input.disabled=false);
  if(error){controls.forEach(input=>input.value=levelText(player[input.dataset.levelField]??player.skill_level??3));return toast('Não foi possível atualizar os níveis: '+error.message);}
  player.attack_level=levelNumber(data?.attack_level??levels.attack_level);
  player.defense_level=levelNumber(data?.defense_level??levels.defense_level);
  player.historical_level=levelNumber(data?.historical_level??levels.historical_level);
  player.skill_level=Math.round((player.attack_level+player.defense_level+player.historical_level)/3);
  controls.forEach(input=>input.value=levelText(player[input.dataset.levelField]));
  const card=x.closest('.player-item');
  if(card){
   const ratings=card.querySelector('.player-ratings');
   if(ratings)ratings.innerHTML=`<span class="rating-chip">Ataque ${levelText(player.attack_level)}</span><span class="rating-chip">Defesa ${levelText(player.defense_level)}</span><span class="rating-chip">Histórico ${levelText(player.historical_level)}</span>`;
  }
  toast('Níveis de '+player.display_name+' atualizados.');
 });
 el.querySelectorAll('[data-player-flag]').forEach(x=>x.addEventListener('change',async()=>{
  const id=x.dataset.player,field=x.dataset.playerFlag,next=x.checked;
  const player=members.find(p=>p.id===id);
  x.disabled=true;
  const {error}=await db.from('group_members').update({[field]:next}).eq('id',id).eq('group_id',activeGroupId);
  x.disabled=false;
  if(error){x.checked=!next;toast('Não foi possível salvar a marcação: '+error.message);return;}
  if(player)player[field]=next;
  const labels={is_goalkeeper:'Goleiro',is_line_goalkeeper:'Goleiro linha',is_fixed:'Fixo / mensalista'};
  toast(`${labels[field]} ${next?'ativado':'desativado'} para ${player?.display_name||'jogador'}.`);
  await renderPlayers();
 }));
 el.querySelectorAll('[data-disable]').forEach(x=>x.onclick=async()=>{const player=members.find(p=>p.id===x.dataset.disable);if(player?.role==='admin'&&player.user_id===session?.user?.id)return toast('Sua conta é administradora deste grupo e não pode ser desativada.');if(!confirm('Desativar jogador?'))return;const {error}=await db.from('group_members').update({active:false}).eq('id',x.dataset.disable).eq('group_id',activeGroupId);if(error)toast(error.message);else await loadApp();});
}
$('quick-match-admin').addEventListener('click',()=>createQuickMatch(false));
$('quick-match-public').addEventListener('click',()=>createQuickMatch(true));
async function createQuickMatch(isPublic){
 const button=$(isPublic?'quick-match-public':'quick-match-admin');
 if(button.disabled)return;
 button.disabled=true;
 const oldText=button.textContent;button.textContent='Criando…';
 try{
  const {data,error}=await db.rpc('create_quick_match',{p_group_id:isPublic?null:activeGroupId,p_token:isPublic?publicGroupToken:null});
  if(error)throw error;
  const created=Array.isArray(data)?data[0]:data;
  if(!created)throw new Error('O jogo não foi retornado pelo servidor.');
  toast(`Jogo criado: ${created.match_title||created.title||'Jogo'}`);
  if(isPublic){await loadGroupAttendance(publicGroupToken,created.match_id||created.id);}
  else{await loadApp();}
 }catch(error){
  toast(error.message||'Não foi possível criar o jogo rápido.');
  if(isPublic){try{await loadGroupAttendance(publicGroupToken)}catch(_){}}
  else{try{await loadApp()}catch(_){}}
 }finally{button.disabled=false;button.textContent=oldText;}
}
$('match-form').addEventListener('submit',async e=>{
 e.preventDefault();
 if(!admin)return toast('Somente administradores podem criar jogos.');
 const matchTitle=$('match-name').value.trim();
 if(!matchTitle)return toast('Informe o nome do jogo.');
 const dateValue=$('match-date').value;
 const date=new Date(dateValue);
 if(!dateValue||Number.isNaN(date.getTime()))return toast('Informe uma data e hora válidas.');
 const {error}=await db.from('matches').insert({
  group_id:activeGroupId,
  title:matchTitle,
  starts_at:date.toISOString(),
  location:$('match-location').value.trim()||null,
  player_limit:+$('match-limit').value,
  status:'scheduled'
 });
 if(error)return toast(error.message);
 toast(`Jogo criado: ${matchTitle}`);
 $('match-name').value='';
 $('match-date').value='';
 $('match-location').value='';
 $('match-limit').value='20';
 await loadApp();
});
function matchIsTodayOrPast(match){
 const date=new Date(match.starts_at);
 if(Number.isNaN(date.getTime()))return false;
 const matchDay=new Date(date.getFullYear(),date.getMonth(),date.getDate());
 const now=new Date();
 const today=new Date(now.getFullYear(),now.getMonth(),now.getDate());
 return matchDay<=today;
}
function matchStatusLabel(status){
 if(status==='completed')return 'Encerrada';
 if(status==='cancelled')return 'Cancelada';
 return 'Em aberto';
}
async function renderMatches(){
 const el=$('matches');
 if(!matches.length){el.innerHTML='<div class="empty">Nenhum jogo criado.</div>';return}
 const fragment=document.createDocumentFragment();
 const uniqueMatches=Array.from(new Map(matches.map(match=>[match.id,match])).values());
 for(const m of uniqueMatches){
  const {data:a,error}=await db.from('attendance').select('member_id,status').eq('match_id',m.id);
  if(error)throw error;
  const statusByMember=new Map((a||[]).map(x=>[x.member_id,x.status]));
  const buckets={confirmed:[],declined:[],waitlist:[],pending:[]};
  members.forEach(p=>{
   const status=statusByMember.get(p.id);
   if(status==='confirmed')buckets.confirmed.push(p.display_name);
   else if(status==='declined')buckets.declined.push(p.display_name);
   else if(status==='waitlist')buckets.waitlist.push(p.display_name);
   else buckets.pending.push(p.display_name);
  });
  const {data:teamRows,error:teamError}=await db.from('teams')
   .select('id,name,score').eq('match_id',m.id).order('name');
  if(teamError)throw teamError;
  const teams=teamRows||[];
  const allScoresSaved=teams.length>=2&&teams.every(t=>t.score!==null&&t.score!==undefined);
  const scoreMarkup=allScoresSaved
   ? `<small class="match-final-score"><b>Placar final:</b> ${teams.map(t=>`${esc(t.name)} ${t.score}`).join(' · ')}</small>`
   : (m.status==='completed'?'<small class="muted small">Placar não informado.</small>':'');
  const count=buckets.confirmed.length;
  const listMarkup=(names,emptyText)=>names.length?`<ul>${names.map(name=>`<li>${esc(name)}</li>`).join('')}</ul>`:`<p class="muted small">${emptyText}</p>`;
  const statusLabel=matchStatusLabel(m.status);
  const washerMemberIsActive=members.some(player=>player.id===m.vest_washer_member_id);
  const washerInactiveOption=m.vest_washer_member_id&&!washerMemberIsActive
   ? `<option value="${esc(m.vest_washer_member_id)}" selected>${esc(washerName||'Jogador inativo')}</option>`:'';
  const washerOptions=`<option value="" ${m.vest_washer_member_id?'':'selected'}>Não definido</option>${washerInactiveOption}${members.map(player=>`<option value="${esc(player.id)}" ${player.id===m.vest_washer_member_id?'selected':''}>${esc(player.display_name)}</option>`).join('')}`;
  const washerControl=admin
   ? `<details class="match-washer-settings" style="margin:12px 0"><summary style="cursor:pointer;font-weight:600">🧺 Definir ou alterar responsável pelos coletes</summary><div class="match-washer-control" style="display:flex;align-items:end;gap:8px;flex-wrap:wrap;margin:10px 0 0"><label for="vest-washer-${esc(m.id)}" style="flex:1;min-width:220px">Responsável<select id="vest-washer-${esc(m.id)}" data-vest-washer-select="${esc(m.id)}">${washerOptions}</select></label><button class="secondary" data-save-vest-washer="${esc(m.id)}">Salvar responsável</button></div></details>`:'';
  const closeButton=admin&&m.status==='scheduled'&&matchIsTodayOrPast(m)
   ? `<button class="primary" data-close-match="${m.id}">Encerrar e salvar placar</button>`:'';
  const editScoreButton=admin&&m.status==='completed'
   ? `<button class="secondary" data-edit-score="${m.id}">Corrigir placar</button>`:'';
  const deleteButton=admin
   ? `<button class="secondary" data-delete-match="${m.id}" style="border-color:#ef4444;color:#b91c1c">Excluir jogo</button>`:'';
  const shareInviteButton=admin&&m.status==='scheduled'
   ? `<button class="secondary" data-share-invite="${esc(m.id)}">📲 Avisar turma no WhatsApp</button>`:'';
  const actions=[shareInviteButton,closeButton,editScoreButton,deleteButton].filter(Boolean).join('');
  const d=document.createElement('article');
  d.className='item match-item';
  d.innerHTML=`<div class="match-summary"><div>
      <b>${esc(m.title)}</b>
      <small>${dt(m.starts_at)}${m.location?' · '+esc(m.location):''}</small>
      <span class="pill">${statusLabel}</span> <span class="pill">${count}${m.player_limit?' / '+m.player_limit:''} confirmados</span>
      ${scoreMarkup}
    </div>${actions?`<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">${actions}</div>`:''}</div>
    ${washerControl}
    <details class="attendance-details"><summary>Ver lista de presença · ${count} confirmados, ${buckets.pending.length} pendentes</summary>
      <div class="roster-counts"><span class="status-chip status-confirmed">${count} confirmados</span><span class="status-chip status-declined">${buckets.declined.length} não vão</span><span class="status-chip status-pending">${buckets.pending.length} pendentes</span><span class="status-chip status-waitlist">${buckets.waitlist.length} em espera</span></div>
      <div class="attendance-columns">
       <section><h3>✅ Confirmados</h3>${listMarkup(buckets.confirmed,'Ninguém confirmou ainda.')}</section>
       <section><h3>⏳ Pendentes</h3>${listMarkup(buckets.pending,'Todos responderam.')}</section>
       <section><h3>❌ Não vão</h3>${listMarkup(buckets.declined,'Nenhuma recusa.')}</section>
       <section><h3>📋 Lista de espera</h3>${listMarkup(buckets.waitlist,'Ninguém na lista de espera.')}</section>
      </div>
    </details>`;
  fragment.appendChild(d);
 }
 el.replaceChildren(fragment);
 el.querySelectorAll('[data-close-match]').forEach(b=>b.onclick=()=>closeMatchWithScore(b.dataset.closeMatch,false));
 el.querySelectorAll('[data-edit-score]').forEach(b=>b.onclick=()=>closeMatchWithScore(b.dataset.editScore,true));
 el.querySelectorAll('[data-delete-match]').forEach(b=>b.onclick=()=>deleteMatch(b.dataset.deleteMatch));
 el.querySelectorAll('[data-share-invite]').forEach(b=>b.onclick=()=>shareMatchInviteToWhatsApp(b.dataset.shareInvite));
 el.querySelectorAll('[data-save-vest-washer]').forEach(b=>b.onclick=()=>saveVestWasher(b.dataset.saveVestWasher));
}
async function saveVestWasher(matchId){
 if(!admin)return toast('Somente administradores podem definir o responsável pelos coletes.');
 const select=$(`vest-washer-${matchId}`);
 if(!select)return toast('Campo do responsável não encontrado. Atualize o painel e tente novamente.');
 const memberId=select.value||null;
 const {data,error}=await db.rpc('set_match_vest_washer',{p_match_id:matchId,p_member_id:memberId});
 if(error)return toast('Não foi possível salvar o responsável: '+error.message);
 const match=matches.find(item=>item.id===matchId);
 if(match){
  match.vest_washer_member_id=data?.vest_washer_member_id??memberId;
  match.vest_washer_name=data?.vest_washer_name??(members.find(player=>player.id===memberId)?.display_name||null);
 }
 toast(memberId?'Responsável pelos coletes salvo.':'Responsável pelos coletes removido.');
 await renderMatches();
 await loadMatchHistory('history-games-admin');
}
async function closeMatchWithScore(matchId,editing=false){
 if(!admin)return toast('Somente administradores podem encerrar jogos ou corrigir placares.');
 const match=matches.find(item=>item.id===matchId);
 if(!match)return toast('Jogo não encontrado. Atualize o painel e tente novamente.');
 if(!editing&&match.status!=='scheduled')return toast('Este jogo não está em aberto.');
 if(editing&&match.status!=='completed')return toast('Somente jogos encerrados permitem corrigir o placar.');
 if(!editing&&!matchIsTodayOrPast(match))return toast('Só é possível encerrar o jogo no dia do jogo ou depois dele.');
 const {data:teamRows,error}=await db.from('teams')
  .select('id,name,score').eq('match_id',matchId).order('name');
 if(error)return toast('Não foi possível carregar a divisão salva: '+error.message);
 const teams=teamRows||[];
 if(teams.length<2)return toast('Ainda não há uma divisão de pelo menos dois times salva. Vá à aba Times e sorteie a divisão utilizada antes de encerrar o jogo.');
 const rosterByTeam=new Map(teams.map(team=>[team.id,[]]));
 const {data:rosterRows,error:rosterError}=await db.from('team_players')
  .select('team_id,member_id,group_members(display_name)')
  .in('team_id',teams.map(team=>team.id));
 if(rosterError)return toast('Não foi possível carregar os jogadores dos times: '+rosterError.message);
 for(const row of rosterRows||[]){
  const names=rosterByTeam.get(row.team_id);
  if(names)names.push(row.group_members?.display_name||'Jogador não encontrado');
 }
 for(const names of rosterByTeam.values())names.sort((a,b)=>a.localeCompare(b,'pt-BR',{sensitivity:'base'}));
 const actionText=editing?'corrigir o placar':'encerrar o jogo e salvar o placar';
 if(!confirm(`Deseja ${actionText} "${match.title}"?\n\nInforme os gols de cada time nas próximas janelas.${editing?' A divisão salva será mantida.':' A divisão atual ficará registrada no histórico e o jogo deixará de aceitar novas confirmações pelo link do grupo.'}`))return;
 const scores=[];
 for(const team of teams){
  let score=null;
  const roster=rosterByTeam.get(team.id)||[];
  const rosterText=roster.length?roster.map(name=>`• ${name}`).join('\n'):'(nenhum jogador encontrado)';
  while(score===null){
   const raw=window.prompt(`Placar final — ${team.name}\n\nJogadores do time:\n${rosterText}\n\nInforme os gols (número inteiro, zero ou maior):`,team.score===null||team.score===undefined?'0':String(team.score));
   if(raw===null)return;
   const normalized=raw.trim();
   if(/^\d+$/.test(normalized)&&Number.isSafeInteger(Number(normalized))&&Number(normalized)<=2147483647){
    score=Number(normalized);
   }else{
    alert('Informe um número inteiro igual ou maior que zero.');
   }
  }
  scores.push({team_id:team.id,score});
 }
 const {error:saveError}=await db.rpc('close_match_with_scores',{p_match_id:matchId,p_scores:scores});
 if(saveError)return toast('Não foi possível salvar o placar: '+saveError.message);
 toast(editing?'Placar corrigido.':'Jogo encerrado e placar salvo.');
 await loadApp();
}
async function deleteMatch(matchId){
 if(!admin)return toast('Somente administradores podem excluir jogos.');
 const match=matches.find(item=>item.id===matchId);
 if(!match)return toast('Jogo não encontrado. Atualize a página e tente novamente.');
 const warning=`Deseja realmente excluir o jogo "${match.title}" (${dt(match.starts_at)})?\n\nEsta ação remove o jogo, as presenças, os links e os times associados. Não pode ser desfeita.`;
 if(!confirm(warning))return;
 const {error}=await db.from('matches').delete().eq('id',matchId).eq('group_id',activeGroupId);
 if(error){
  console.error('Erro ao excluir jogo:',error);
  return toast('Não foi possível excluir o jogo: '+error.message);
 }
 toast('Jogo excluído.');
 await loadApp();
}
$('group-attendance-link').addEventListener('click',makeGroupAttendanceLink);
$('copy-group-attendance-link').addEventListener('click',copyExistingGroupAttendanceLink);
function groupAttendanceUrl(token){
 return location.origin+location.pathname+'?grupo='+encodeURIComponent(token);
}
function whatsappMessageUrl(text){
 return 'https://wa.me/?text='+encodeURIComponent(String(text||''));
}
async function copyWhatsAppMessage(text){
 try{
  if(navigator.clipboard&&window.isSecureContext){
   await navigator.clipboard.writeText(text);
   toast('Mensagem copiada. Cole no grupo do WhatsApp.');
   return true;
  }
 }catch(error){console.warn('Clipboard API falhou ao copiar mensagem do WhatsApp.',error)}
 const textarea=document.createElement('textarea');
 textarea.value=text;textarea.setAttribute('readonly','');
 textarea.style.position='fixed';textarea.style.left='-9999px';textarea.style.top='0';
 document.body.appendChild(textarea);textarea.focus();textarea.select();
 let copied=false;
 try{copied=document.execCommand('copy')}catch(error){console.warn('Cópia alternativa da mensagem falhou.',error)}
 textarea.remove();
 if(copied){toast('Mensagem copiada. Cole no grupo do WhatsApp.');return true}
 window.prompt('Copie a mensagem para enviar no WhatsApp:',text);
 return false;
}
function openWhatsAppMessage(text){
 const popup=window.open(whatsappMessageUrl(text),'_blank');
 if(popup){try{popup.opener=null}catch{};return true}
 void copyWhatsAppMessage(text);
 return false;
}
function buildMatchInviteMessage(match,token){
 const rows=[
  '⚽ *Novo jogo!*',
  '',
  `*${match.title||'Jogo'}*`,
  `📅 ${dt(match.starts_at)}`
 ];
 if(match.location)rows.push(`📍 ${match.location}`);
 rows.push('', 'Confirme sua presença pelo link:', groupAttendanceUrl(token));
 return rows.join('\n');
}
async function shareMatchInviteToWhatsApp(matchId){
 if(!admin)return toast('Somente administradores podem compartilhar o aviso do jogo.');
 const match=matches.find(item=>item.id===matchId);
 if(!match||match.status!=='scheduled')return toast('Este jogo não está em aberto.');
 // Open a blank tab synchronously so the browser does not block WhatsApp after the RPC returns.
 const popup=window.open('about:blank','_blank');
 try{
  const {data,error}=await db.rpc('get_group_attendance_link',{p_group_id:activeGroupId});
  if(error)throw error;
  if(!data){if(popup&&!popup.closed)popup.close();return toast('Ainda não existe um link do grupo. Gere um novo link antes de avisar a turma.');}
  const message=buildMatchInviteMessage(match,data);
  const url=whatsappMessageUrl(message);
  if(popup&&!popup.closed){popup.location.href=url;try{popup.opener=null}catch{};return}
  await copyWhatsAppMessage(message);
 }catch(error){
  if(popup&&!popup.closed)popup.close();
  console.error('Não foi possível preparar o aviso do WhatsApp:',error);
  toast('Não foi possível preparar a mensagem: '+(error.message||error));
 }
}
async function copyLinkToClipboard(url,successMessage){
 try{
  await navigator.clipboard.writeText(url);
  toast(successMessage);
 }catch{
  prompt('Copie o link do grupo:',url);
 }
}
async function makeGroupAttendanceLink(){
 if(!admin)return toast('Somente administradores podem gerar o link do grupo.');
 if(!confirm('Gerar um NOVO link para o grupo? O link atual deixará de funcionar e deverá ser substituído em todos os lugares onde foi compartilhado.'))return;
 const {data,error}=await db.rpc('create_group_attendance_link',{p_group_id:activeGroupId});
 if(error)return toast('Não foi possível gerar o novo link do grupo: '+error.message);
 if(!data)return toast('O banco não retornou o novo link.');
 const url=groupAttendanceUrl(data);
 await copyLinkToClipboard(url,'Novo link gerado e copiado. O link anterior foi invalidado.');
}
async function copyExistingGroupAttendanceLink(){
 if(!admin)return toast('Somente administradores podem copiar o link do grupo.');
 const button=$('copy-group-attendance-link');
 button.disabled=true;
 try{
  const {data,error}=await db.rpc('get_group_attendance_link',{p_group_id:activeGroupId});
  if(error){
   console.error('Erro ao recuperar o link do grupo:',error);
   return toast('Não foi possível recuperar o link existente: '+error.message);
  }
  if(!data){
   return alert('Ainda não há um link existente que possa ser recuperado.\n\nComo os links criados antes desta atualização eram armazenados somente como hash, será necessário clicar uma vez em “Gerar novo link para o grupo”. Depois disso, este botão poderá copiar o link sem renová-lo.');
  }
  await copyLinkToClipboard(groupAttendanceUrl(data),'Link existente copiado. Ele continua válido e não foi renovado.');
 }finally{
  button.disabled=false;
 }
}
function populateMatches(){
 const s=$('draw-match'),old=s.value;
 s.innerHTML=matches.filter(m=>m.status==='scheduled').map(m=>`<option value="${m.id}">${esc(m.title)} — ${dt(m.starts_at)}</option>`).join('');
 if(old)s.value=old;
 populateCashMatches();
}
function populateCashMatches(){
 const s=$('cash-match');
 if(!s)return;
 const old=s.value;
 // Completed games are valid for recording their court payment; cancelled games are excluded.
 const eligible=matches.filter(m=>m.status!=='cancelled');
 s.innerHTML='<option value="">Selecione um jogo…</option>'+eligible.map(m=>`<option value="${m.id}">${esc(m.title)} — ${new Date(m.starts_at).toLocaleDateString('pt-BR')}</option>`).join('');
 if(eligible.some(m=>m.id===old))s.value=old;
 updateCashDescription();
}
function monthReferenceLabel(value){
 if(!value)return '';
 const parts=value.split('-');
 if(parts.length!==2)return '';
 const year=Number(parts[0]),month=Number(parts[1]);
 if(!year||month<1||month>12)return '';
 const monthName=new Intl.DateTimeFormat('pt-BR',{month:'long',timeZone:'UTC'}).format(new Date(Date.UTC(year,month-1,1)));
 return `${monthName}/${year}`;
}
function matchDateLabel(match){
 const date=new Date(match.starts_at);
 return Number.isNaN(date.getTime())?'':date.toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit',year:'numeric'});
}
function updateCashDescription(){
 const description=$('cash-description');
 if(!description)return;
 if($('cash-type').value==='income'){
  const monthLabel=monthReferenceLabel($('cash-month').value);
  description.value=monthLabel?`Mensalidade mês ${monthLabel}`:'';
  $('cash-description-help').textContent=monthLabel
   ?`Descrição automática para a referência ${monthLabel}.`
   :'Selecione o mês de referência.';
 }else{
  const selectedMatch=$('cash-match').value;
  const match=matches.find(m=>m.id===selectedMatch);
  const dateLabel=match?matchDateLabel(match):'';
  description.value=dateLabel?`Pagamento quadra + ${dateLabel}`:'';
  $('cash-description-help').textContent=match
   ?`Despesa vinculada a ${match.title}, em ${dateLabel}.`
   :'Selecione o jogo ao qual o pagamento da quadra se refere.';
 }
}
function shufflePlayers(list){
 const copy=[...list];
 for(let i=copy.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[copy[i],copy[j]]=[copy[j],copy[i]];}
 return copy;
}
function playerOverallSkill(player){return (Number(player.attack_level??player.skill_level??3)+Number(player.defense_level??player.skill_level??3)+Number(player.historical_level??player.skill_level??3))/3;}
function chooseBalancedTeam(teams,player){
 const minCount=Math.min(...teams.map(team=>team.players.length));
 const candidates=teams.filter(team=>team.players.length===minCount);
 const costs=candidates.map(candidate=>{
  const future=teams.map(team=>({
   attack:team.sumAttack+(team===candidate?Number(player.attack_level):0),
   defense:team.sumDefense+(team===candidate?Number(player.defense_level):0),
   history:team.sumHistory+(team===candidate?Number(player.historical_level):0)
  }));
  let cost=0;
  for(const key of ['attack','defense','history']){
   const mean=future.reduce((sum,team)=>sum+team[key],0)/future.length;
   cost+=future.reduce((sum,team)=>sum+Math.pow(team[key]-mean,2),0);
  }
  return {team:candidate,cost};
 });
 const lowest=Math.min(...costs.map(item=>item.cost));
 const best=costs.filter(item=>Math.abs(item.cost-lowest)<0.000001).map(item=>item.team);
 return best[Math.floor(Math.random()*best.length)];
}
function addPlayerToTeam(team,player){
 team.players.push(player);
 team.sumAttack+=Number(player.attack_level);
 team.sumDefense+=Number(player.defense_level);
 team.sumHistory+=Number(player.historical_level);
}
$('draw-form').addEventListener('submit',async e=>{
 e.preventDefault();
 const matchId=$('draw-match').value;
 const teamCount=Number($('team-count').value);
 if(!matchId)return toast('Crie um jogo primeiro.');
 const {data:attendance,error}=await db.from('attendance')
  .select('member_id,group_members(id,group_id,display_name,skill_level,attack_level,defense_level,historical_level,active,is_goalkeeper,is_line_goalkeeper)')
  .eq('match_id',matchId).eq('status','confirmed');
 if(error)return toast('Não foi possível carregar os confirmados: '+error.message);
 const attendanceRows=attendance||[];
 const inactiveConfirmed=attendanceRows.filter(row=>row.group_members && row.group_members.active===false).length;
 const players=Array.from(new Map(attendanceRows
  .filter(row=>row.group_members && row.group_members.active===true && row.group_members.id===row.member_id && row.group_members.group_id===activeGroupId)
  .map(row=>row.group_members).map(player=>[player.id,player])).values())
  .map(player=>({
   ...player,
   attack_level:levelNumber(player.attack_level??player.skill_level??3),
   defense_level:levelNumber(player.defense_level??player.skill_level??3),
   historical_level:levelNumber(player.historical_level??player.skill_level??3)
  }));
 if(players.length<teamCount){
  const extra=inactiveConfirmed?' Há '+inactiveConfirmed+' confirmado(s) desativado(s), que foram ignorados no sorteio.':'';
  return toast('Não há jogadores ativos suficientes para essa quantidade de times.'+extra);
 }
 const primaryKeepers=shufflePlayers(players.filter(p=>p.is_goalkeeper));
 const lineKeepers=shufflePlayers(players.filter(p=>p.is_line_goalkeeper&&!p.is_goalkeeper));
 const chosenKeepers=primaryKeepers.slice(0,teamCount);
 if(chosenKeepers.length<teamCount)chosenKeepers.push(...lineKeepers.slice(0,teamCount-chosenKeepers.length));
 const teams=Array.from({length:teamCount},(_,i)=>({
  name:'Time '+String.fromCharCode(65+i),players:[],sumAttack:0,sumDefense:0,sumHistory:0,goalkeeper_member_id:null
 }));
 const selectedKeeperIds=new Set(chosenKeepers.map(p=>p.id));
 const orderedKeepers=shufflePlayers(chosenKeepers).sort((a,b)=>playerOverallSkill(b)-playerOverallSkill(a));
 for(const keeper of orderedKeepers){
  const team=chooseBalancedTeam(teams,keeper);
  team.goalkeeper_member_id=keeper.id;
  addPlayerToTeam(team,keeper);
 }
 const fieldPlayers=shufflePlayers(players.filter(p=>!selectedKeeperIds.has(p.id)))
  .sort((a,b)=>playerOverallSkill(b)-playerOverallSkill(a));
 for(const player of fieldPlayers)addPlayerToTeam(chooseBalancedTeam(teams,player),player);
 const payload=teams.map(team=>({
  name:team.name,
  goalkeeper_member_id:team.goalkeeper_member_id,
  players:team.players.map(player=>({member_id:player.id,skill_level:Math.round(playerOverallSkill(player)),attack_level:player.attack_level,defense_level:player.defense_level,historical_level:player.historical_level}))
 }));
 const {error:saveError}=await db.rpc('save_balanced_teams',{p_match_id:matchId,p_teams:payload});
 if(saveError)return toast('Não foi possível salvar os times: '+saveError.message);
 teamDrafts.delete(matchId);dirtyTeamDivisions.delete(matchId);
 await renderTeams();
 const assignedCount=teams.filter(team=>team.goalkeeper_member_id!==null).length;
 const keeperSummary=assignedCount===teamCount
  ? 'Todos os times têm goleiro designado.'
  : `${assignedCount} de ${teamCount} times têm goleiro designado; os demais ficaram sem goleiro por falta de jogadores elegíveis.`;
 const skippedNote=inactiveConfirmed?` ${inactiveConfirmed} confirmado(s) desativado(s) ficaram fora do sorteio.`:'';
 toast('Times sorteados equilibrando ataque, defesa e histórico. '+keeperSummary+skippedNote);
});
async function renderTeams(){
 const el=$('teams');el.innerHTML='';
 let savedDivisionCount=0;
 for(const match of matches){
  let teams=teamDrafts.get(match.id);
  if(!teams){
   const {data:teamRows,error}=await db.from('teams').select('id,name,score').eq('match_id',match.id).order('name');
   if(error)throw error;
   teams=[];
   for(const team of teamRows||[]){
    const {data:players,error:playersError}=await db.from('team_players')
     .select('member_id,skill_level_at_draw,attack_level_at_draw,defense_level_at_draw,historical_level_at_draw,is_assigned_goalkeeper,group_members(id,display_name,active,is_goalkeeper,is_line_goalkeeper)')
     .eq('team_id',team.id);
    if(playersError)throw playersError;
    const roster=(players||[]).map(p=>({
     id:p.member_id,
     display_name:p.group_members?.display_name||'Jogador não encontrado',
     active:p.group_members?.active===true,
     is_goalkeeper:p.group_members?.is_goalkeeper===true,
     is_line_goalkeeper:p.group_members?.is_line_goalkeeper===true,
     skill_level_at_draw:Number(p.skill_level_at_draw)||0,
     attack_level_at_draw:levelNumber(p.attack_level_at_draw??p.skill_level_at_draw??3),
     defense_level_at_draw:levelNumber(p.defense_level_at_draw??p.skill_level_at_draw??3),
     historical_level_at_draw:levelNumber(p.historical_level_at_draw??p.skill_level_at_draw??3),
     is_assigned_goalkeeper:p.is_assigned_goalkeeper===true
    }));
    const goalkeeper=roster.find(p=>p.is_assigned_goalkeeper);
    teams.push({id:team.id,name:team.name,score:team.score,goalkeeper_member_id:goalkeeper?.id||null,players:roster});
   }
   teamDrafts.set(match.id,teams);
  }
  if(!teams.length)continue;
  savedDivisionCount+=teams.length;
  const editable=admin&&match.status==='scheduled';
  const isDirty=dirtyTeamDivisions.has(match.id);
  const teamCards=teams.map(team=>{
   const roster=[...team.players].sort((a,b)=>Number(b.id===team.goalkeeper_member_id)-Number(a.id===team.goalkeeper_member_id)||a.display_name.localeCompare(b.display_name,'pt-BR',{sensitivity:'base'}));
   const average=key=>roster.length?levelText(roster.reduce((sum,p)=>sum+Number(p[key]??p.skill_level_at_draw??3),0)/roster.length):'—';
   const averageAttack=average('attack_level_at_draw'),averageDefense=average('defense_level_at_draw'),averageHistory=average('historical_level_at_draw');
   const playerRows=roster.map(player=>{
    const keeper=player.id===team.goalkeeper_member_id;
    const inactiveNote=player.active?'':' <span class="muted small">(jogador desativado; mantido na divisão)</span>';
    const mover=editable?`<label class="team-move-control">Mover para<select data-player-move="${esc(player.id)}" data-match-move="${esc(match.id)}" data-current-team="${esc(team.name)}" ${player.active?'':'disabled'}>${teams.map(target=>`<option value="${esc(target.name)}" ${target.name===team.name?'selected':''}>${esc(target.name)}</option>`).join('')}</select></label>`:'';
    const playerRatings=`<span class="muted small">(Ataque ${levelText(player.attack_level_at_draw)} · Defesa ${levelText(player.defense_level_at_draw)} · Histórico ${levelText(player.historical_level_at_draw)})</span>`;
    return `<li class="team-player-row"><div><span>${esc(player.display_name)}</span> ${keeper?'<span class="goalkeeper-tag">🧤 Goleiro deste time</span>':''} ${playerRatings}${inactiveNote}</div>${mover}</li>`;
   }).join('');
   return `<article class="team"><div class="team-title-row"><h3>${esc(team.name)}</h3><span class="pill">Médias · Ataque ${averageAttack} · Defesa ${averageDefense} · Histórico ${averageHistory}</span>${team.score!==null&&team.score!==undefined?`<span class="pill">Placar: ${team.score}</span>`:''}</div><small>${match.status==='scheduled'?'':matchStatusLabel(match.status)}</small><ul class="team-roster">${playerRows}</ul></article>`;
  }).join('');
  const controls=editable?`<div class="team-division-actions"><p class="muted small">Ajuste a divisão pelos seletores “Mover para”. Cada time precisa manter ao menos um jogador.</p><div><button class="primary" data-save-division="${esc(match.id)}" ${isDirty?'':'disabled'}>Salvar divisão ajustada</button> <button class="secondary" data-cancel-division="${esc(match.id)}" ${isDirty?'':'disabled'}>Descartar ajustes</button></div></div>`:'';
  const block=document.createElement('section');
  block.className='team-division-block';
  block.innerHTML=`<div class="team-division-heading"><div><h3>${esc(match.title)}</h3><small>${dt(match.starts_at)} · ${matchStatusLabel(match.status)}</small></div><div class="team-heading-actions"><button type="button" class="secondary" data-copy-division="${esc(match.id)}">Copiar divisão</button><button type="button" class="secondary" data-share-division="${esc(match.id)}">📲 Compartilhar divisão</button>${isDirty?'<span class="pill team-unsaved">Alterações não salvas</span>':''}</div></div>${controls}<div class="team-grid">${teamCards}</div>`;
  el.appendChild(block);
 }
 if(!savedDivisionCount)el.innerHTML='<div class="empty">Nenhum time sorteado.</div>';
}

function buildDivisionClipboardText(matchId){
 const match=matches.find(item=>item.id===matchId);
 const teams=teamDrafts.get(matchId)||[];
 if(!match||!teams.length)return '';
 const sections=teams.map(team=>{
  const roster=[...team.players].sort((a,b)=>Number(b.id===team.goalkeeper_member_id)-Number(a.id===team.goalkeeper_member_id)||a.display_name.localeCompare(b.display_name,'pt-BR',{sensitivity:'base'}));
  const names=roster.map(player=>`- ${player.display_name}${player.id===team.goalkeeper_member_id?' 🧤':''}`);
  return [team.name,...names].join('\n');
 });
 return [`Jogo: ${match.title}`,`Data: ${dt(match.starts_at)}`,'',...sections].join('\n\n').trim();
}
function buildDivisionWhatsAppMessage(matchId){
 const match=matches.find(item=>item.id===matchId);
 const teams=teamDrafts.get(matchId)||[];
 if(!match||!teams.length)return '';
 const sections=teams.map(team=>{
  const roster=[...team.players].sort((a,b)=>Number(b.id===team.goalkeeper_member_id)-Number(a.id===team.goalkeeper_member_id)||a.display_name.localeCompare(b.display_name,'pt-BR',{sensitivity:'base'}));
  const names=roster.map(player=>`- ${player.display_name}${player.id===team.goalkeeper_member_id?' 🧤':''}`);
  return [team.name,...names].join('\n');
 });
 const rows=['⚽ *Times definidos!*','',`*${match.title}*`,`📅 ${dt(match.starts_at)}`];
 if(match.location)rows.push(`📍 ${match.location}`);
 rows.push('',...sections);
 return rows.join('\n').trim();
}
async function copyDivisionToClipboard(matchId){
 const text=buildDivisionClipboardText(matchId);
 if(!text)return toast('Não encontrei a divisão para copiar.');
 if(dirtyTeamDivisions.has(matchId))toast('Copiando a divisão exibida, incluindo os ajustes ainda não salvos.');
 try{
  if(navigator.clipboard&&window.isSecureContext){
   await navigator.clipboard.writeText(text);
   toast('Divisão copiada! Os níveis e placares não foram incluídos.');
   return;
  }
 }catch(error){console.warn('Clipboard API falhou; tentando método alternativo.',error)}
 const textarea=document.createElement('textarea');
 textarea.value=text;textarea.setAttribute('readonly','');
 textarea.style.position='fixed';textarea.style.left='-9999px';textarea.style.top='0';
 document.body.appendChild(textarea);textarea.focus();textarea.select();
 let copied=false;
 try{copied=document.execCommand('copy')}catch(error){console.warn('Cópia alternativa falhou.',error)}
 textarea.remove();
 if(copied)toast('Divisão copiada! Os níveis e placares não foram incluídos.');
 else window.prompt('Copie a divisão abaixo:',text);
}

$('teams').addEventListener('change',async e=>{
 const select=e.target.closest('[data-player-move]');
 if(!select)return;
 if(!admin)return toast('Somente administradores podem ajustar a divisão.');
 const matchId=select.dataset.matchMove,playerId=select.dataset.playerMove,targetName=select.value,currentName=select.dataset.currentTeam;
 const match=matches.find(m=>m.id===matchId);
 if(!match||match.status!=='scheduled')return toast('Somente jogos em aberto podem ter a divisão ajustada.');
 const teams=teamDrafts.get(matchId)||[];
 const source=teams.find(t=>t.name===currentName),target=teams.find(t=>t.name===targetName);
 if(!source||!target||source===target){await renderTeams();return;}
 if(source.players.length<=1){toast('Cada time precisa manter ao menos um jogador.');await renderTeams();return;}
 const index=source.players.findIndex(p=>p.id===playerId);
 if(index<0){await renderTeams();return;}
 const [player]=source.players.splice(index,1);
 if(source.goalkeeper_member_id===player.id)source.goalkeeper_member_id=null;
 target.players.push(player);
 if(!target.goalkeeper_member_id&&(player.is_goalkeeper||player.is_line_goalkeeper))target.goalkeeper_member_id=player.id;
 dirtyTeamDivisions.add(matchId);
 await renderTeams();
});

$('teams').addEventListener('click',async e=>{
 const share=e.target.closest('[data-share-division]');
 if(share){
  const matchId=share.dataset.shareDivision;
  if(dirtyTeamDivisions.has(matchId))toast('Compartilhando a divisão exibida, incluindo os ajustes ainda não salvos.');
  const text=buildDivisionWhatsAppMessage(matchId);
  if(!text)return toast('Não encontrei a divisão para compartilhar.');
  openWhatsAppMessage(text);
  return;
 }
 const copy=e.target.closest('[data-copy-division]');
 if(copy){await copyDivisionToClipboard(copy.dataset.copyDivision);return;}
 const save=e.target.closest('[data-save-division]');
 if(save){await saveManualDivision(save.dataset.saveDivision);return;}
 const cancel=e.target.closest('[data-cancel-division]');
 if(cancel){
  const matchId=cancel.dataset.cancelDivision;
  if(dirtyTeamDivisions.has(matchId)&&!confirm('Descartar todos os ajustes manuais desta divisão?'))return;
  dirtyTeamDivisions.delete(matchId);teamDrafts.delete(matchId);await renderTeams();
 }
});

async function saveManualDivision(matchId){
 if(!admin)return toast('Somente administradores podem ajustar a divisão.');
 const match=matches.find(m=>m.id===matchId);
 if(!match||match.status!=='scheduled')return toast('Somente jogos em aberto podem ter a divisão ajustada.');
 if(!dirtyTeamDivisions.has(matchId))return;
 const teams=teamDrafts.get(matchId)||[];
 if(teams.length<2)return toast('A divisão precisa ter pelo menos dois times.');
 if(teams.some(team=>team.players.length===0))return toast('Cada time precisa ter ao menos um jogador.');
 const playerIds=teams.flatMap(team=>team.players.map(player=>player.id));
 if(new Set(playerIds).size!==playerIds.length)return toast('Um jogador não pode estar em dois times.');
 const payload=teams.map(team=>({
  name:team.name,
  goalkeeper_member_id:team.goalkeeper_member_id,
  players:team.players.map(player=>({member_id:player.id,skill_level:player.skill_level_at_draw}))
 }));
 const button=Array.from($('teams').querySelectorAll('[data-save-division]')).find(b=>b.dataset.saveDivision===matchId);
 if(button)button.disabled=true;
 const {error}=await db.rpc('save_balanced_teams',{p_match_id:matchId,p_teams:payload});
 if(error){if(button)button.disabled=false;return toast('Não foi possível salvar a divisão ajustada: '+error.message);}
 dirtyTeamDivisions.delete(matchId);teamDrafts.delete(matchId);
 toast('Divisão manual salva. Ela será preservada ao encerrar o jogo.');
 await loadApp();
}
function populateCashMembers(){
 const select=$('cash-member');
 if(!select)return;
 const current=select.value;
 select.innerHTML='<option value="">Selecione um jogador…</option>'+members.map(p=>`<option value="${p.id}">${esc(p.display_name)}</option>`).join('');
 if(members.some(p=>p.id===current))select.value=current;
}
function updateCashFields(){
 const isIncome=$('cash-type').value==='income';
 show('cash-member-wrap',isIncome);
 show('cash-month-wrap',isIncome);
 show('cash-match-wrap',!isIncome);
 $('cash-member').required=isIncome;
 $('cash-month').required=isIncome;
 $('cash-match').required=!isIncome;
 updateCashDescription();
}
$('cash-type').addEventListener('change',updateCashFields);
$('cash-month').addEventListener('change',updateCashDescription);
$('cash-match').addEventListener('change',updateCashDescription);
async function renderCash(){
 const {data:bal,error}=await db.rpc('get_group_balance',{p_group_id:activeGroupId});
 if(error)throw error;
 $('cash-balance').textContent=money(bal);
 $('balance').textContent=money(bal);
 const el=$('transactions');el.innerHTML='';if(!admin)return;
 const {data:rows,error:err}=await db.from('cash_transactions')
  .select('type,amount_cents,description,occurred_at,member_id,reference_month,group_members(display_name)')
  .eq('group_id',activeGroupId).order('occurred_at',{ascending:false}).limit(100);
 if(err)throw err;
 if(!rows?.length){el.innerHTML='<div class="empty">Nenhuma movimentação.</div>';return;}
 rows.forEach(t=>{
  const d=document.createElement('article');d.className='item';
  const month=t.reference_month?`${t.reference_month.slice(5,7)}/${t.reference_month.slice(0,4)}`:null;
  const detail=t.type==='income'
   ? `<small>Pago por: ${esc(t.group_members?.display_name || (t.member_id?'Jogador não encontrado':'Registro antigo sem vínculo'))}</small><small>Mês de referência: ${month?esc(month):'não informado (registro antigo)'}</small>`
   : '';
  d.innerHTML=`<div><b>${esc(t.description)}</b><small>${dt(t.occurred_at)}</small>${detail}</div><strong class="${t.type==='income'?'positive':'negative'}">${t.type==='income'?'+':'−'} ${money(t.amount_cents)}</strong>`;
  el.appendChild(d);
 });
}
$('cash-form').addEventListener('submit',async e=>{
 e.preventDefault();
 if(!admin)return toast('Somente administradores podem registrar movimentações.');
 const type=$('cash-type').value;
 const value=Number($('cash-amount').value);
 if(!Number.isFinite(value)||value<=0)return toast('Informe um valor maior que zero.');

 let memberId=null, referenceMonth=null, relatedMatchId=null, description='';
 if(type==='income'){
  memberId=$('cash-member').value;
  const month=$('cash-month').value;
  if(!memberId)return toast('Selecione o jogador que fez o pagamento.');
  if(!month)return toast('Informe o mês a que o pagamento se refere.');
  referenceMonth=`${month}-01`;
  const monthLabel=monthReferenceLabel(month);
  if(!monthLabel)return toast('Mês de referência inválido.');
  description=`Mensalidade mês ${monthLabel}`;
 }else{
  relatedMatchId=$('cash-match').value;
  if(!relatedMatchId)return toast('Selecione o jogo a que o pagamento da quadra se refere.');
  const match=matches.find(m=>m.id===relatedMatchId);
  if(!match)return toast('O jogo selecionado não foi encontrado. Atualize o painel e tente novamente.');
  const dateLabel=matchDateLabel(match);
  if(!dateLabel)return toast('Não foi possível obter a data do jogo.');
  description=`Pagamento quadra + ${dateLabel}`;
 }
 $('cash-description').value=description;
 const payload={
  group_id:activeGroupId,
  type,
  amount_cents:Math.round(value*100),
  description,
  created_by:session.user.id,
  member_id:memberId,
  reference_month:referenceMonth,
  match_id:relatedMatchId
 };
 const {error}=await db.from('cash_transactions').insert(payload);
 if(error)return toast(error.message);
 $('cash-amount').value='';
 $('cash-description').value='';
 $('cash-member').value='';
 $('cash-month').value='';
 $('cash-match').value='';
 updateCashFields();
 toast(type==='income'?'Mensalidade registrada.':'Pagamento da quadra registrado.');
 await renderCash();
});
function renderStats(){const m=matches.find(x=>x.status==='scheduled'&&new Date(x.starts_at)>=new Date());$('next-game').textContent=m?.title||'—';$('next-date').textContent=m?dt(m.starts_at):'Nenhum jogo futuro';if(!m){$('confirmed').textContent='0';return}db.from('attendance').select('id',{count:'exact',head:true}).eq('match_id',m.id).eq('status','confirmed').then(r=>{if(!r.error)$('confirmed').textContent=String(r.count||0)})}
async function loadPublicBalance(token){if(!token||token==='1'){msg('balance-message','Link do caixa inválido. Solicite o link atualizado ao administrador.',true);return}const {data,error}=await db.rpc('get_public_group_balance',{p_token:token});if(error||data===null){msg('balance-message','Link do caixa inválido ou expirado. Solicite um link atualizado ao administrador.',true);return}$('public-balance-value').textContent=money(data)}
function buildMatchResultWhatsAppMessage(game){
 const teams=Array.isArray(game?.teams)?game.teams:[];
 if(!game||!teams.length)return '';
 const rows=['🏆 *Resultado do jogo*','',`*${game.title||'Jogo'}*`,`📅 ${dt(game.starts_at)}`];
 if(game.location)rows.push(`📍 ${game.location}`);
 rows.push('');
 teams.forEach(team=>{
  const score=team.score===null||team.score===undefined?'—':String(team.score);
  rows.push(`*${team.name||'Time'} — ${score} ${score==='1'?'gol':'gols'}*`);
  const players=Array.isArray(team.players)?team.players:[];
  if(players.length)players.forEach(name=>rows.push(`- ${name}`));
  else rows.push('- Sem jogadores registrados');
  rows.push('');
 });
 const scoredTeams=teams.filter(team=>team.score!==null&&team.score!==undefined&&Number.isFinite(Number(team.score)));
 if(scoredTeams.length===teams.length){
  const maxScore=Math.max(...scoredTeams.map(team=>Number(team.score)));
  const leaders=scoredTeams.filter(team=>Number(team.score)===maxScore);
  if(leaders.length===1)rows.push(`🏅 *Vitória: ${leaders[0].name||'Time vencedor'}*`);
  else rows.push(`🤝 *Empate entre: ${leaders.map(team=>team.name||'Time').join(', ')}*`);
 }
 return rows.join('\n').trim();
}
async function loadMatchHistory(containerId,publicToken=null){
 const el=$(containerId);if(!el||!db)return;
 if(containerId==='history-games-public'&&!publicToken){el.innerHTML='<div class="empty history-error">Link do histórico inválido. Solicite o link atualizado ao administrador do grupo.</div>';return;}
 el.innerHTML='<div class="empty">Carregando histórico…</div>';
 const result=publicToken
  ? await db.rpc('get_public_match_history_by_token',{p_token:publicToken})
  : await db.rpc('get_public_match_history',{p_group_id:activeGroupId});
 const {data,error}=result;
 if(error){
  el.innerHTML=`<div class="empty history-error">Não foi possível carregar o histórico. Confirme se a migração <b>013_public_match_history.sql</b> foi executada no Supabase.<small>${esc(error.message)}</small></div>`;
  return;
 }
 const games=Array.isArray(data)?data:[];
 if(!games.length){el.innerHTML='<div class="empty">Ainda não há jogos encerrados com histórico disponível.</div>';return;}
 games.forEach(game=>matchHistoryById.set(String(game.match_id),game));
 el.innerHTML=games.map(game=>{
  const teams=Array.isArray(game.teams)?game.teams:[];
  const allScoresKnown=teams.length===2&&teams.every(team=>team.score!==null&&team.score!==undefined);
  const scoreline=allScoresKnown?`<div class="history-scoreline"><span>${esc(teams[0].name||'Time A')}</span><strong>${esc(teams[0].score)} <i>×</i> ${esc(teams[1].score)}</strong><span>${esc(teams[1].name||'Time B')}</span></div>`:'';
  const teamsMarkup=teams.length?teams.map(team=>{
   const players=Array.isArray(team.players)?team.players:[];
   const roster=players.length?`<ul>${players.map(name=>`<li>${esc(name)}</li>`).join('')}</ul>`:'<p class="muted small">Nenhum jogador registrado nesta equipe.</p>';
   const score=team.score===null||team.score===undefined?'—':esc(team.score);
   return `<article class="history-team"><div class="history-team-heading"><h3>${esc(team.name||'Time')}</h3><span class="history-team-score">${score} <small>gols</small></span></div>${roster}</article>`;
  }).join(''):'<div class="empty">A divisão dos times não foi salva para este jogo.</div>';
  const when=dt(game.starts_at);
  const location=game.location?` · ${esc(game.location)}`:'';
  const washer=game.vest_washer_name?`<small class="history-washer">🧺 <b>Responsável por lavar os coletes:</b> ${esc(game.vest_washer_name)}</small>`:'<small class="history-washer muted">🧺 Responsável por lavar os coletes: Não informado</small>';
  return `<article class="history-game"><div class="history-game-heading"><div><p class="eyebrow">PELADEIRA ENCERRADA</p><h2>${esc(game.title||'Jogo sem nome')}</h2><small>${when}${location}</small>${washer}</div><span class="pill history-closed-pill">Encerrada</span></div>${scoreline}<div class="history-teams">${teamsMarkup}</div><div class="history-share-actions"><button type="button" class="secondary" data-share-result="${esc(game.match_id)}">📲 Compartilhar resultado no WhatsApp</button></div></article>`;
 }).join('');
 el.querySelectorAll('[data-share-result]').forEach(button=>button.addEventListener('click',()=>{
  const game=matchHistoryById.get(String(button.dataset.shareResult));
  const text=buildMatchResultWhatsAppMessage(game);
  if(!text)return toast('Não foi possível montar o resultado deste jogo.');
  openWhatsAppMessage(text);
 }));
}
function fillRosterList(id, players, emptyText){
 const el=$(id);el.innerHTML='';
 if(!players.length){const li=document.createElement('li');li.className='muted empty-list-item';li.textContent=emptyText;el.appendChild(li);return}
 players.forEach(player=>{const li=document.createElement('li');li.textContent=player.player_name;el.appendChild(li)});
}
function buildAttendanceClipboardText(){
 const uniquePlayers=Array.from(new Map((publicPlayers||[]).map(player=>[player.member_id,player])).values());
 // Use each player's latest response timestamp; do not sort alphabetically.
 const inResponseOrder=list=>[...list].sort((a,b)=>{
  const ta=a.attendance_updated_at?new Date(a.attendance_updated_at).getTime():Number.MAX_SAFE_INTEGER;
  const tb=b.attendance_updated_at?new Date(b.attendance_updated_at).getTime():Number.MAX_SAFE_INTEGER;
  return ta-tb;
 }).map(player=>String(player.player_name||'').trim()).filter(Boolean);
 const confirmed=inResponseOrder(uniquePlayers.filter(player=>player.attendance_status==='confirmed'));
 const outside=inResponseOrder(uniquePlayers.filter(player=>player.attendance_status==='declined'));
 const startsAt=uniquePlayers[0]?.starts_at;
 let dayMonth='';
 if(startsAt){
  const date=new Date(startsAt);
  if(!Number.isNaN(date.getTime()))dayMonth=`${String(date.getDate()).padStart(2,'0')}/${String(date.getMonth()+1).padStart(2,'0')}`;
 }
 const confirmationLink=publicGroupToken
  ? `${location.origin}${location.pathname}?grupo=${encodeURIComponent(publicGroupToken)}`
  : publicToken
   ? `${location.origin}${location.pathname}?attendance=${encodeURIComponent(publicToken)}`
   : '';
 const linkLine=confirmationLink?`Link para confirmar presença: ${confirmationLink}`:'';
 return [`Lista Jogo${dayMonth?' '+dayMonth:''}`,'',linkLine,'',
  ...confirmed.map((name,index)=>`${index+1}. ${name}`),
  '','','FORA','',...outside].join('\n').trimEnd();
}
async function copyAttendanceListToClipboard(){
 const text=buildAttendanceClipboardText();
 try{
  if(navigator.clipboard&&window.isSecureContext){
   await navigator.clipboard.writeText(text);
   return true;
  }
 }catch(error){console.warn('Clipboard API falhou; tentando método alternativo.',error)}
 // Fallback para navegadores que bloqueiam Clipboard API após chamadas de rede.
 const textarea=document.createElement('textarea');
 textarea.value=text;textarea.setAttribute('readonly','');
 textarea.style.position='fixed';textarea.style.left='-9999px';textarea.style.top='0';
 document.body.appendChild(textarea);textarea.focus();textarea.select();
 let copied=false;
 try{copied=document.execCommand('copy')}catch(error){console.warn('Cópia alternativa falhou.',error)}
 textarea.remove();
 if(!copied){window.prompt('Copie esta lista de presença:',text);return false}
 return true;
}

function renderPublicRoster(){
 const grouped={confirmed:[],declined:[],pending:[],waitlist:[]};
 publicPlayers.forEach(player=>{
  const status=player.attendance_status;
  if(status==='confirmed')grouped.confirmed.push(player);
  else if(status==='declined')grouped.declined.push(player);
  else if(status==='waitlist')grouped.waitlist.push(player);
  else grouped.pending.push(player);
 });
 $('public-confirmed-count').textContent=grouped.confirmed.length;
 $('public-declined-count').textContent=grouped.declined.length;
 $('public-pending-count').textContent=grouped.pending.length;
 $('public-waitlist-count').textContent=grouped.waitlist.length;
 fillRosterList('public-confirmed-list',grouped.confirmed,'Ninguém confirmou ainda.');
 fillRosterList('public-pending-list',grouped.pending,'Todos responderam.');
 fillRosterList('public-declined-list',grouped.declined,'Nenhuma recusa.');
 fillRosterList('public-waitlist-list',grouped.waitlist,'Ninguém na lista de espera.');
 show('public-roster-summary',true);
}
async function loadAttendance(token,preserveMemberId=null){
 publicToken=token;
 publicGroupToken=null;
 activePublicMatchId=null;
 show('public-match-wrap',false);
 $('yes').disabled=$('no').disabled=true;
 $('public-member-select').disabled=true;
 const {data,error}=await db.rpc('get_match_attendance_link_info',{p_token:token});
 if(error||!data?.length){
  $('public-title').textContent='Link inválido ou expirado';
  $('public-meta').textContent='Solicite um novo link ao administrador.';
  $('public-member-select').innerHTML='<option value="">Nenhum jogador disponível</option>';
  $('add-guest-button').disabled=true;
  show('guest-registration',false);
  show('public-roster-summary',false);
  msg('public-message','Este link não está mais disponível.',true);
  return;
 }
 const d=data[0];
 publicPlayers=data;
 show('guest-registration',true);
 $('add-guest-button').disabled=false;
 $('public-title').textContent=d.match_title;
 $('public-meta').textContent=dt(d.starts_at)+(d.location?' · '+d.location:'');
 const select=$('public-member-select');
 const previous=preserveMemberId||select.value;
 const alphabeticPlayers=[...publicPlayers].sort((a,b)=>String(a.player_name||'').localeCompare(String(b.player_name||''),'pt-BR',{sensitivity:'base'}));
 select.innerHTML='<option value="">Selecione teu nome…</option>'+alphabeticPlayers.map(p=>`<option value="${p.member_id}">${esc(p.player_name)}</option>`).join('');
 if(previous&&publicPlayers.some(p=>p.member_id===previous))select.value=previous;
 select.disabled=false;
 select.onchange=renderSelectedAttendanceState;
 $('yes').onclick=()=>respond(token,select.value,'confirmed');
 $('no').onclick=()=>respond(token,select.value,'declined');
 renderSelectedAttendanceState();
 renderPublicRoster();
}
async function loadGroupAttendance(token,preserveMatchId=null,preserveMemberId=null){
 publicGroupToken=token;
 publicToken=null;
 // Public navigation is available to everyone who has the group's attendance link.
 const publicLinks=$('public-group-links');
 if(publicLinks){
  $('public-history-link').href=`?historico=${encodeURIComponent(token)}`;
  $('public-balance-link').href=`?caixa=${encodeURIComponent(token)}`;
  show('public-group-links',true);
 }
 show('quick-match-public',false);
 show('public-match-wrap',true);
 $('yes').disabled=$('no').disabled=true;
 $('public-match-select').disabled=true;
 $('public-member-select').disabled=true;
 const {data,error}=await db.rpc('get_group_attendance_matches',{p_token:token});
 if(error){
  $('public-title').textContent='Não foi possível carregar os jogos';
  $('public-meta').textContent='';
  msg('public-message','Erro ao carregar o link do grupo: '+error.message,true);
  show('public-roster-summary',false);
  return;
 }
 publicGroupMatches=Array.from(new Map((data||[]).map(match=>[match.match_id,match])).values());
 if(!publicGroupMatches.length){
  const quickStatus=await db.rpc('get_group_quick_match_status',{p_token:token});
  show('quick-match-public',!quickStatus.error&&quickStatus.data===true);
  const quickButton=$('quick-match-public');
  if(quickButton)quickButton.disabled=false;
  activePublicMatchId=null;
  $('public-title').textContent='Nenhum jogo disponível';
  $('public-meta').textContent='';
  $('public-match-select').innerHTML='<option value="">Nenhum jogo agendada</option>';
  $('public-member-select').innerHTML='<option value="">Nenhum jogador disponível</option>';
  $('public-match-select').disabled=true;
  $('public-member-select').disabled=true;
  $('yes').disabled=$('no').disabled=true;
  $('add-guest-button').disabled=true;
  show('guest-registration',false);
  show('public-roster-summary',false);
  msg('public-message',quickStatus.data===true?'Ainda não tem jogo aberto. Se quiser, alguém da turma pode criar o jogo da semana.':'Não há jogos disponíveis neste grupo. Peça ao administrador para verificar.',quickStatus.error||quickStatus.data!==true);
  return;
 }
 const select=$('public-match-select');
 const previous=preserveMatchId||select.value;
 select.innerHTML=publicGroupMatches.map(match=>`<option value="${match.match_id}">${esc(match.match_title)} — ${dt(match.starts_at)}</option>`).join('');
 activePublicMatchId=publicGroupMatches.some(m=>m.match_id===previous)?previous:publicGroupMatches[0].match_id;
 select.value=activePublicMatchId;
 select.disabled=false;
 select.onchange=async()=>{
  const memberId=$('public-member-select').value;
  activePublicMatchId=select.value;
  try{await loadGroupMatchAttendance(token,activePublicMatchId,memberId)}catch(err){msg('public-message','Não foi possível carregar o jogo: '+err.message,true)}
 };
 await loadGroupMatchAttendance(token,activePublicMatchId,preserveMemberId);
}
async function loadPublicAutomaticDivision(token,matchId){
 const section=$('public-automatic-division');
 const container=$('public-automatic-teams');
 if(!section||!container)return;
 section.classList.add('hidden');
 container.innerHTML='';
 publicAutomaticTeams=[];
 const {data,error}=await db.rpc('get_public_automatic_teams',{p_token:token,p_match_id:matchId});
 if(error){console.warn('Não foi possível carregar a divisão automática:',error);return}
 const rows=Array.isArray(data)?data:[];
 if(!rows.length)return;
 const grouped=new Map([['Time A',[]],['Time B',[]]]);
 rows.forEach(row=>{if(grouped.has(row.team_name))grouped.get(row.team_name).push(row)});
 const teams=[...grouped.entries()].filter(([,players])=>players.length);
 if(teams.length!==2)return;
 publicAutomaticTeams=teams.map(([name,players])=>({name,players}));
 container.innerHTML=publicAutomaticTeams.map(({name,players})=>`<article class="team"><h3>${esc(name)} <small>${players.length} jogadores</small></h3><ul>${players.map(player=>`<li>${esc(player.player_name)}${player.is_goalkeeper?' 🧤':''}</li>`).join('')}</ul></article>`).join('');
 section.classList.remove('hidden');
}
async function loadGroupMatchAttendance(token,matchId,preserveMemberId=null){
 publicGroupToken=token;
 publicToken=null;
 activePublicMatchId=matchId;
 const match=publicGroupMatches.find(m=>m.match_id===matchId);
 if(!match){msg('public-message','Selecione um jogo disponível.',true);return}
 $('yes').disabled=$('no').disabled=true;
 $('public-member-select').disabled=true;
 const {data,error}=await db.rpc('get_group_match_attendance_info',{p_token:token,p_match_id:matchId});
 if(error){msg('public-message','Não foi possível carregar a lista de jogadores: '+error.message,true);return}
 publicPlayers=(data||[]).map(player=>({...match,...player,match_id:match.match_id,match_title:match.match_title,starts_at:match.starts_at,location:match.location,player_limit:match.player_limit}));
 show('guest-registration',true);
 $('add-guest-button').disabled=false;
 $('public-title').textContent=match.match_title;
 $('public-meta').textContent=dt(match.starts_at)+(match.location?' · '+match.location:'');
 const select=$('public-member-select');
 const previous=preserveMemberId||select.value;
 const alphabeticPlayers=[...publicPlayers].sort((a,b)=>String(a.player_name||'').localeCompare(String(b.player_name||''),'pt-BR',{sensitivity:'base'}));
 select.innerHTML='<option value="">Selecione teu nome…</option>'+alphabeticPlayers.map(p=>`<option value="${p.member_id}">${esc(p.player_name)}</option>`).join('');
 if(previous&&publicPlayers.some(p=>p.member_id===previous))select.value=previous;else select.value='';
 select.disabled=false;
 select.onchange=renderSelectedAttendanceState;
 $('yes').onclick=()=>respond(token,select.value,'confirmed');
 $('no').onclick=()=>respond(token,select.value,'declined');
 renderSelectedAttendanceState();
 renderPublicRoster();
 await loadPublicAutomaticDivision(token,matchId);
}
function renderSelectedAttendanceState(){
 const memberId=$('public-member-select').value;
 const player=publicPlayers.find(p=>p.member_id===memberId);
 const enabled=Boolean(player);
 $('yes').disabled=!enabled;$('no').disabled=!enabled;
 if(!player){msg('public-message','Escolhe teu nome para continuar.');return}
 const labels={confirmed:'confirmado',declined:'não vai',waitlist:'lista de espera',not_responded:'ainda não respondeu'};
 msg('public-message',`Situação registrada para ${player.player_name}: ${labels[player.attendance_status]||player.attendance_status}.`);
}
function buildPublicDivisionClipboardText(){
 if(!publicAutomaticTeams.length)return '';
 return publicAutomaticTeams.map(({name,players})=>`${name.toUpperCase()} (${players.length} jogadores)\n${players.map((player,index)=>`${index+1}. ${String(player.player_name||'').trim()}${player.is_goalkeeper?' 🧤':''}`).join('\n')}`).join('\n\n');
}
async function copyPublicDivisionToClipboard(){
 const text=buildPublicDivisionClipboardText();
 if(!text)return false;
 try{
  if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(text);return true;}
 }catch(error){console.warn('Clipboard API falhou; tentando método alternativo.',error)}
 const textarea=document.createElement('textarea');
 textarea.value=text;textarea.setAttribute('readonly','');
 textarea.style.position='fixed';textarea.style.left='-9999px';textarea.style.top='0';
 document.body.appendChild(textarea);textarea.focus();textarea.select();
 let copied=false;
 try{copied=document.execCommand('copy')}catch(error){console.warn('Cópia alternativa falhou.',error)}
 textarea.remove();
 if(!copied){window.prompt('Copie a divisão abaixo:',text);return false;}
 return true;
}
$('public-copy-division').addEventListener('click',async()=>{
 const button=$('public-copy-division');
 button.disabled=true;
 try{
  const copied=await copyPublicDivisionToClipboard();
  if(copied)msg('public-message','Divisão copiada para a área de transferência. ⚽');
  else msg('public-message','Não foi possível copiar automaticamente. A divisão ficou disponível para copiar manualmente.',true);
 }catch(error){
  console.error('Erro ao copiar divisão:',error);
  msg('public-message','Não foi possível copiar a divisão: '+error.message,true);
 }finally{button.disabled=false;}
});
$('public-copy-roster').addEventListener('click',async()=>{
 if(!publicToken&&!publicGroupToken)return;
 const button=$('public-copy-roster');
 button.disabled=true;
 try{
  const copied=await copyAttendanceListToClipboard();
  if(copied)msg('public-message','Lista copiada para a área de transferência. ⚽');
  else msg('public-message','Não foi possível copiar automaticamente. Use a janela aberta para copiar a lista.',true);
 }catch(error){
  console.error('Erro ao copiar lista de presença:',error);
  msg('public-message','Não foi possível copiar a lista: '+error.message,true);
 }finally{
  button.disabled=false;
 }
});
async function respond(token,memberId,status){
 if(!memberId){msg('public-message','Escolhe teu nome primeiro.',true);return}
 $('yes').disabled=$('no').disabled=true;
 let error=null;
 const matchId=publicGroupToken?activePublicMatchId:null;
 if(publicGroupToken){
  const result=await db.rpc('respond_to_group_match_attendance',{p_token:token,p_match_id:matchId,p_member_id:memberId,p_status:status});
  error=result.error;
 }else{
  const result=await db.rpc('respond_to_match_attendance',{p_token:token,p_member_id:memberId,p_status:status});
  error=result.error;
 }
 if(error){msg('public-message',error.message,true);renderSelectedAttendanceState();return}
 if(publicGroupToken)await loadGroupMatchAttendance(publicGroupToken,matchId,memberId);
 else await loadAttendance(token,memberId);
 const player=publicPlayers.find(p=>p.member_id===memberId);
 const responseMessage=player?.attendance_status==='waitlist'?'O jogo está lotado. Você entrou na lista de espera.':status==='confirmed'?'Presença confirmada! ⚽':'Ausência registrada.';
 msg('public-message',responseMessage);
 const copied=await copyAttendanceListToClipboard();
 if(copied)msg('public-message',responseMessage+' Lista atualizada copiada para a área de transferência.');
 else msg('public-message',responseMessage+' Se a cópia automática não funcionou, a lista ficou disponível na janela para copiar manualmente.');
}

// A guest is created by a tightly-scoped server-side RPC using the match link token.
// The database defaults the three new ratings to 3.0 and records attendance in the same transaction.
$('guest-form').addEventListener('submit',async e=>{
 e.preventDefault();
 if(!publicToken&&!publicGroupToken)return;
 const name=$('guest-name').value.trim().replace(/\s+/g,' ');
 if(name.length<2||name.length>80){msg('guest-message','Informe um nome entre 2 e 80 caracteres.',true);return;}
 const button=$('add-guest-button');
 button.disabled=true;
 msg('guest-message','Cadastrando convidado…');
 try{
  let data,error;
  if(publicGroupToken){
   ({data,error}=await db.rpc('add_guest_to_group_match',{p_token:publicGroupToken,p_match_id:activePublicMatchId,p_player_name:name}));
  }else{
   ({data,error}=await db.rpc('add_guest_to_match',{p_token:publicToken,p_player_name:name}));
  }
  if(error){msg('guest-message',error.message||'Não foi possível cadastrar o convidado.',true);return;}
  $('guest-name').value='';
  if(publicGroupToken)await loadGroupMatchAttendance(publicGroupToken,activePublicMatchId,data);
  else await loadAttendance(publicToken,data);
  const added=publicPlayers.find(p=>p.member_id===data);
  if(added?.attendance_status==='waitlist')msg('guest-message',`${added.player_name} foi cadastrado, mas o jogo está lotado e entrou na lista de espera.`);
  else msg('guest-message',`${added?.player_name||name} foi cadastrado e teve a presença confirmada! ⚽`);
 }catch(err){msg('guest-message',err.message||'Ocorreu um erro ao cadastrar o convidado.',true)}
 finally{button.disabled=false;}
});

init().catch(e=>{console.error(e);toast('Erro: '+e.message)});
})();
