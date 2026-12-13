'use strict';
{
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const mmss=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
const store={get(k,d){try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v)}catch(e){return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}};
const I={
  mic:'<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  yt:'<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="4"/><path d="M10 9v6l5-3z" fill="currentColor"/></svg>',
  msg:'<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 5h16v11H9l-5 4z"/></svg>',
  cam:'<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor"/></svg>',
  web:'<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></svg>',
  heart:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 20s-7-4.4-9.2-8.6C1.2 8.2 3.2 4.5 6.8 4.5c2.1 0 3.5 1.1 5.2 3 1.7-1.9 3.1-3 5.2-3 3.6 0 5.6 3.7 4 6.9C19 15.6 12 20 12 20z"/></svg>'
};


/* =================================================================== data & API */
const STAR='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/></svg>';
const EXT='<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/></svg>';
const TT='<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 3v11a4 4 0 1 1-4-4M14 3c0 3 2 5 5 5"/></svg>';
const KIND={fam:{n:'Family',ic:I.mic},yt:{n:'YouTube',ic:I.yt,open:'Watch on YouTube'},ig:{n:'Instagram',ic:I.cam,open:'Open on Instagram'},
  tt:{n:'TikTok',ic:TT,open:'Open on TikTok'},web:{n:'Web page',ic:I.web,open:'Open the page'}};

let ST=null;            // /api/state
let D=null;             // /api/dish/<slug>
let cv=null;            // current version id
const peopleById={}, colorOf={};
const meId=()=>ST?.me?.id;
const nameOf=id=>peopleById[id]?.name||'Someone';
const av=n=>`<span class="av" style="background:${colorOf[n]||'#6d6457'}" title="${esc(n)}">${esc((n||'?')[0])}</span>`;

class AuthError extends Error{}
const api=async(path,opts={})=>{
  const o={method:opts.method||(opts.body!==undefined?'POST':'GET'),headers:{...(opts.headers||{})},credentials:'same-origin'};
  if(opts.body!==undefined){if(opts.body instanceof FormData||opts.body instanceof Blob)o.body=opts.body;else{o.body=JSON.stringify(opts.body);o.headers['content-type']='application/json'}}
  let r;try{r=await fetch('/api/'+path,o)}catch(e){throw Object.assign(new Error(navigator.onLine===false?'You’re offline. Connect to the internet and try again.':'Couldn’t reach Recipe Box (connection dropped). Try again.'),{network:true})}
  if(r.status===401)throw new AuthError('signed out');
  const j=await r.json().catch(()=>({}));
  if(!r.ok)throw Object.assign(new Error(j.error||({413:'That file is too big to send this way.',504:'The server took too long. Try again.',502:'The server had a problem. Try again.',500:'The server had a problem. Try again.'}[r.status]||'Error '+r.status)),{status:r.status});
  return j};

const loadState=async()=>{
  ST=await api('state');
  for(const p of ST.people){peopleById[p.id]=p;colorOf[p.name]=p.color}
  $('ver').textContent=`Recipe Box v${ST.app_version}`;
  return ST};

const likesOf=vid=>ST.favs.filter(f=>f.version_id===vid).length;
const favOf=(pid,dishId)=>ST.favs.find(f=>f.person_id===pid&&f.dish_id===dishId)?.version_id;
const isPref=(pid,vid)=>ST.stars.some(s=>s.person_id===pid&&s.version_id===vid);
const rankFor=(pid,versions)=>versions.map((v,i)=>[v.id,isPref(pid,v.id)?1:0,likesOf(v.id),i])
  .sort((x,y)=>y[1]-x[1]||y[2]-x[2]||x[3]-y[3]).map(x=>x[0]);

let toastT=null;
const toast=msg=>{(document.querySelector('dialog[open]')||document.body).appendChild($('toast'));$('toast').textContent=msg;$('toast').hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>$('toast').hidden=true,3200)};
const oops=e=>{if(e instanceof AuthError){location.hash='login';return}console.error(e);toast(e.message||'Something went wrong')};

/* =================================================================== home */
const dishArt=c=>`<svg viewBox="0 0 200 96" width="100%" height="96" aria-hidden="true"><ellipse cx="100" cy="66" rx="78" ry="20" fill="rgba(0,0,0,.12)"/><ellipse cx="100" cy="56" rx="74" ry="26" fill="#2b2b2b"/><ellipse cx="100" cy="52" rx="62" ry="18" fill="${c}"/><circle cx="80" cy="48" r="6" fill="rgba(255,255,255,.25)"/><circle cx="112" cy="54" r="5" fill="rgba(0,0,0,.18)"/><circle cx="124" cy="46" r="4" fill="#3c8d4f"/><circle cx="92" cy="58" r="3.5" fill="#3c8d4f"/><path d="M26 50 8 44M174 50l18-6" stroke="#2b2b2b" stroke-width="7" stroke-linecap="round"/></svg>`;
const DISH_COLORS=['#c62d1f','#e8731c','#7a3a16','#f4b400','#5b3a29','#f2a900','#9a3412','#b45309'];
const dishColor=d=>DISH_COLORS[d.id%DISH_COLORS.length];
let filter=store.get('rb-filter','all');

const renderFilters=()=>{
  if(filter!=='all'&&!peopleById[filter])filter='all';
  const mine=ST.favs.filter(f=>f.person_id===meId()).length;
  const other=filter!=='all'&&filter!==meId();
  $('filters').innerHTML=`<button type="button" class="all" data-f="all" aria-pressed="${filter==='all'}">All <span class="n">${ST.dishes.length}</span></button>`+
    `<button type="button" data-f="${meId()}" aria-pressed="${filter===meId()}">${av(ST.me.name)}My list <span class="n">${mine}</span></button>`+
    (ST.people.length>1?`<button type="button" data-f="menu" aria-pressed="${other}">${other?av(nameOf(filter))+esc(nameOf(filter))+"'s list":'People'} <svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M6 9l6 6 6-6"/></svg></button>`:'');
  $('listh').textContent=filter==='all'?'All recipes':(filter===meId()?'My list':`${nameOf(filter)}'s list`);
  const q=($('pq').value||'').toLowerCase();
  $('plist').innerHTML=ST.people.filter(p=>p.id!==meId()&&p.name.toLowerCase().includes(q)).map(p=>`<button type="button" data-f="${p.id}" aria-pressed="${filter===p.id}">${av(p.name)}${esc(p.name)}<span class="n">${ST.favs.filter(f=>f.person_id===p.id).length} saved</span></button>`).join('')||'<div class="note" style="padding:8px">No one by that name</div>';
};
const renderGrid=()=>{
  const q=$('q').value.toLowerCase().trim();
  const list=ST.dishes.filter(d=>(filter==='all'||favOf(filter,d.id))&&(!q||[d.title,d.title_roman,...(d.aliases||[]),...d.versions.map(v=>v.label+' '+nameOf(v.by))].join(' ').toLowerCase().includes(q)));
  const busy=filter==='all'&&!q?ST.batches.filter(b=>b.status!=='error').map(b=>`<a class="rc busy" href="#got/${b.id}"><div class="spin"></div><div><h3>Working on it…</h3><div class="ro">${b.items} item${b.items===1?'':'s'} you shared</div></div></a>`).join('')
    +ST.batches.filter(b=>b.status==='error').map(b=>`<div class="rc busy" data-href="#got/${b.id}"><div>⚠️</div><div><h3>Couldn't finish</h3><div class="ro">Tap to try again</div></div><button type="button" class="xdis" data-dis="${b.id}" aria-label="Remove this">✕</button></div>`).join(''):'';
  $('grid').innerHTML=busy+list.map(d=>{
    const ranked=rankFor(meId(),d.versions);
    const ver=filter!=='all'?favOf(filter,d.id):ranked[0];
    const vrow=d.versions.find(v=>v.id===ver);
    const pic=(vrow?.photo)||d.versions.find(v=>v.photo)?.photo;
    const mine=!!favOf(meId(),d.id);
    return `<div class="rc" data-href="#r/${esc(d.slug)}/${ver}"><div class="dish">${pic?`<img src="${esc(pic)}" alt="" loading="lazy" style="width:100%;height:96px;object-fit:cover;border-radius:12px">`:dishArt(dishColor(d))}</div>
      <button type="button" class="heart ${mine?'on':''}" data-d="${d.id}" aria-pressed="${mine}" aria-label="${mine?'Remove from':'Add to'} my list">${I.heart}</button>
      <h3><a href="#r/${esc(d.slug)}/${ver}" style="color:inherit;text-decoration:none">${esc(d.title)}</a></h3>
      <div class="vers">${vrow?.status==='waiting'?'⏳ Waiting for Gemini':filter!=='all'&&vrow?esc(vrow.label):(d.versions.length>1?`<b>${d.versions.length} versions</b>`:esc(d.versions[0].label))}</div></div>`}).join('')
    +(!list.length?`<div class="empty">${ST.dishes.length===0?'No recipes yet. Share a voice note, video or link to <b>Recipe Box</b>, or tap <b>Add recipe</b>.':filter==='all'?'Nothing matches that search.':`${filter===meId()?'You haven’t':esc(nameOf(filter))+' hasn’t'} saved anything${q?' that matches':''} yet. Tap the ♡ on any recipe to save it.`}</div>`:'');
};
const pickFilter=f=>{filter=f==='all'?'all':Number(f);store.set('rb-filter',filter);$('pmenu').hidden=true;renderFilters();renderGrid()};
$('filters').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;e.stopPropagation();
  if(b.dataset.f==='menu'){$('pmenu').hidden=!$('pmenu').hidden;renderFilters();if(!$('pmenu').hidden)$('pq').focus();return}
  pickFilter(b.dataset.f)});
$('plist').addEventListener('click',e=>{const b=e.target.closest('button');if(b)pickFilter(b.dataset.f)});
$('pq').addEventListener('input',renderFilters);
document.addEventListener('click',e=>{if(!$('pmenu').hidden&&e.target.isConnected&&!e.target.closest('#pmenu,#filters')){$('pmenu').hidden=true;renderFilters()}});
$('grid').addEventListener('click',async e=>{
  const x=e.target.closest('[data-dis]');
  if(x){try{await api(`batch/${x.dataset.dis}/dismiss`,{body:{}});await loadState();renderGrid()}catch(err){oops(err)}return}
  const h=e.target.closest('.heart');
  if(h){const d=ST.dishes.find(x=>x.id===+h.dataset.d),cur=favOf(meId(),d.id);
    try{await api('fav',{body:{dish_id:d.id,version_id:cur?null:rankFor(meId(),d.versions)[0]}});await loadState();renderFilters();renderGrid()}catch(err){oops(err)}return}
  const card=e.target.closest('.rc[data-href]');if(card&&!e.target.closest('a'))location.hash=card.dataset.href.slice(1)});
/* long-press a card: quick actions */
let cardDish=null,cardVer=null,pressT=null,pressXY=null,pressFired=0;
const openCard=(dishId,vid)=>{const d=ST.dishes.find(x=>x.id===dishId);if(!d)return;cardDish=d;cardVer=vid||rankFor(meId(),d.versions)[0];
  const v=d.versions.find(x=>x.id===cardVer),mine=d.versions.filter(x=>x.by===meId());
  $('cardh').textContent=d.title;$('cardren').hidden=true;$('cardacts').hidden=false;
  $('cardrename').hidden=!mine.length;
  $('cardphl').textContent=v?.photo?'📷 Change photo':'📷 Add photo';
  $('carddels').innerHTML=mine.map(x=>`<button type="button" class="danger" data-cdel="${x.id}">🗑 ${d.versions.length===1?'Delete this recipe':`Delete your version · ${esc(x.label)}`}</button>`).join('');
  $('cardnote').hidden=!!mine.length;$('cardnote').textContent='Only the people who added this recipe can rename or delete it. You can still change the photo.';
  if(navigator.vibrate)try{navigator.vibrate(15)}catch(e){}
  $('cardlg').showModal()};
const cardOf=e=>e.target.closest('#grid .rc[data-href]');
const dishOfCard=c=>{const m=c.dataset.href.match(/^#r\/([^/]+)\/(\d+)/);const d=m&&ST.dishes.find(x=>x.slug===decodeURIComponent(m[1]));return d?[d.id,+m[2]]:null};
$('grid').addEventListener('pointerdown',e=>{const c=cardOf(e);if(!c||e.button>0)return;pressXY=[e.clientX,e.clientY];c.classList.add('press');
  clearTimeout(pressT);pressT=setTimeout(()=>{c.classList.remove('press');const x=dishOfCard(c);if(x){pressFired=Date.now();openCard(...x)}},500)});
const pressCancel=()=>{clearTimeout(pressT);document.querySelectorAll('#grid .rc.press').forEach(c=>c.classList.remove('press'))};
$('grid').addEventListener('pointermove',e=>{if(pressXY&&Math.hypot(e.clientX-pressXY[0],e.clientY-pressXY[1])>10)pressCancel()});
['pointerup','pointercancel','pointerleave'].forEach(t=>$('grid').addEventListener(t,pressCancel));
addEventListener('scroll',pressCancel,{passive:true});
$('grid').addEventListener('contextmenu',e=>{const c=cardOf(e);if(!c)return;e.preventDefault();pressCancel();
  if(Date.now()-pressFired<1500)return;const x=dishOfCard(c);if(x){pressFired=Date.now();openCard(...x)}});
$('grid').addEventListener('click',e=>{if(Date.now()-pressFired<800&&cardOf(e)){e.preventDefault();e.stopImmediatePropagation()}},true);
$('cardclose').addEventListener('click',()=>$('cardlg').close());
$('cardlg').addEventListener('click',e=>{if(e.target===$('cardlg'))$('cardlg').close()});
$('cardrename').addEventListener('click',()=>{$('cardacts').hidden=true;$('cardren').hidden=false;$('cardname').value=cardDish.title;$('cardname').focus();$('cardname').select()});
$('cardrenx').addEventListener('click',()=>{$('cardren').hidden=true;$('cardacts').hidden=false});
$('cardrenok').addEventListener('click',async()=>{const t=$('cardname').value.trim();if(!t)return $('cardname').focus();
  try{await api(`dish/${cardDish.id}/rename`,{body:{title:t}});$('cardlg').close();await loadState();renderGrid();toast('Renamed')}catch(err){oops(err)}});
$('cardname').addEventListener('keydown',e=>{if(e.key==='Enter')$('cardrenok').click()});
$('cardphoto').addEventListener('change',async e=>{const f=e.target.files[0];if(!f)return;e.target.value='';
  $('cardphl').textContent='📷 Saving…';try{await uploadPhoto(cardVer,f);$('cardlg').close();await loadState();renderGrid();toast('Photo saved')}catch(err){oops(err);$('cardphl').textContent='📷 Add photo'}});
$('carddels').addEventListener('click',async e=>{const b=e.target.closest('[data-cdel]');if(!b)return;
  if(!b.classList.contains('sure')){b.classList.add('sure');b.textContent='Tap again to delete for everyone (can’t be undone)';return}
  try{const r=await api(`version/${b.dataset.cdel}/delete`,{body:{}});$('cardlg').close();await loadState();renderFilters();renderGrid();toast(r.dish_gone?'Recipe deleted':'Your version was deleted')}catch(err){oops(err)}});

$('q').addEventListener('input',()=>{if(location.hash.length>1&&location.hash!=='#home')location.hash='home';else renderGrid()});

/* =================================================================== recipe */
const V=()=>D.versions.find(v=>v.id===cv);
const versionSources=vid=>Object.values(D.sources).filter(s=>s.version_id===vid);
// WhatsApp copy/paste or export: "[12/12, 17:37] Name: text" (iPhone) or "12/12/26, 17:37 - Name: text" (Android)
const CHAT=[/^\[(\d{1,2}[\/.]\d{1,2}(?:[\/.]\d{2,4})?),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s?[APap]\.?[Mm]\.?)?)\]\s*([^:]{1,60}):\s?(.*)$/,
  /^(\d{1,2}[\/.]\d{1,2}[\/.]\d{2,4}),?\s+(\d{1,2}:\d{2}(?:\s?[APap]\.?[Mm]\.?)?)\s+-\s+([^:]{1,60}):\s?(.*)$/];
const parseChat=text=>{const out=[];
  for(const raw of String(text||'').replace(/[\u200e\u200f]/g,'').split(/\r?\n/)){
    const m=CHAT.map(r=>raw.match(r)).find(Boolean);
    if(m)out.push({who:m[3].trim(),time:m[2],text:m[4]});
    else if(out.length)out[out.length-1].text+='\n'+raw;
    else out.push({who:null,time:null,text:raw})}
  return out.map(x=>({...x,text:x.text.trim()})).filter(x=>x.text)};
// Everything a version was made from, in the order it was shared, numbered per kind.
const instrOf=vid=>{const n={},items=[],labels={};
  const next=k=>n[k]=(n[k]||0)+1;
  for(const s of versionSources(vid)){
    if(s.kind==='text'){const msgs=parseChat(s.text).map(m=>({...m,n:next('msg')}));
      items.push({s,msgs});if(msgs.length)labels[s.id]=msgs.length>1?`Messages ${msgs[0].n}–${msgs.at(-1).n}`:`Message ${msgs[0].n}`}
    else{const k=s.kind==='link'?'link':s.kind;const i=next(k);items.push({s,i});labels[s.id]=i}}
  const base={audio:'Voice note',video:'Video',image:'Photo',document:'PDF'};
  for(const it of items)if(it.i!=null){const s=it.s,b=s.kind==='link'?(KIND[linkKind(s.url)]?.n||'Link'):base[s.kind]||'Source';
    labels[s.id]=n[s.kind==='link'?'link':s.kind]>1?`${b} ${it.i}`:b}
  return {items,labels}};
const srcLabel=s=>{
  const L=instrOf(s.version_id).labels[s.id];if(L)return L;
  if(s.kind==='link')return KIND[linkKind(s.url)]?.n||'Link';
  const same=versionSources(s.version_id).filter(x=>x.kind===s.kind);
  const base={audio:'Voice note',video:'Video',image:'Photo',document:'PDF',text:'Message'}[s.kind]||'Source';
  return same.length>1?`${base} ${same.indexOf(s)+1}`:base};
const srcIcon=s=>s.kind==='link'?(KIND[linkKind(s.url)]?.ic||I.web):s.kind==='audio'?I.mic:s.kind==='video'?I.yt:s.kind==='image'||s.kind==='document'?I.cam:I.msg;
const linkKind=u=>/youtu\.?be/.test(u||'')?'yt':/instagram\.com/.test(u||'')?'ig':/tiktok\.com/.test(u||'')?'tt':'web';
const chip=r=>{const s=D.sources[r.source_id];if(!s||s.kind==='text')return'';const t=r.t;
  return `<button type="button" class="chip" data-s="${s.id}" data-t="${t??''}">${srcIcon(s)}${esc(srcLabel(s))}${t!=null&&(s.media||s.youtube_id)?` <span class="t">${mmss(t)}</span>`:''}</button>`};
const stepHTML=s=>`<div class="en">${esc(s.en)}</div><div class="ro">${esc(s.roman)}</div>${s.tip_en?`<div class="tip"><div class="en">${esc(s.tip_en)}</div><div class="ro">${esc(s.tip_roman||'')}</div></div>`:''}${(c=>c?`<div class="chips">${c}</div>`:'')((s.refs||[]).map(chip).join(''))}`;
const autoFrame=`<svg viewBox="0 0 320 240" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="320" height="240" fill="#7a2a10"/><ellipse cx="160" cy="150" rx="130" ry="58" fill="#1b1b1b"/><ellipse cx="160" cy="140" rx="108" ry="44" fill="#b4411c"/><circle cx="205" cy="128" r="7" fill="#3c8d4f"/><circle cx="140" cy="155" r="6" fill="#3c8d4f"/></svg>`;

const loadDish=async slug=>{D=await api('dish/'+encodeURIComponent(slug));return D};

const renderPhoto=()=>{const v=V();
  $('phimg').hidden=!v.photo;if(v.photo)$('phimg').src=v.photo;
  $('phempty').innerHTML=v.photo?'':dishArt('#c62d1f')+'<span>No photo yet</span>';
  $('phby').hidden=!v.photo;$('phby').textContent=v.photo_by?'Photo by '+nameOf(v.photo_by):v.auto_photo?'Auto · from the video':'';
  if(v.photo&&!v.photo_by&&!v.auto_photo)$('phby').hidden=true;
  $('phlbl').textContent=v.photo?'Change':'Add photo'};
// shrink a photo on the phone (max 1200 px wide, JPEG) and save it as a version's photo
const uploadPhoto=(vid,f)=>new Promise((ok,bad)=>{const url=URL.createObjectURL(f),img=new Image();
  img.onerror=()=>{URL.revokeObjectURL(url);bad(new Error('That picture could not be opened. Try a JPG or PNG.'))};
  img.onload=()=>{const w=Math.min(1200,img.naturalWidth),h=Math.round(img.naturalHeight*w/img.naturalWidth),c=document.createElement('canvas');
    c.width=w;c.height=h;c.getContext('2d').drawImage(img,0,0,w,h);URL.revokeObjectURL(url);
    c.toBlob(b=>api('photo/'+vid,{body:b,headers:{'content-type':'image/jpeg'}}).then(ok,bad),'image/jpeg',.85)};
  img.src=url});
$('phfile').addEventListener('change',async e=>{const f=e.target.files[0];if(!f)return;e.target.value='';
  try{const r=await uploadPhoto(cv,f);const v=V();v.photo=r.photo;v.photo_by=meId();v.auto_photo=false;renderPhoto();loadState().then(()=>{renderGrid()})}catch(err){oops(err)}});

const renderVSheet=()=>{
  const used=D.versions.filter(v=>isPref(meId(),v.id)).length;
  $('vsort').textContent=`Star up to 3 versions (${used} of 3 used). Your starred ones show as tabs.`;
  const q=($('vq').value||'').toLowerCase();$('vqrow').hidden=D.versions.length<7;
  $('vlist').innerHTML=['fam','yt','ig','tt','web'].map(k=>{const vs=D.versions.filter(v=>v.kind===k&&(v.label+' '+nameOf(v.added_by)).toLowerCase().includes(q));
    return vs.length?`<div class="vgrp">${{fam:'From family',yt:'YouTube videos',ig:'Instagram reels',tt:'TikTok videos',web:'Web pages'}[k]}</div>`+vs.map(x=>{const n=likesOf(x.id),mine=favOf(meId(),D.dish.id)===x.id,pf=isPref(meId(),x.id);
      return `<div class="vline"><a class="vrow" href="#r/${esc(D.dish.slug)}/${x.id}" ${x.id===cv?'aria-current="page"':''}><span class="vic">${KIND[x.kind].ic}</span><span class="vt"><b>${esc(x.label)}${pf?' <em class="tagm">★ Preferred</em>':''}</b><small>${x.kind==='fam'?'Voice notes & messages':`${KIND[x.kind].n}${x.duration?' · '+esc(x.duration):''}`} · ${x.kind==='fam'?'added':'shared'} by ${esc(x.added_by===meId()?'you':nameOf(x.added_by))}</small></span><span class="vcount ${mine?'own':''}">${I.heart}${n}</span></a><button type="button" class="vstar ${pf?'on':''}" data-star="${x.id}" aria-pressed="${pf}" aria-label="${pf?'Unstar':'Star'} ${esc(x.label)}">${STAR}</button></div>`}).join(''):''}).join('')||'<div class="note" style="padding:12px">No version matches that.</div>'};

const renderRecipe=()=>{
  const v=V(),d=D.dish,mine=favOf(meId(),d.id)===v.id,data=v.data||{};
  document.title=`${d.title} · Recipe Box`;
  $('rh1').textContent=d.title;document.querySelector('#recipe .apptitle').textContent=d.title;
  renderPhoto();
  $('vby').innerHTML=`${av(nameOf(v.added_by))}${v.kind==='fam'?'Added':'Shared'} by ${esc(v.added_by===meId()?'you':nameOf(v.added_by))}${v.whose?` · from ${esc(v.whose)}`:''}`;
  $('vsrc').hidden=!v.url;
  if(v.url){$('vsrc').href=v.url;$('vsrc').innerHTML=`${KIND[v.kind].ic}<span><b>${esc(KIND[v.kind].open||'Open')}</b><small>${esc(v.label)}${v.duration?' · '+esc(v.duration):''}</small></span>${EXT}`}
  const ranked=rankFor(meId(),D.versions);
  const stars=ranked.filter(id=>isPref(meId(),id));
  const shown=[...stars,...ranked.filter(id=>!isPref(meId(),id))].slice(0,Math.max(3,stars.length));if(!shown.includes(cv))shown.push(cv);
  const tab=id=>{const x=D.versions.find(y=>y.id===id);return `<a href="#r/${esc(d.slug)}/${id}" ${id===cv?'aria-current="page"':''}><span class="tl">${KIND[x.kind].ic}${esc(x.label)}</span><small>${isPref(meId(),id)?'<span class="tstar">★</span>':''}${x.kind==='fam'?'Voice notes & messages':`${KIND[x.kind].n}${x.duration?' · '+esc(x.duration):''}`}</small></a>`};
  $('tabs').innerHTML=shown.map(tab).join('')+(D.versions.length>shown.length?`<a href="#" class="alltab" id="alltab"><span class="tl">All ${D.versions.length} <svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M6 9l6 6 6-6"/></svg></span><small>versions</small></a>`:'')+`<a href="#" class="alltab" id="addvtab"><span class="tl">+ Add</span><small>new version</small></a>`;
  requestAnimationFrame(()=>{const t=$('tabs'),c=t.querySelector('[aria-current]');if(c)t.scrollLeft=c.offsetLeft-(t.clientWidth-c.offsetWidth)/2});
  renderVSheet();
  const ings=data.ingredients||[],steps=data.steps||[];
  $('vchip').innerHTML=`${KIND[v.kind].ic}<span>${esc(v.label)}</span><svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M6 9l6 6 6-6"/></svg>`;
  $('jni').textContent=ings.length;$('jns').textContent=steps.length;$('icnt').textContent=`${ings.length} items`;
  $('save').className='savebtn'+(mine?' on':'');$('save').setAttribute('aria-pressed',mine);$('save').innerHTML=I.heart;$('save').setAttribute('aria-label',mine?'Remove from my list':'Save to my list');
  const pf=isPref(meId(),cv);$('pstar').className='savebtn starbtn'+(pf?' on':'');$('pstar').innerHTML=STAR;
  $('pstar').setAttribute('aria-label',pf?'Preferred version (tap to remove)':'Make this a preferred version');
  // ingredients, grouped
  const amt=D.amounts[cv]||{},groups=[];
  for(const g of ings){const k=g.group||'';let grp=groups.find(x=>x.k===k);if(!grp)groups.push(grp={k,items:[]});grp.items.push(g)}
  const waitBox=v.status==='waiting'?`<div class="gnext"><b>⏳ Waiting for Gemini</b><span>${esc(String(data.wait_reason||'Gemini is not available right now.').replace(/^Couldn't read [^:]+: /,''))}</span><span>Ingredients and steps will be written automatically, and you'll get a notification. Everything you shared is below in Instructions.</span></div>`
    :v.status==='error'?`<div class="gnext" style="background:light-dark(#fdecea,#3a1d1a)"><b>⚠️ Couldn't write this recipe</b><span>${esc(data.error||'')}</span><span>⋮ → Rewrite tries again.</span></div>`:'';
  $('ings').innerHTML=waitBox?waitBox:v.status==='building'?'<p class="note">Still writing this version…</p>':groups.map(g=>`${g.k?`<div class="grp">${esc(g.k)}</div>`:''}<ul class="ings">${g.items.map(x=>{
    const key=(x.name_en||'').toLowerCase(),id='m'+cv+key.replace(/\W/g,''),m=amt[key]||'';
    return `<li><div class="nm"><div class="en">${esc(x.name_en)}</div><div class="ro">${esc(x.name_roman||'')}</div>${x.vague?'<span class="vague">andaze se</span>':''}</div><div class="q">${esc([x.qty,x.unit].filter(Boolean).join(' '))}</div>${x.vague?`<div class="hint"><span class="en">${esc(x.note_en||'')}</span><span class="ro">${esc(x.note_roman||'')}</span></div><label class="mine" for="${id}">My amount <input id="${id}" data-k="${esc(key)}" value="${esc(m)}" class="${m?'set':''}" placeholder="e.g. 1½ tsp"></label>`:''}</li>`}).join('')}</ul>`).join('');
  $('steps').innerHTML=waitBox?'<li class="note">Coming once Gemini is available.</li>':steps.map(s=>`<li>${stepHTML(s)}</li>`).join('')||'<li class="note">No steps yet.</li>';
  const voices=versionSources(cv).filter(s=>s.media);
  $('srctools').innerHTML=voices.length>1?`<button type="button" class="playall" id="playall">${I.mic} Play all ${voices.length} <span>${mmss(voices.reduce((a,s)=>a+(s.seconds||0),0))}</span></button>`:'';
  const {items}=instrOf(cv);let total=0;
  $('ins').innerHTML=items.map(({s,msgs})=>{
    let h='';
    if(s.kind==='text'){total+=msgs.length;h=msgs.map(m=>`<div class="ins wa"><div class="ih"><b>Message ${m.n}</b>${m.who?`<span>${esc(m.who)}</span>`:''}${m.time?`<span>· ${esc(m.time)}</span>`:''}</div><div class="it">${esc(m.text)}</div></div>`).join('')}
    else{total++;const lbl=esc(srcLabel(s));
      if(s.media||s.youtube_id)h=`<div class="ins vnote"><div class="ih"><b>${lbl}</b>${s.seconds?`<span>${mmss(s.seconds)}</span>`:''}<button type="button" class="chip" data-s="${s.id}" data-t="0">▶ Play</button></div></div>`;
      else if(s.kind==='image')h=`<div class="ins"><div class="ih"><b>${lbl}</b></div>${s.img?`<img src="${esc(s.img)}" alt="" loading="lazy">`:''}${s.read_en||s.read_roman?`<div class="it" style="margin-top:8px"><div class="en">${esc(s.read_en||'')}</div><div class="ro">${esc(s.read_roman||'')}</div></div>`:''}</div>`;
      else if(s.kind==='document')h=`<div class="ins"><div class="ih"><b>${lbl}</b>${s.name?`<span>${esc(s.name)}</span>`:''}</div><div class="it"><div class="en">${esc(s.read_en||'')}</div><div class="ro">${esc(s.read_roman||'')}</div></div></div>`;
      else h=`<div class="ins"><div class="ih"><b>${lbl}</b>${s.title?`<span>${esc(s.title)}</span>`:''}</div>${s.text?`<div class="it">${esc(s.text)}</div>`:''}${s.url?`<div style="margin-top:6px"><a href="${esc(s.url)}" target="_blank" rel="noopener">${EXT} Open the original</a></div>`:''}</div>`}
    return `<div class="insrc" id="ins-${s.id}">${h}</div>`}).join('')||'<p class="note">Nothing to show.</p>';
  $('jnn').textContent=total;$('inscnt').textContent=total?`${total} item${total>1?'s':''}`:'';
  $('secIns').hidden=!items.length;$('jins').hidden=!items.length;
  $('notesh').textContent='My notes';$('notes').value=D.notes[cv]||''};

const openRecipe=async(slug,vid)=>{
  try{if(!D||D.dish.slug!==slug)await loadDish(slug)}catch(e){if(e.status===404){location.hash='home';return}return oops(e)}
  const ranked=rankFor(meId(),D.versions);
  cv=D.versions.some(v=>v.id===vid)?vid:ranked[0];
  renderRecipe()};

$('save').addEventListener('click',async()=>{const d=D.dish,had=favOf(meId(),d.id)===cv;
  try{await api('fav',{body:{dish_id:d.id,version_id:had?null:cv}});await loadState();renderRecipe()}catch(e){oops(e)}});
const toggleStar=async vid=>{try{const r=await api('star',{body:{version_id:vid}});await loadState();
  toast(r.starred?`★ ${D.versions.find(v=>v.id===vid).label} added to your tabs`:'Star removed');renderRecipe()}catch(e){oops(e)}};
$('pstar').addEventListener('click',()=>toggleStar(cv));
$('vlist').addEventListener('click',e=>{const st=e.target.closest('[data-star]');if(st){toggleStar(+st.dataset.star);return}if(e.target.closest('a'))$('vdlg').close()});
$('vq').addEventListener('input',renderVSheet);
$('tabs').addEventListener('click',e=>{if(e.target.closest('#addvtab')){e.preventDefault();openAdd(D.dish);return}if(e.target.closest('#alltab')){e.preventDefault();$('vq').value='';renderVSheet();$('vdlg').showModal()}});
$('vchip').addEventListener('click',()=>{$('vq').value='';renderVSheet();$('vdlg').showModal()});
$('vdlg').addEventListener('click',e=>{if(e.target===$('vdlg'))$('vdlg').close()});
$('ings').addEventListener('change',async e=>{const i=e.target.closest('input[data-k]');if(!i)return;const v=i.value.trim();
  i.classList.toggle('set',!!v);(D.amounts[cv]||={})[i.dataset.k]=v;try{await api('amount',{body:{version_id:cv,k:i.dataset.k,v}})}catch(err){oops(err)}});
let noteT=null;
$('notes').addEventListener('input',()=>{clearTimeout(noteT);const vid=cv,text=$('notes').value;D.notes[vid]=text;
  noteT=setTimeout(async()=>{try{await api('note',{body:{version_id:vid,text}});$('saved').textContent='Saved';setTimeout(()=>$('saved').textContent='',1500)}catch(e){oops(e)}},700)});

/* edit / delete (only the person who added a version) */
let EI=[],ES=[];
$('morebtn').addEventListener('click',()=>{const v=V();if(!v)return;const own=v.added_by===meId();
  $('moreh').textContent=v.label||'This version';
  $('moreown').hidden=!own;$('morenot').hidden=own;
  $('morenot').textContent=`${nameOf(v.added_by)} added this version, so only ${nameOf(v.added_by)} can edit or delete it.`;
  $('morere').hidden=!versionSources(v.id).length;
  delete $('morere').dataset.sure;$('morere').textContent='🔄 Rewrite from the voice notes & messages';
  const del=$('moredel');del.classList.remove('sure');del.textContent=D.versions.length>1?'🗑 Delete this version':'🗑 Delete this recipe';
  $('moredlg').showModal()});
$('moreclose').addEventListener('click',()=>$('moredlg').close());
$('moreaddv').addEventListener('click',()=>{$('moredlg').close();openAdd(D.dish)});
$('moredlg').addEventListener('click',e=>{if(e.target===$('moredlg'))$('moredlg').close()});
const reloadDish=async()=>{const slug=D.dish.slug;await loadState();D=null;history.replaceState(null,'','#r/'+slug+'/'+cv);await openRecipe(slug,cv)};
$('moredel').addEventListener('click',async()=>{const del=$('moredel');
  if(!del.classList.contains('sure')){del.classList.add('sure');del.textContent='Tap again to delete for everyone (can’t be undone)';return}
  const slug=D.dish.slug;
  try{const r=await api(`version/${cv}/delete`,{body:{}});$('moredlg').close();toast('Deleted');await loadState();D=null;
    if(r.dish_gone){location.hash='home'}else{history.replaceState(null,'','#r/'+slug);await openRecipe(slug,0)}}catch(e){oops(e)}});
$('morere').addEventListener('click',async()=>{const b=$('morere');
  if(!b.dataset.sure){b.dataset.sure=1;b.textContent='Tap again: your edits to this version will be replaced';return}
  delete b.dataset.sure;b.textContent='Rewriting…';b.disabled=true;
  try{await api(`version/${cv}/rebuild`,{body:{}});$('moredlg').close();await reloadDish();toast('Rewritten from the sources')}catch(e){oops(e)}
  finally{b.disabled=false;b.textContent='🔄 Rewrite from the voice notes & messages'}});

const qtyOf=x=>[x.qty,x.unit].filter(Boolean).join(' ');
const ingRow=(x,i)=>`<div class="erow" data-i="${i}"><input class="eq" value="${esc(qtyOf(x))}" placeholder="Amount, e.g. 2 tbsp" aria-label="Amount"><div class="en2"><input class="een" value="${esc(x.name_en||'')}" placeholder="Ingredient (English)" aria-label="Ingredient in English"><input class="ero" value="${esc(x.name_roman||'')}" placeholder="Roman Urdu" aria-label="Ingredient in Roman Urdu"></div><button type="button" data-x aria-label="Remove ingredient">✕</button></div>`;
const stepRow=(st,i)=>`<div class="erow st" data-i="${i}"><b class="enum"></b><div class="en2"><textarea class="een" rows="2" placeholder="Step in English" aria-label="Step in English">${esc(st.en||'')}</textarea><textarea class="ero" rows="2" placeholder="Roman Urdu" aria-label="Step in Roman Urdu">${esc(st.roman||'')}</textarea></div><div class="emv"><button type="button" data-up aria-label="Move up">↑</button><button type="button" data-down aria-label="Move down">↓</button><button type="button" data-x aria-label="Remove step">✕</button></div></div>`;
const numberSteps=()=>$('esteps').querySelectorAll('.enum').forEach((b,i)=>b.textContent=i+1);
// ---- "What was shared" in the edit screen
let ESRC=[],ENEW=[];
const FILEACC='audio/*,video/*,image/*,application/pdf,.opus,.ogg,.m4a';
const srcChanged=()=>ESRC.some(r=>r.del||r.rep||(r.s.kind==='text'&&r.text!==r.s.text)||r.screen!==(r.s.hint==='screen'))||ENEW.some(n=>n.file||n.text.trim());
const canScreen=s=>s.kind==='video'||(s.kind==='link'&&!!s.youtube_id);
const renderESrc=()=>{
  $('esrc').innerHTML=ESRC.map((r,i)=>{const s=r.s,lbl=esc(srcLabel(s));
    if(r.del)return `<div class="esrc gone" data-i="${i}"><div class="eh"><span><b>${lbl}</b> will be removed</span><button type="button" data-sundo>Undo</button></div></div>`;
    if(s.kind==='text')return `<div class="esrc" data-i="${i}"><div class="eh"><b>${lbl}</b><span></span><button type="button" data-sdel aria-label="Remove ${lbl}">✕</button></div><textarea data-stext rows="4">${esc(r.text)}</textarea></div>`;
    const info=s.seconds?mmss(s.seconds):s.title||s.name||s.url||'';
    const canRep=s.kind!=='link';
    return `<div class="esrc" data-i="${i}"><div class="eh">${srcIcon(s)}<b>${lbl}</b>${r.rep?`<em>→ ${esc(r.rep.name||'new file')}</em>`:`<span>${esc(info)}</span>`}${canRep?`<label class="ebtn">${r.rep?'Change':'Replace'}<input type="file" data-srep accept="${FILEACC}" hidden></label>`:''}<button type="button" data-sdel aria-label="Remove ${lbl}">✕</button></div>${s.img&&!r.rep?`<img src="${esc(s.img)}" alt="">`:''}${canScreen(s)&&!r.rep?`<label class="escreen"><input type="checkbox" data-sscreen ${r.screen?'checked':''}><span>🎵 Only music + text on screen (read the text instead of listening)</span></label>`:''}</div>`}).join('')+
  ENEW.map((n,j)=>n.file?`<div class="esrc new" data-n="${j}"><div class="eh"><b>New</b><em>${esc(n.file.name||'file')}</em><button type="button" data-ndel aria-label="Remove">✕</button></div></div>`
    :`<div class="esrc new" data-n="${j}"><div class="eh"><b>${n.link?'New link':'New message'}</b><span></span><button type="button" data-ndel aria-label="Remove">✕</button></div><textarea data-ntext rows="${n.link?2:3}" placeholder="${n.link?'Paste the YouTube, Instagram, TikTok or website link':'Paste or type the message'}">${esc(n.text)}</textarea></div>`).join('')||'<p class="note">Nothing here yet.</p>';
  $('erewrow').hidden=!srcChanged()};
$('esrc').addEventListener('input',e=>{const r=e.target.closest('[data-i]'),n=e.target.closest('[data-n]');
  if(e.target.matches('[data-stext]')&&r)ESRC[+r.dataset.i].text=e.target.value;
  if(e.target.matches('[data-ntext]')&&n)ENEW[+n.dataset.n].text=e.target.value;
  $('erewrow').hidden=!srcChanged()});
$('esrc').addEventListener('change',e=>{if(e.target.matches('[data-sscreen]')){const r=e.target.closest('[data-i]');ESRC[+r.dataset.i].screen=e.target.checked;$('erewrow').hidden=!srcChanged();return}
  if(!e.target.matches('[data-srep]'))return;const r=e.target.closest('[data-i]');const f=e.target.files[0];if(f){ESRC[+r.dataset.i].rep=f;renderESrc()}});
$('esrc').addEventListener('click',e=>{const r=e.target.closest('[data-i]'),n=e.target.closest('[data-n]');
  if(e.target.closest('[data-sdel]')&&r){ESRC[+r.dataset.i].del=true;renderESrc()}
  else if(e.target.closest('[data-sundo]')&&r){ESRC[+r.dataset.i].del=false;renderESrc()}
  else if(e.target.closest('[data-ndel]')&&n){ENEW.splice(+n.dataset.n,1);renderESrc()}});
$('eaddf').addEventListener('change',e=>{for(const f of e.target.files)ENEW.push({file:f,text:''});e.target.value='';renderESrc()});
$('eaddl').addEventListener('click',()=>{ENEW.push({file:null,text:'',link:true});renderESrc();$('esrc').querySelector('.esrc.new:last-child textarea')?.focus()});
$('eaddm').addEventListener('click',()=>{ENEW.push({file:null,text:''});renderESrc();$('esrc').querySelector('.esrc.new:last-child textarea')?.focus()});
const addToVersion=async(vid,{files=[],texts=[]},position=null)=>{const errs=[];
  if(texts.length){const r=await api(`version/${vid}/add`,{body:{position,items:texts.map(text=>({kind:'text',text}))}});errs.push(...(r.errors||[]))}
  for(const f of files){let r;
    if(f.size<=SMALL){const fd=new FormData();if(position)fd.append('position',position);fd.append('media',f,f.name||'file');r=await api(`version/${vid}/add`,{body:fd})}
    else{const u=await api('upload-url',{body:{mime:f.type,name:f.name}});
      const p=await fetch(u.url,{method:'PUT',body:f,headers:{'content-type':u.mime}});if(!p.ok)throw new Error('Upload failed ('+p.status+')');
      r=await api(`version/${vid}/add`,{body:{position,items:[{kind:'file',key:u.key,mime:u.mime,name:f.name}]}})}
    errs.push(...(r.errors||[]))}
  return errs};

$('moreedit').addEventListener('click',()=>{const v=V(),data=v.data||{};$('moredlg').close();
  ESRC=instrOf(v.id).items.map(({s})=>({s,text:s.text||'',del:false,rep:null,screen:s.hint==='screen'}));ENEW=[];renderESrc();
  EI=data.ingredients||[];ES=data.steps||[];
  $('etitle').value=D.dish.title||'';$('etitler').value=D.dish.title_roman||'';$('elabel').value=v.label||'';
  $('eings').innerHTML=EI.map(ingRow).join('');$('esteps').innerHTML=ES.map(stepRow).join('');numberSteps();
  $('editdlg').showModal();$('editdlg').scrollTop=0});
$('eaddi').addEventListener('click',()=>{$('eings').insertAdjacentHTML('beforeend',ingRow({},-1));$('eings').lastElementChild.querySelector('.een').focus()});
$('eadds').addEventListener('click',()=>{$('esteps').insertAdjacentHTML('beforeend',stepRow({},-1));numberSteps();$('esteps').lastElementChild.querySelector('.een').focus()});
$('editdlg').addEventListener('click',e=>{const r=e.target.closest('.erow');if(!r)return;
  if(e.target.closest('[data-x]'))r.remove();
  else if(e.target.closest('[data-up]')&&r.previousElementSibling)r.parentNode.insertBefore(r,r.previousElementSibling);
  else if(e.target.closest('[data-down]')&&r.nextElementSibling)r.parentNode.insertBefore(r.nextElementSibling,r);
  else return;numberSteps()});
$('editx').addEventListener('click',()=>$('editdlg').close());
$('editsave').addEventListener('click',async()=>{
  const rows=(box,src,step)=>[...box.querySelectorAll('.erow')].map(r=>{const o={...(src[+r.dataset.i]||{})};
    const en=r.querySelector('.een').value.trim(),ro=r.querySelector('.ero').value.trim();
    if(step){o.en=en;o.roman=ro}else{o.name_en=en;o.name_roman=ro;const q=r.querySelector('.eq').value.trim();if(q!==qtyOf(o)){o.qty=q;o.unit=''}}
    return o});
  if(!$('etitle').value.trim()){$('etitle').focus();return toast('Give the dish a name')}
  const changed=srcChanged(),left=ESRC.filter(r=>!r.del).length+ENEW.filter(n=>n.file||n.text.trim()).length;
  if(changed&&!left)return toast('Keep at least one message or voice note, or delete the version from the ⋮ menu.');
  const btn=$('editsave'),vid=cv;btn.disabled=true;btn.textContent='Saving…';let errs=[];
  try{await api(`version/${vid}`,{body:{dish_title:$('etitle').value,dish_title_roman:$('etitler').value,label:$('elabel').value,
      ingredients:rows($('eings'),EI,false),steps:rows($('esteps'),ES,true)}});
    if(changed){
      for(const r of ESRC){
        if(r.del||r.rep)await api(`version/${vid}/source/${r.s.id}/delete`,{body:{}});
        else if(r.s.kind==='text'&&r.text!==r.s.text)await api(`version/${vid}/source/${r.s.id}`,{body:{text:r.text}})
        if(!r.del&&!r.rep&&r.screen!==(r.s.hint==='screen')){btn.textContent='Watching…';await api(`version/${vid}/source/${r.s.id}/hint`,{body:{hint:r.screen?'screen':null}})}}
      if(ESRC.some(r=>r.rep&&!r.del)||ENEW.some(n=>n.file))btn.textContent='Reading…';
      for(const r of ESRC)if(r.rep&&!r.del)errs.push(...await addToVersion(vid,{files:[r.rep]},r.s.position||null));
      for(const n of ENEW){if(n.file)errs.push(...await addToVersion(vid,{files:[n.file]}));else if(n.text.trim())errs.push(...await addToVersion(vid,{texts:[n.text.trim()]}))}
      if($('erew').checked){btn.textContent='Rewriting…';await api(`version/${vid}/rebuild`,{body:{}})}}
    $('editdlg').close();await reloadDish();toast(errs.length?`Saved, but couldn't read: ${errs[0]}`:'Saved')}
  catch(e){oops(e);if(changed){$('editdlg').close();reloadDish().catch(()=>{})}}
  finally{btn.disabled=false;btn.textContent='Save'}});

/* language */
const setLang=l=>{document.body.classList.remove('l-en','l-ro','l-both');document.body.classList.add('l-'+l);
  document.querySelectorAll('.seg button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.l===l));store.set('rb-lang',l);
  $('langlbl').textContent={en:'English',ro:'Roman',both:'Both'}[l]};
setLang(store.get('rb-lang','both'));
document.querySelectorAll('.seg button').forEach(b=>b.addEventListener('click',()=>setLang(b.dataset.l)));
$('langbtn').addEventListener('click',()=>$('langdlg').showModal());
$('langdlg').addEventListener('click',e=>{if(e.target.closest('button')||e.target===$('langdlg'))$('langdlg').close()});

/* jump bar + app bar */
new IntersectionObserver(([en])=>$('jbar').classList.toggle('stuck',!en.isIntersecting),{rootMargin:'-56px 0px 0px 0px'}).observe($('tabs'));
new IntersectionObserver(([en])=>$('appbar').classList.toggle('lift',!en.isIntersecting),{rootMargin:'-56px 0px 0px 0px'}).observe($('rh1'));
let jlock=0;
$('jbar').addEventListener('click',e=>{const b=e.target.closest('[data-j]');if(!b)return;
  document.querySelectorAll('.jseg button').forEach(x=>x.setAttribute('aria-current',x===b));jlock=Date.now();
  $(b.dataset.j).scrollIntoView({behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth',block:'start'})});
addEventListener('scroll',()=>{if(Date.now()-jlock<800||$('recipe').hidden)return;const top=id=>$(id).getBoundingClientRect().top;
  const c=top('secSteps')<160?'secSteps':!$('secIns').hidden&&top('secIns')<160?'secIns':'secIng';document.querySelectorAll('.jseg button').forEach(x=>x.setAttribute('aria-current',x.dataset.j===c))},{passive:true});

/* =================================================================== player (real audio) */
const aud=$('aud');let curSid=null,queue=[],pendingSeek=null;
const srcLen=()=>isFinite(aud.duration)&&aud.duration>0?aud.duration:(D.sources[curSid]?.seconds||1);
const stepAt=(sid,p)=>{let n=0;(V()?.data?.steps||[]).forEach((st,i)=>(st.refs||[]).forEach(r=>{if(r.source_id===+sid&&r.t!=null&&r.t<=p+0.5)n=i+1}));return n};
const renderPos=()=>{const len=srcLen(),pos=aud.currentTime||0,f=Math.min(1,pos/len);
  $('pbar').style.width=f*100+'%';$('knob').style.left=f*100+'%';
  $('seek').setAttribute('aria-valuemax',Math.round(len));$('seek').setAttribute('aria-valuenow',Math.round(pos));$('seek').setAttribute('aria-valuetext',mmss(pos));
  const n=stepAt(curSid,pos);
  $('marks').querySelectorAll('button').forEach(b=>{b.classList.toggle('past',+b.dataset.t<=pos&&+b.dataset.n!==n);b.classList.toggle('cur',+b.dataset.n===n)});
  const sm=$('plabel').querySelector('small');if(sm)sm.textContent=`${mmss(pos)} / ${mmss(len)}${n?` · step ${n}`:''}${queue.length?` · then ${queue.length} more`:''}`;
  $('pp').innerHTML=aud.paused?'<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>':'<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>'};
const layoutMarks=()=>{const w=$('seek').clientWidth,len=srcLen();let last=[-99,-99],up=false;
  $('marks').querySelectorAll('button').forEach(b=>{b.style.left=(+b.dataset.t/len*100)+'%';const x=+b.dataset.t/len*w;
    const lane=x-last[0]>=24?0:x-last[1]>=24?1:0;b.style.top=lane?'-16px':'7px';last[lane]=x;up=up||lane});
  $('seek').style.marginTop=up?'22px':'4px'};
const drawMarks=()=>{const seen=new Set(),marks=[];
  (V()?.data?.steps||[]).forEach((st,i)=>(st.refs||[]).forEach(r=>{if(r.source_id===+curSid&&r.t!=null&&!seen.has(i)){seen.add(i);marks.push([r.t,i+1])}}));
  $('marks').innerHTML=marks.map(([t,n])=>`<button type="button" data-t="${t}" data-n="${n}" aria-label="Jump to step ${n}" title="Step ${n} · ${mmss(t)}">${n}</button>`).join('');layoutMarks()};
const playAudio=(sid,t,keepQ)=>{const s=D.sources[sid];if(!keepQ)queue=[];
  if(curSid!==s.id){curSid=s.id;aud.src=s.media;pendingSeek=+t||0}else{aud.currentTime=+t||0}
  $('plabel').innerHTML=`${esc(srcLabel(s))}${V()?.whose&&s.kind==='audio'?' · '+esc(V().whose):''}<small></small>`;
  $('player').hidden=false;drawMarks();aud.play().catch(()=>{});renderPos();
  document.querySelectorAll('.chip.on').forEach(c=>c.classList.remove('on'));
  document.querySelectorAll(`.chip[data-s="${s.id}"]`).forEach(c=>{if(c.dataset.t===String(t??''))c.classList.add('on')})};
aud.addEventListener('loadedmetadata',()=>{if(pendingSeek!=null){aud.currentTime=pendingSeek;pendingSeek=null}drawMarks();renderPos()});
aud.addEventListener('timeupdate',renderPos);aud.addEventListener('play',renderPos);aud.addEventListener('pause',renderPos);
aud.addEventListener('ended',()=>{if(queue.length)playAudio(queue.shift(),0,true);else renderPos()});
aud.addEventListener('error',()=>toast("Couldn't play that recording on this device."));
new ResizeObserver(()=>{if(!$('player').hidden)layoutMarks()}).observe($('seek'));
const fracAt=e=>{const r=$('seek').getBoundingClientRect();return Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))};
let dragging=false;
$('marks').addEventListener('pointerdown',e=>{const b=e.target.closest('button');if(!b)return;e.stopPropagation();aud.currentTime=+b.dataset.t;aud.play().catch(()=>{})});
$('seek').addEventListener('pointerdown',e=>{dragging=true;$('seek').setPointerCapture(e.pointerId);aud.currentTime=fracAt(e)*srcLen();renderPos()});
$('seek').addEventListener('pointermove',e=>{if(dragging){aud.currentTime=fracAt(e)*srcLen();renderPos()}});
$('seek').addEventListener('pointerup',()=>{dragging=false;aud.play().catch(()=>{})});
$('seek').addEventListener('keydown',e=>{if(e.key==='ArrowRight'){aud.currentTime+=5;e.preventDefault()}if(e.key==='ArrowLeft'){aud.currentTime-=5;e.preventDefault()}});
$('pp').addEventListener('click',()=>{if(aud.paused)aud.play().catch(()=>{});else aud.pause()});
$('pclose').addEventListener('click',()=>{aud.pause();$('player').hidden=true;document.querySelectorAll('.chip.on').forEach(c=>c.classList.remove('on'))});
$('srctools').addEventListener('click',e=>{if(!e.target.closest('#playall'))return;const ids=versionSources(cv).filter(s=>s.media).map(s=>s.id);queue=ids.slice(1);playAudio(ids[0],0,true)});

const openYT=(id,t)=>{aud.pause();$('ytframe').src=`https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?start=${Math.floor(+t||0)}&autoplay=1&rel=0`;$('ytdlg').showModal()};
$('ytclose').addEventListener('click',()=>$('ytdlg').close());
$('ytdlg').addEventListener('close',()=>{$('ytframe').src='about:blank'});
const openMsg=s=>{$('msgby').textContent=s.kind==='link'?(s.title||s.url):srcLabel(s);
  $('msglist').innerHTML=`<div>${esc(s.text||'(no text)')}</div>${s.url?`<a href="${esc(s.url)}" target="_blank" rel="noopener" style="color:inherit;font-weight:700">${EXT} Open the original</a>`:''}`;$('msgdlg').showModal()};
$('msgclose').addEventListener('click',()=>$('msgdlg').close());
document.addEventListener('click',e=>{const c=e.target.closest('.chip');if(!c||!D)return;const s=D.sources[c.dataset.s];if(!s)return;const t=c.dataset.t===''?null:+c.dataset.t;
  if(s.media)playAudio(s.id,t);else if(s.youtube_id)openYT(s.youtube_id,t);
  else{const el=document.getElementById('ins-'+s.id);
    if(el&&!$('recipe').hidden&&!c.closest('#cookv')){el.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth'});el.classList.add('flash');setTimeout(()=>el.classList.remove('flash'),1600)}
    else openMsg(s)}});

/* =================================================================== cooking mode */
let cur=0,lock=null;
const steps=()=>V()?.data?.steps||[];
const showStep=()=>{const st=steps();$('cs').innerHTML=`<div class="big">${stepHTML(st[cur])}</div>`;$('cn').textContent=`Step ${cur+1} of ${st.length}`;
  $('dots').innerHTML=st.map((_,i)=>`<i class="${i===cur?'on':''}"></i>`).join('');$('prev').disabled=cur===0;$('next').textContent=cur===st.length-1?'Done':'Next step'};
$('cook').addEventListener('click',async()=>{if(!steps().length)return toast('No steps yet');cur=0;$('ctitle').textContent=`${D.dish.title} · ${V().label}`;showStep();$('cookv').hidden=false;try{lock=await navigator.wakeLock?.request('screen')}catch(e){}});
const exitCook=()=>{$('cookv').hidden=true;try{lock?.release()}catch(e){}};
$('cx').addEventListener('click',exitCook);
$('prev').addEventListener('click',()=>{if(cur>0){cur--;showStep()}});
$('next').addEventListener('click',()=>{if(cur<steps().length-1){cur++;showStep()}else exitCook()});
document.addEventListener('keydown',e=>{if($('cookv').hidden)return;if(e.key==='ArrowRight')$('next').click();if(e.key==='ArrowLeft')$('prev').click();if(e.key==='Escape')exitCook()});
let sx=null;$('cs').addEventListener('touchstart',e=>sx=e.touches[0].clientX,{passive:true});
$('cs').addEventListener('touchend',e=>{if(sx==null)return;const dx=e.changedTouches[0].clientX-sx;if(Math.abs(dx)>60)(dx<0?$('next'):$('prev')).click();sx=null});

/* =================================================================== adding: uploads, share inbox, Got it screen */
const SMALL=4*1024*1024;
async function uploadAll({files=[],link='',text=''},batchId,dishId=null){
  let bid=batchId||null;
  if(link||text){const r=await api('share',{body:{batch_id:bid,dish_id:dishId,items:[...(link?[{kind:'link',url:link}]:[]),...(text?[{kind:'text',text}]:[])]}});bid=r.batch_id}
  for(const f of files){
    if(f.size<=SMALL){const fd=new FormData();if(bid)fd.append('batch_id',bid);if(dishId)fd.append('dish_id',dishId);fd.append('media',f,f.name||'file');bid=(await api('share',{body:fd})).batch_id}
    else{const u=await api('upload-url',{body:{mime:f.type,name:f.name}});
      let r;try{r=await fetch(u.url,{method:'PUT',body:f,headers:{'content-type':u.mime}})}catch(e){throw new Error('The upload of '+(f.name||'a file')+' was blocked or the connection dropped. Try again.')}if(!r.ok)throw new Error('Upload failed ('+r.status+')');
      bid=(await api('share',{body:{batch_id:bid,dish_id:dishId,items:[{kind:'file',key:u.key,mime:u.mime,name:f.name}]}})).batch_id}}
  return bid}

// Android share sheet: the service worker parks shared files in a cache, then opens #got.
async function drainInbox(){
  if(!('caches' in window))return null;
  const c=await caches.open('share-inbox'),keys=await c.keys();if(!keys.length)return null;
  const files=[];let meta={};
  for(const k of keys){const r=await c.match(k);
    if(k.url.endsWith('/inbox/meta'))meta=await r.json();
    else{const b=await r.blob();files.push(new File([b],decodeURIComponent(r.headers.get('x-name')||'shared'),{type:b.type}))}}
  const link=[meta.url,meta.text,meta.title].filter(Boolean).join('\n');
  let bid=store.get('rb-open-batch',null);
  // one at a time, each removed from the inbox once it's sent, so a dropped connection loses nothing and repeats nothing
  const metaKey=keys.find(k=>k.url.endsWith('/inbox/meta'));
  if(metaKey&&(link||meta.text)){bid=await uploadAll({link:/https?:\/\//.test(link)?link:'',text:/https?:\/\//.test(link)?'':(meta.text||'')},bid);store.set('rb-open-batch',bid);await c.delete(metaKey)}
  const fileKeys=keys.filter(k=>!k.url.endsWith('/inbox/meta'));
  for(let i=0;i<fileKeys.length;i++){bid=await uploadAll({files:[files[i]]},bid);store.set('rb-open-batch',bid);await c.delete(fileKeys[i])}
  return bid}

let gotTimer=null,gotId=null;
const ICON={audio:'🎙️',video:'🎬',image:'🖼️',document:'📄',text:'💬',link:'🔗'};
const itemTitle=i=>i.kind==='audio'?`Voice note${i.duration?' · '+i.duration:''}`:i.kind==='video'?`Video${i.duration?' · '+i.duration:''}`:i.kind==='image'?'Photo':i.kind==='document'?'PDF':i.kind==='text'?(i.text||'Message'):(i.title||i.url);
const itemSub=i=>i.status==='error'?`⚠️ ${i.error||"Couldn't read this"}`:i.status==='pending'||i.status==='extracting'?'Added ✓ · reading it in the background':i.kind==='link'?(KIND[linkKind(i.url)]?.n+' · becomes its own version'):i.dish_guess?`Looks like ${i.dish_guess}`:'Ready';
const renderGot=b=>{gotLast=b;
  const final=b.status!=='open';
  $('gotsum').textContent=b.status==='open'?(b.items.length?`Collecting ${b.items.length} item${b.items.length>1?'s':''} for ${b.dish_title?'a new version of '+b.dish_title:'one dish'}…`:'Collecting…'):b.status==='finalizing'?'Writing the recipe…':b.status==='done'?'Done!':'Something went wrong';
  const ed=b.status==='open'||b.status==='error',n=b.items.length;
  $('gotlist').innerHTML=b.items.map((i,k)=>{const busy=i.status==='pending'||i.status==='extracting',canPlay=i.media&&(i.kind==='audio'||i.kind==='video');
    const ic=i.kind==='image'&&i.media?`<img src="${esc(i.media)}" alt="">`:(ICON[i.kind]||'•');
    const title=i.kind==='text'?`<b class="gtx">${esc(i.text||'Message')}</b>`:`<b>${esc(itemTitle(i))}</b>`;
    const acts=(canPlay?`<button type="button" data-gplay="${i.id}" class="${gotPlaying===i.id&&!gotAud.paused?'on':''}" aria-label="Listen">${gotPlaying===i.id&&!gotAud.paused?'❚❚':'▶'}</button>`:'')+
      (ed?`<button type="button" data-gup="${k}" ${k===0?'disabled':''} aria-label="Move up">↑</button><button type="button" data-gdown="${k}" ${k===n-1?'disabled':''} aria-label="Move down">↓</button><button type="button" data-grm="${i.id}" aria-label="Remove">✕</button>`:'');
    const scr=ed&&i.can_screen?`<label class="gscreen"><input type="checkbox" data-gscreen="${i.id}" ${i.hint==='screen'?'checked':''}><span><b>🎵 Only music + text on screen</b>Tick this if nobody talks in the video and the recipe is written on screen.</span></label>`:'';
    return `<div class="gcard ed${gotOpenTxt.has(i.id)?' open':''}" data-id="${i.id}"><i>${ic}</i><div>${title}<span>${esc(itemSub(i))}</span></div><div class="gact">${busy?'<span class="spin"></span>':''}${acts}</div>${scr}</div>`}).join('');
  gotItems=b.items;
  $('gotopen').hidden=b.status!=='open';$('gotwhose').hidden=b.status!=='open'||!b.items.some(i=>i.kind!=='link');
  document.querySelectorAll('#gotpills [data-w]').forEach(p=>p.classList.toggle('on',p.dataset.w===(b.whose||'')));
  if(b.whose&&![...document.querySelectorAll('#gotpills [data-w]')].some(p=>p.dataset.w===b.whose))$('gotother').value=b.whose;
  $('gotleft').textContent='';
  $('gotres').innerHTML=b.status==='done'?[...(b.result?.versions||[]).map(v=>`<a class="gres" href="#r/${esc(v.slug)}/${v.id}"><b>${esc(v.title)}</b><span>${v.waiting?'Saved · ingredients & steps come once Gemini is available':(v.new_dish?'New recipe':'New version')+' · '+esc(v.label)}</span></a>`),
      ...(b.result?.duplicates||[]).map(v=>`<div class="gres"><b>${esc(v.title)}</b><span>Already in Recipe Box, saved to your list</span></div>`),
      b.result?.skipped?`<p class="note">Skipped ${b.result.skipped} item(s) that didn't look like cooking.</p>`:''].join('')||'<p class="note">Nothing in there looked like a recipe.</p>'
    :b.status==='error'?`<div class="gnext" style="background:light-dark(#fdecea,#3a1d1a)"><b>⚠️ ${esc(b.error||'Something went wrong.')}</b><span>Nothing is lost. Fix it above if needed (remove an item that won’t work), then try again.</span></div><div class="gerr"><button type="button" class="okbtn" data-gretry>Try again</button><button type="button" class="ghostb" data-gdis>Remove all of this</button></div>`:'';
  $('gotdone').hidden=b.status!=='open';$('gothome').hidden=b.status==='open'||b.status==='finalizing';
  store.set('rb-open-batch',b.status==='open'?b.id:null);
  clearTimeout(gotTimer);if(!$('v-got').hidden&&(b.status==='open'||b.status==='finalizing'||b.items.some(i=>i.status==='pending'||i.status==='extracting')))gotTimer=setTimeout(()=>refreshGot(),2500)};
// listen / reorder / remove on the Got it screen
const gotAud=new Audio();let gotPlaying=null,gotItems=[];const gotOpenTxt=new Set();
const gotRedraw=()=>{if(gotLast)renderGot(gotLast)};
gotAud.addEventListener('ended',()=>{gotPlaying=null;gotRedraw()});gotAud.addEventListener('pause',gotRedraw);gotAud.addEventListener('play',gotRedraw);
gotAud.addEventListener('error',()=>{if(gotPlaying){gotPlaying=null;toast("Couldn't play that recording here.");gotRedraw()}});
$('gotlist').addEventListener('change',async e=>{const c=e.target.closest('[data-gscreen]');if(!c)return;
  try{renderGot(await api(`batch/${gotId}/hint`,{body:{source_id:+c.dataset.gscreen,hint:c.checked?'screen':null}}));toast(c.checked?'Got it: reading the text on screen instead':'Back to listening to the video')}catch(err){c.checked=!c.checked;oops(err)}});
$('gotlist').addEventListener('click',async e=>{const btn=e.target.closest('button');
  if(e.target.closest('.gscreen'))return;
  if(!btn){const c=e.target.closest('.gcard');if(c&&c.querySelector('.gtx')){const id=+c.dataset.id;gotOpenTxt.has(id)?gotOpenTxt.delete(id):gotOpenTxt.add(id);c.classList.toggle('open')}return}
  if(btn.dataset.gplay){const id=+btn.dataset.gplay,it=gotItems.find(x=>x.id===id);
    if(gotPlaying===id){gotAud.paused?gotAud.play().catch(()=>{}):gotAud.pause();return}
    gotPlaying=id;gotAud.src=it.media;gotAud.play().catch(()=>{});return}
  const ids=gotItems.map(x=>x.id);
  try{
    if(btn.dataset.gup||btn.dataset.gdown){const k=+(btn.dataset.gup??btn.dataset.gdown),j=btn.dataset.gup?k-1:k+1;
      [ids[k],ids[j]]=[ids[j],ids[k]];renderGot(await api(`batch/${gotId}/order`,{body:{ids}}))}
    else if(btn.dataset.grm){const id=+btn.dataset.grm;if(gotPlaying===id){gotAud.pause();gotPlaying=null}
      renderGot(await api(`batch/${gotId}/remove`,{body:{source_id:id}}))}}catch(err){oops(err)}});
let gotLast=null;
const refreshGot=async()=>{if(!gotId)return;try{renderGot(await api('batch/'+gotId))}catch(e){oops(e)}};
const openGot=async id=>{
  $('gotname').textContent=`Got it, ${ST.me.name}`;$('gotlist').innerHTML='';$('gotres').innerHTML='';
  if(!id){$('gotsum').textContent='Uploading…';$('gotdone').hidden=true;$('gotopen').hidden=true;$('gotwhose').hidden=true;
    try{const bid=await drainInbox();if(bid){location.replace('#got/'+bid);return}$('gotsum').textContent='Nothing was shared.'}
    catch(e){if(e instanceof AuthError){location.hash='login';return}console.error(e);$('gotsum').textContent='Couldn’t send it yet';
      $('gotres').innerHTML=`<p class="note">${esc(e.message)}</p><p class="note">What you shared is kept on this phone until it goes through.</p><div class="gerr"><button type="button" class="okbtn" data-inboxretry>Try again</button></div>`}
    return}
  gotId=id;refreshGot();pushOffer()};
$('gotpills').addEventListener('click',async e=>{const p=e.target.closest('[data-w]');if(!p)return;const w=p.classList.contains('on')?'':p.dataset.w;
  try{renderGot(await api('batch/'+gotId,{body:{whose:w}}))}catch(err){oops(err)}});
$('gotother').addEventListener('change',async()=>{try{renderGot(await api('batch/'+gotId,{body:{whose:$('gotother').value}}))}catch(err){oops(err)}});
$('gotres').addEventListener('click',async e=>{
  if(e.target.closest('[data-inboxretry]')){openGot(null);return}
  if(e.target.closest('[data-gretry]')){try{await api(`batch/${gotId}/retry`,{body:{}});refreshGot()}catch(err){oops(err)}}
  if(e.target.closest('[data-gdis]')){try{await api(`batch/${gotId}/dismiss`,{body:{}});ST=null;location.hash='home'}catch(err){oops(err)}}});
$('gotdone').addEventListener('click',async()=>{try{await api(`batch/${gotId}/done`,{body:{}});refreshGot()}catch(e){oops(e)}});
const addGotText=async text=>{text=text.trim();if(!text)return false;
  try{await uploadAll({text:/^https?:\/\/\S+$/.test(text)?'':text,link:/^https?:\/\/\S+$/.test(text)?text:''},gotId);refreshGot();toast('Message added');return true}catch(e){oops(e);return false}};
$('gotpaste').addEventListener('click',async()=>{let t='';
  try{t=await navigator.clipboard.readText()}catch(e){}
  if(t&&t.trim()){await addGotText(t);return}
  // no clipboard access (or nothing copied): let them paste by hand
  $('gotbox').hidden=false;$('gottext').value='';$('gottext').focus();toast('Long-press the box and choose Paste')});
let gotMode='text';
const openGotBox=mode=>{gotMode=mode;$('gotbox').hidden=false;
  $('gottext').placeholder=mode==='link'?'Paste a YouTube, Instagram, TikTok or website link':'Paste or type the message here';
  $('gottext').rows=mode==='link'?2:4;$('gottextok').textContent=mode==='link'?'Add link':'Add message';$('gottext').focus()};
$('gottype').addEventListener('click',()=>openGotBox('text'));
$('gotlink').addEventListener('click',async()=>{let t='';try{t=(await navigator.clipboard.readText()||'').trim()}catch(e){}
  const urls=t.match(/https?:\/\/\S+/g);
  if(urls){try{await uploadAll({link:urls.join('\n')},gotId);refreshGot();toast(urls.length>1?`${urls.length} links added`:'Link added')}catch(e){oops(e)}return}
  openGotBox('link')});
$('gottextx').addEventListener('click',()=>{$('gotbox').hidden=true;$('gottext').value=''});
$('gottextok').addEventListener('click',async()=>{const v=$('gottext').value;
  if(gotMode==='link'){const urls=v.match(/https?:\/\/\S+/g)||(/^[\w-]+(\.[\w-]+)+\/\S*$/.test(v.trim())?['https://'+v.trim()]:null);
    if(!urls)return toast('That doesn’t look like a link');
    try{await uploadAll({link:urls.join('\n')},gotId);refreshGot();toast('Link added');$('gottext').value='';$('gotbox').hidden=true}catch(e){oops(e)}return}
  if(await addGotText(v)){$('gottext').value='';$('gotbox').hidden=true}});
$('gotadd').addEventListener('change',async e=>{const files=[...e.target.files];e.target.value='';if(!files.length)return;
  try{await uploadAll({files},gotId);refreshGot()}catch(err){oops(err)}});

/* add dialog */
let addFor=null;
const openAdd=dish=>{addFor=dish||null;$('addok').style.display='none';
  $('addh').textContent=dish?'Add a new version':'Add a recipe';
  $('addfor').hidden=!dish;$('addgen').hidden=!!dish;
  if(dish)$('addfor').innerHTML=`Everything you add here becomes a new version of <b>${esc(dish.title)}</b>. Each YouTube or Instagram link is its own version; voice notes, photos and messages together make one.`;
  $('addform').querySelector('[type=submit]').textContent=dish?'Add version':'Add recipe';
  $('adddlg').showModal()};
$('addbtn').addEventListener('click',()=>openAdd(null));
$('fab').addEventListener('click',()=>$('addbtn').click());
$('addclose').addEventListener('click',()=>$('adddlg').close());
$('addhow').addEventListener('click',()=>$('adddlg').close());
$('addform').addEventListener('submit',async e=>{e.preventDefault();
  const files=[...$('afile').files],link=$('alink').value.trim(),text=$('atext').value.trim();
  if(!files.length&&!link&&!text){$('alink').focus();return}
  const btn=$('addform').querySelector('[type=submit]');btn.disabled=true;btn.textContent='Uploading…';
  try{const bid=await uploadAll({files,link,text},addFor?null:store.get('rb-open-batch',null),addFor?.id||null);$('addform').reset();$('adddlg').close();location.hash='got/'+bid}
  catch(err){oops(err)}finally{btn.disabled=false;btn.textContent=addFor?'Add version':'Add recipe'}});

/* =================================================================== account, notifications, Shortcut */
const pushSupported=()=>'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
const b64u=s=>{const p='='.repeat((4-s.length%4)%4),b=atob((s+p).replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(b,c=>c.charCodeAt(0))};
async function enablePush(){
  if(!pushSupported())return toast('Notifications need the app installed on your home screen.');
  const {key}=await api('push/key');if(!key)return toast('Notifications are not set up on the server yet.');
  if(await Notification.requestPermission()!=='granted')return toast('Notifications are blocked for this site.');
  const reg=await navigator.serviceWorker.ready;
  const sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64u(key)});
  await api('push/subscribe',{body:{sub:sub.toJSON()}});toast('Notifications on. You’ll get a ping when a recipe is ready.');renderWho()}
const pushOffer=()=>{$('gotpush').hidden=!(pushSupported()&&Notification.permission==='default')};
$('gotpush').addEventListener('click',()=>enablePush().catch(oops).finally(pushOffer));
const renderWho=()=>{$('whobtn').innerHTML=`${av(ST.me.name)}${esc(ST.me.name)}`;
  $('whoname').innerHTML=`${av(ST.me.name)}<b>${esc(ST.me.name)}</b>`;
  $('whopush').hidden=!(pushSupported()&&Notification.permission!=='granted')};
$('whobtn').addEventListener('click',()=>{renderWho();$('whodlg').showModal()});
$('whopush').addEventListener('click',()=>enablePush().catch(oops));
$('whotest').addEventListener('click',async()=>{try{const r=await api('push/test',{body:{}});
  toast(r.ok?`Sent to ${r.sent} device${r.sent>1?'s':''}. It should pop up in a few seconds.`:(r.reason||`Couldn't send: ${(r.errors||[])[0]||'unknown error'}`))}catch(e){oops(e)}});
$('whoclose').addEventListener('click',()=>$('whodlg').close());
$('whoshort').addEventListener('click',async()=>{try{const r=await api('me/shortcut');$('shkey').value=r.token;$('shurl').value=r.share_url;$('whodlg').close();$('shdlg').showModal()}catch(e){oops(e)}});
$('shclose').addEventListener('click',()=>$('shdlg').close());
document.querySelectorAll('[data-copy]').forEach(b=>b.addEventListener('click',async()=>{try{await navigator.clipboard.writeText($(b.dataset.copy).value);toast('Copied')}catch(e){$(b.dataset.copy).select()}}));
const DEMO_STEPS=[['Wash 1 kg chicken well and drain.','1 kg chicken achhi tarah dho ke paani nikaal dein.',[[1,0]]],['Heat ½ cup oil or ghee on high heat.','Aadha cup tel ya ghee tez aanch pe garam karein.',[[1,14]]],['Add the chicken and fry until it turns white.','Chicken daal ke bhunein jab tak rang safaid na ho jaye.',[[1,42]]],['Stir in the garlic-ginger paste.','Lehsan adrak paste daal ke bhunein.',[[1,61]]],['Add 4–5 chopped tomatoes and cover.','4–5 tamatar kaat ke daal dein aur dhak dein.',[[1,88]]]];
/* ---------- how adding works: phone walkthrough ---------- */
const VN=`<div class="vn"><svg viewBox="0 0 24 24" width="22" height="22" fill="#54656f"><path d="M8 5v14l11-7z"/></svg><div class="w"></div><div class="d"></div></div><small>2:14 · 18:02</small>`;
const chatTop=ios=>`<div class="sbar"><span>18:02</span><span>5G ▮▮▮</span></div><div class="wah ${ios?'ios':''}"><i>A</i><div><b>Ammi</b><small>online</small></div></div>`;
const chat=(ios,vnCls='',extra='')=>`${chatTop(ios)}<div class="cbody"><div class="b">Beta karahi aise banao 👇<small>18:01</small></div><div class="b ${vnCls}" data-hot="1">${VN}</div><div class="b r">Shukriya Ammi ❤️<small>18:03</small></div></div>${extra}`;
const selTop=`<div class="sbar" style="background:#008069;color:#fff"><span>18:02</span><span>5G ▮▮▮</span></div><div class="wah"><span style="font-size:20px">←</span><b>1</b><div class="tools"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><path d="M12 3l2.6 5.6 6 .6-4.5 4 1.3 6L12 16l-5.4 3.2 1.3-6-4.5-4 6-.6z"/></svg><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13"/></svg><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><path d="M14 5l7 7-7 7M21 12H8a5 5 0 0 0-5 5"/></svg><span class="hot" data-hot="1" style="display:inline-flex"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/></svg></span></div></div>`;
const gotItem=(ic,t,sub)=>`<div class="card"><i>${ic}</i><div><b>${t}</b><br><span style="font-size:13px;color:#6d6457">${sub}</span></div></div>`;
const gotScreen=(items,final)=>`<div class="got"><div class="gh"><b>Got it, Mohsin</b><span>${final?'Chicken Karahi · '+items.length+' items collected':'Collecting for a new dish…'}</span></div><div class="gb">
  ${items.join('')}
  <div><div class="prog2"><i></i></div><span style="font-size:13px;color:#6d6457">${final?'Listening and translating. You can close this, we\'ll ping you.':'Got more for this dish? Go back and share it in the next 2 minutes, it lands here.'}</span></div>
  ${final?'<div><label>Photo of the dish (optional)</label><div style="display:grid;grid-template-columns:64px minmax(0,1fr);gap:10px;align-items:center;margin-top:4px"><div style="width:64px;height:64px;border-radius:12px;border:2px dashed #d9c9a8;display:grid;place-items:center;font-size:24px;background:#fff">📷</div><span style="font-size:13px;color:#6d6457">Take or pick a photo. No photo? A frame from a video you shared is used, or you can add one later.</span></div></div><div><label>Whose recipe is it? (optional)</label><div class="pills"><span class="on">Ammi</span><span>Nani</span><span>Khala</span><span>+ Someone else</span></div></div>':''}
  </div>${final?'<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:0 16px 22px"><div class="done" style="margin:0;background:#fff;color:#1f1a14;border:1.5px solid #ece3d3">New dish</div><div class="done hot" data-hot="1" style="margin:0">Done</div></div>':'<div class="done hot" data-hot="1">← Back to WhatsApp</div>'}</div>`;
const G1=gotItem('🎙️','Voice note 1 · 2:14','From WhatsApp');
const G2=gotItem('🎙️','Voice note 2 · 0:48','From WhatsApp');
const G3=gotItem('💬','3 messages','"1 kg chicken lena" · "tamatar 4-5" · "dahi bilkul nahi!!"');
const chat2=(ios)=>`${chatTop(ios)}<div class="cbody" style="gap:6px"><div class="b">${VN}</div><div class="b sel">${VN.replace('2:14','0:48')}</div><div class="b sel">1 kg chicken lena<small>18:04</small></div><div class="b sel">tamatar 4-5<small>18:04</small></div><div class="b sel">aur dahi bilkul nahi!!<small>18:05</small></div></div><div class="whint hot" data-hot="1" style="bottom:18px">${ios?'Forward → tick the rest → Share':'Select the rest → Share'} → Recipe Box</div>`;
const notif=`<div class="notif hot" data-hot="1"><i>R</i><div><b>Chicken Karahi is ready</b> <small>· now</small><br><span>Mohsin's version, Ammi wali · 3 sources · 9 steps · 2 amounts "andaze se". Wahaj also has a version.</span></div></div>`;
const miniRecipe=`<div class="mini"><div class="mh"><b>Chicken Karahi</b><span>Mohsin's version · Ammi wali</span></div><div class="ms">
  ${DEMO_STEPS.map((s,i)=>`<div class="st"><b>${i+1}</b><div>${esc(s[0])}<em>${esc(s[1])}</em><span class="ch">🎙️ Voice note ${mmss(s[2][0][1])}</span></div></div>`).join('')}
  </div><a class="openfull" href="#home">Back to your recipes</a></div>`;
const iosApp=(on)=>`<span${on?' class="hot" data-hot="1" style="background:#e5e5ea"':''}>`;
const W={
 android:[
  ['Long-press the voice note','In the chat with Ammi, press and hold the voice note until it turns green.',()=>chat(0,'hot','<div class="whint">Long-press the voice note</div>')],
  ['Tap Share','The share icon is in the green bar at the top.',()=>selTop+`<div class="cbody"><div class="b">Beta karahi aise banao 👇<small>18:01</small></div><div class="b sel">${VN}</div><div class="b r">Shukriya Ammi ❤️<small>18:03</small></div></div><div class="whint">Tap Share</div>`],
  ['Pick Recipe Box','It sits in the share sheet next to your other apps. Android puts the ones you use most at the front.',()=>chat(0,'sel','<div class="dim"></div><div class="sheet"><div class="grab"></div><h4>Share voice message</h4><div class="apps"><span><i style="background:#4a7bd8">F</i>Files</span><span><i style="background:#d85a4a">E</i>Email</span><span class="hot" data-hot="1"><i style="background:#f4b400;color:#1f1a14">R</i>Recipe Box</span><span><i style="background:#5aa36e">N</i>Notes</span><span><i style="background:#8a5ad8">M</i>Messages</span><span><i style="background:#d8a34a">D</i>Drive</span><span><i style="background:#4ab2d8">B</i>Bluetooth</span><span><i style="background:#999">…</i>More</span></div></div>')],
  ['Recipe Box says "Got it"','Nothing to fill in. It starts collecting for a new dish.',()=>gotScreen([G1])],
  ['Share the rest','Ammi sent a second voice note and some texts. Select them and share again (or one at a time if WhatsApp only allows that).',()=>chat2(0)],
  ['Everything lands in one dish','Voice notes and messages from the last 2 minutes are collected together. Tap Done, or New dish if it\'s something else.',()=>gotScreen([G1,G2,G3],1)],
  ['Get a ping when it\'s ready','About 30 seconds later a notification arrives, wherever you are.',()=>chat(0,'')+notif],
  ['Cook from it','Tap the notification to open the finished recipe, in English and Roman Urdu.',()=>miniRecipe]
 ],
 ios:[
  ['Long-press the voice note','In the chat with Ammi, press and hold the voice note.',()=>chat(1,'hot','<div class="whint">Long-press the voice note</div>')],
  ['Tap Forward','In the menu that pops up.',()=>chat(1,'','<div class="dim"></div><div class="ctx"><div>Reply</div><div class="hot" data-hot="1" style="background:#fff8e1"><b>Forward</b><span>↪</span></div><div>Star</div><div>Copy</div><div>Info</div><div style="color:#d33">Delete</div></div><div class="whint">Tap Forward</div>')],
  ['Tap the Share icon','Bottom-right corner, the square with an arrow. (Not the forward arrow.)',()=>chat(1,'sel','<div style="position:absolute;left:0;right:0;bottom:0;background:#f6f6f6;border-top:1px solid #ddd;padding:12px 18px 26px;display:flex;justify-content:space-between;align-items:center"><span style="color:#d33">🗑</span><span>1 selected</span><span class="hot" data-hot="1" style="display:inline-flex"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#007aff" stroke-width="2"><path d="M12 3v12M7 8l5-5 5 5M5 12v8h14v-8"/></svg></span></div><div class="whint" style="bottom:80px">Tap Share</div>')],
  ['Pick Recipe Box','Scroll down the share sheet: Recipe Box is a Shortcut you add once.',()=>chat(1,'sel','<div class="dim"></div><div class="sheet ios"><div class="grab"></div><h4>Voice message · 2:14</h4><div class="apps"><span><i style="background:#4ab2d8">A</i>AirDrop</span><span><i style="background:#5ac85a">M</i>Messages</span><span><i style="background:#4a7bd8">E</i>Mail</span><span><i style="background:#d8a34a">N</i>Notes</span></div><div class="acts"><div>Copy <span>⧉</span></div><div>Save to Files <span>🗂</span></div><div class="hot" data-hot="1"><b>Recipe Box</b><em>R</em></div></div></div>')],
  ['Recipe Box says "Got it"','The Shortcut uploads it and opens this page. It starts collecting for a new dish.',()=>gotScreen([G1])],
  ['Share the rest','Long-press → Forward, tick the second voice note and the texts, then Share → Recipe Box.',()=>chat2(1)],
  ['Everything lands in one dish','Voice notes and messages from the last 2 minutes are collected together. Tap Done, or New dish if it\'s something else.',()=>gotScreen([G1,G2,G3],1)],
  ['Get a ping when it\'s ready','About 30 seconds later a notification arrives (iPhone needs the site added to the Home Screen for this).',()=>chat(1,'')+notif],
  ['Cook from it','Tap the notification to open the finished recipe, in English and Roman Urdu.',()=>miniRecipe]
 ]
};
const SETUP={
 android:`<h3>One-time setup on Android</h3><p>Open the Recipe Box site in Chrome, tap <b>⋮ → Add to Home screen</b>. That's what makes it appear in the share sheet.</p>`,
 ios:`<h3>One-time setup on iPhone</h3><p>Build the Recipe Box Shortcut once (Menu → Set up sharing shows how). Then add the site to your Home Screen so it can send notifications.</p>`
};
let plat=store.get('rb-plat','android');if(!W[plat])plat='android';let ws=0;
const WDUR=3200,reducedMotion=matchMedia('(prefers-reduced-motion:reduce)').matches;
let wauto=!reducedMotion,wtimer=null;
const wschedule=()=>{clearTimeout(wtimer);if(!wauto||$('v-how').hidden)return;
  const last=ws===W[plat].length-1;wtimer=setTimeout(()=>wgo(ws+1),last?WDUR+1500:WDUR)};
const drawWalk=()=>{const steps=W[plat];
  $('scr').innerHTML=steps[ws][2]();
  $('sto').innerHTML=steps.map((_,i)=>`<i data-i="${i}" class="${i<ws?'done':i===ws?'now':''}"><b></b></i>`).join('');
  $('sto').style.setProperty('--dur',(ws===steps.length-1?WDUR+1500:WDUR)+'ms');
  $('sto').classList.toggle('paused',!wauto);
  $('capn').textContent=`Step ${ws+1} of ${steps.length}`;$('capt').textContent=steps[ws][0];$('capd').textContent=steps[ws][1];
  $('wplay').innerHTML=wauto?'<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>Pause':'<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>Play';
  $('wplay').setAttribute('aria-label',wauto?'Pause the walkthrough':'Play the walkthrough');
  $('setup').innerHTML=SETUP[plat]+`<div class="also"><span>Works the same from YouTube</span><span>Instagram</span><span>TikTok</span><span>Gallery photos</span><span>Any website</span></div>`;
  document.querySelectorAll('.plat button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.p===plat));
  wschedule()};
const wgo=i=>{const n=W[plat].length;ws=(i+n)%n;drawWalk()};
$('wnext').addEventListener('click',()=>wgo(ws+1));
$('wprev').addEventListener('click',()=>wgo(ws-1));
$('wplay').addEventListener('click',()=>{wauto=!wauto;drawWalk()});
$('sto').addEventListener('click',e=>{const t=e.target.closest('[data-i]');if(t)wgo(+t.dataset.i)});
document.querySelectorAll('.plat button').forEach(b=>b.addEventListener('click',()=>{plat=b.dataset.p;store.set('rb-plat',plat);ws=0;drawWalk()}));
$('scr').addEventListener('click',e=>{const h=e.target.closest('[data-hot],.hot');if(!h||e.target.closest('a'))return;wgo(ws+1)});

/* =================================================================== routing */
let lastView=null;
const showView=v=>{
  [['home','v-home'],['recipe','recipe'],['how','v-how'],['got','v-got'],['login','v-login']].forEach(([k,id])=>$(id).hidden=k!==v);
  const b=document.body.classList;b.toggle('rv',v==='recipe');b.toggle('hm',v==='home');b.toggle('hw',v==='how');b.toggle('gv',v==='got'||v==='login');
  if(v!=='how')clearTimeout(wtimer);if(v!=='got'){clearTimeout(gotTimer);gotAud.pause();gotPlaying=null}
  if(v!=='recipe'){aud.pause();$('player').hidden=true}
  if(lastView!==v&&v==='recipe')D=null;lastView=v};
const route=async()=>{const h=decodeURIComponent(location.hash.slice(1))||'home';
  if(h==='how'){ws=0;showView('how');drawWalk();scrollTo(0,0);return}
  try{if(!ST)await loadState()}catch(e){if(e instanceof AuthError){showView('login');return}return oops(e)}
  renderWho();
  if(h==='login'){location.replace('#home');return}
  if(h.startsWith('r/')){const[,slug,vid]=h.split('/');const same=lastView==='recipe'&&D?.dish.slug===slug;if(lastView!=='recipe')await loadState().catch(()=>{});showView('recipe');await openRecipe(slug,+vid);if(!same)scrollTo(0,0)}
  else if(h.startsWith('got')){showView('got');scrollTo(0,0);openGot(+h.split('/')[1]||null)}
  else{showView('home');renderFilters();renderGrid();loadState().then(()=>{renderFilters();renderGrid()}).catch(oops)}};
addEventListener('hashchange',route);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&lastView==='home')loadState().then(()=>{renderFilters();renderGrid()}).catch(()=>{})});
if('serviceWorker' in navigator){navigator.serviceWorker.register('/sw.js').catch(()=>{});
  navigator.serviceWorker.addEventListener('message',e=>{if(e.data?.type==='navigate')location.hash=e.data.hash})}
route();
}
