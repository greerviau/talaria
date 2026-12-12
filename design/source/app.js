const main=document.querySelector('main'),word='WORD'
const logo=(s=28,full=false,c='var(--accent)',path='MAINMARK')=>`<svg aria-hidden="true" width="${s*(full?3.75:1)}" height="${s}" viewBox="0 0 ${full?240:64} 64"><path fill="${c}" fill-rule="evenodd" d="${path}"/>${full?'<path fill="var(--ink)" fill-rule="evenodd" transform="translate(72 7)" d="'+word+'"/>':''}</svg>`
const paths={
search:'M17 17l5 5 M19 11a8 8 0 1 1-16 0a8 8 0 1 1 16 0',
reply:'M9 5L2 12l7 7M3 12h10q8 0 8 8',
approve:'M12 2l9 4v5q0 7-9 11-9-4-9-11V6zM12 8v4m0 4v.1',
question:'M6 19l-4 3V7q0-4 4-4h12q4 0 4 4v8q0 4-4 4zM9.5 8q.4-2 2.5-2 3 0 2.5 3-.2 1-2.5 2v1m0 3v.1',
failed:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 7v6m0 4v.1',
cron:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
working:'M12 2a10 10 0 1 1-10 10M3 7l.4-.6M7 3l.6-.3',
done:'M4 12l5 5L20 6',back:'M21 12H3m8-8-8 8 8 8',more:'M5 12h.3m6.6 0h.3m6.6 0h.3',
attach:'M20 10L10 20a5.6 5.6 0 1 1-8-8l9-9a4 4 0 0 1 6 6l-9 9a2.1 2.1 0 0 1-3-3l9-9',
send:'M12 21V3m-8 8 8-8 8 8',file:'M5 2h9l5 5v15H5zM13 2v6h6M9 13h6m-6 4h4',close:'M5 5l14 14M19 5L5 19',stop:'M6 6h12v12H6z',lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3',camera:'M2 7h5l2-3h6l2 3h5v13H2zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',copy:'M8 8h13v13H8zM4 16H3V3h13v1',share:'M4 14v7h16v-7M12 16V2m-5 5 5-5 5 5'}
const icon=(k,s=22)=>`<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="${k==='more'?3:1.9}" stroke-linecap="round" stroke-linejoin="round" fill="${k==='stop'?'currentColor':'none'}"><path d="${paths[k]}"/></svg>`
const btn=(k,l,a,cl='',show=false)=>`<button class="${cl}" aria-label="${l}" onclick="${a}">${k?icon(k,show?18:22):''}${show?l:''}</button>`
const signal='<svg width="64" height="18" viewBox="0 0 64 18" fill="currentColor" aria-hidden="true"><path d="M0 5Q9-2 18 5L9 16ZM20 16L34 2V16ZM45 4h16v11H45zM62 7h2v5h-2z"/></svg>'
const status=`<div class="status"><span>9:41</span>${signal}</div>`,gesture='<div class="gesture"></div>'
const labels={reply:'Reply',approve:'Approval needed',question:'Question',failed:'Run failed',cron:'Scheduled',working:'Working',done:'Done'}
let data=[
['reply','Backup storage','Backups grew by 84 GB this week.','9:40',1],
['approve','Container cleanup','Delete 12 unused images to free 18 GB?','9:32',1],
['question','Photo sync','Include raw files or just JPEGs?','9:18',1],
['failed','Restore test','The backup drive disconnected.','8:54',0],
['cron','Morning report','All 6 services are up. Backup finished at 3:12.','8:00',0],
['working','Slow disk checks','Reading the disk activity log.','9:39',0],
['working','Media index','Checking for duplicate video files.','9:34',0],
['done','Backup retention','Kept 7 daily snapshots and 4 weekly ones.','Yesterday',0],
['done','Fan curve','The drives now stay below 40 degrees.','Yesterday',0],
['done','Power outage','The battery backup lasted 43 minutes.','Dec 9',0],
['done','Library scan','I indexed 326 new tracks.','Dec 8',0],
['done','Offsite copy','The encrypted backup passed verification.','Dec 6',0]]
let section='Inbox',opened=page.startsWith('desktop')?0:-1,query='backup',searching=false
const state=d=>({working:'Working',done:'Done'}[d[0]]||'Inbox')
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
function rows(view,find=false){
let html=''
data.forEach((d,i)=>{
if(!d||(!find&&state(d)!==view))return
let [k,t,b,time,u]=d
if(find&&!((t+' '+b).toLowerCase().includes(query.toLowerCase())))return
let hit=s=>find&&query?esc(s).replace(new RegExp(esc(query).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'ig'),m=>'<mark>'+m+'</mark>'):esc(s)
html+=`<button onclick="openChat(${i})" class="row ${k} ${u?'unread':''} ${opened===i?'selected':''}"><span class="meta"><span class="reason">${icon(k,17)}${find?state(d):labels[k]}</span><time>${time}</time>${u?'<span class="dot" role="img" aria-label="Unread"></span>':''}</span><strong>${hit(t)}</strong><span class="snippet">${hit(b)}</span></button>`})
return html||`<p class="empty">${find?'No matches. Try another word.':{Inbox:'No conversations need you. Start one below.',Done:'Mark a conversation Done to keep it here.',Working:'Nothing running. Send a message to start a conversation.'}[view]}</p>`
}
function composer(reply=false,running=false,draft=''){
let id='input'+(reply?'reply':section)+Math.random().toString().slice(2,8)
return `<form class="foot" onsubmit="send(event,${reply})"><div class="tools"><label for="${id}">${reply?'Reply to Hermes':'New conversation'}</label>${running?btn('stop','Stop','event.preventDefault();stopRun()','outline',true):''}</div><div class="bar">${btn('attach','Attach file','event.preventDefault();this.nextElementSibling.click()')}<input hidden type="file" onchange="this.nextElementSibling.value=this.files[0].name"><input id="${id}" type="text" autocomplete="off" required value="${draft}">${btn('send','Send message','','primary')}</div></form>`
}
function list(view){return `<h1 class="sr">${view}</h1><div class="top">${logo(32,true)}${btn('search','Search conversations','searching=true;draw()')}</div><nav class="tabs" aria-label="${view} navigation">${['Inbox','Working','Done'].map(v=>`<button class="${view===v?'active':''}" aria-pressed="${view===v}" onclick="go('${v}')">${v}${v==='Done'?'':'<span class="count">'+data.filter(d=>d&&state(d)===v).length+'</span>'}</button>`).join('')}</nav><div class="scroll">${rows(view)}</div>${composer(false,false,view==='Inbox'?'Check the overnight logs':'')}`}
function search(){return `<h1 class="sr">Search</h1><div class="search"><div class="flex">${btn('back','Back','searching=false;draw()')}<label for="q">Search all conversations</label></div><div class="bar">${icon('search')}<input type="search" id="q" autocomplete="off" value="${esc(query)}" oninput="query=this.value;document.querySelector('.results').innerHTML=rows('',true)"></div></div><div class="scroll results">${rows('',true)}</div>`}
const hermes={name:'Hermes',photo:'data:image/svg+xml;base64,PORTRAIT'}
const avatar=agent=>`<span class="avatar" aria-hidden="true">${esc(Array.from(agent.name.trim())[0].toUpperCase())}${agent.photo?'<img alt="" src="'+esc(agent.photo)+'" onerror="this.remove()">':''}</span>`
const you=(s,t)=>`<div class="you">${s}<time>${t}</time></div>`,by=t=>`<div class="by">${avatar(hermes)}${hermes.name} <time>${t}</time></div>`
const choices=(items,cl='')=>`<div class="flex choice">${items.map((s,i)=>btn('',s,"answer('"+s+"')",i?'outline':cl||'outline',true)).join('')}</div>`
const ask=`<div class="question prompt"><div class="reason">${icon('question',19)}Question</div><p>What should I do with the build cache?</p>${choices(['Keep it','Clear it'])}</div>`
function chat(i,wide=false){
let d=data[i],run=d[0]==='working',done=d[0]==='done',waiting=d[0]==='approve'||d[0]==='question'
let body=by(d[3])+'<p>'+esc(d[2])+'</p>'
if(i===5)body=you('Why does the disk check slow down photo imports?<div class="file">'+icon('file')+'disk-activity.log<span>42 KB</span></div>','9:38')+by('9:39')+`<p>The disk check and photo import both start at <b>02:00</b>. They compete for the same drive.</p><h2>Move the check to 04:30</h2><p>The last import finished by 03:10. This timer gives it another 80 minutes.</p><pre><span>[Timer]</span>
OnCalendar=*-*-* 04:30:00
Persistent=true</pre><p>I'll check the last seven imports to see if any ran past<span class="cursor"></span></p>`
if(i===1)body=you('Free up space on the container drive. Leave the volumes alone.','9:31')+by('9:32')+`<p>I found 12 images that no container uses. Removing them would free 18 GB.</p><div class="approve prompt"><div class="reason">${icon('approve',20)}Approval needed</div><p>Delete all unused images? This command skips the confirmation prompt.</p><pre>docker image prune -a -f</pre><div class="flex choice three">${btn('','Approve',"answer('Approve')",'primary',true)+btn('','Deny',"answer('Deny')",'outline',true)+btn('','More',"this.parentElement.nextElementSibling.hidden=!this.parentElement.nextElementSibling.hidden",'outline',true)}</div><div hidden>${choices(['Approve for session','Always approve'])}</div></div>${ask}`
if(i===2)body+=choices(['Include raw','JPEGs only'])
if(i===0)body=you('Why did backup storage jump this week?','9:37')+by('9:40')+`<p>Backups grew by <b>84 GB</b> this week. Most of it came from the photo library. The new importer saves a second copy of each raw file.</p><h2>Storage by source</h2><table><thead><tr><th>Source</th><th>Last week</th><th>This week</th><th>Change</th></tr></thead><tbody>${[['Photos',312,384,72],['Files',126,135,9],['Databases',42,45,3]].map(a=>'<tr>'+a.map((s,j)=>'<td>'+(j===3?'+':'')+s+(j?' GB':'')+'</td>').join('')+'</tr>').join('')}</tbody></table><p>The originals are already in the backup. Excluding the importer cache would save <b>72 GB</b> on the next run.</p><p>Should I check the cache for unique files first?</p>`
if(d[5])body=d[5]
return `<header class="heading">${wide?'':btn('back','Back','opened=-1;draw()')}<h1>${esc(d[1])}</h1>${run||waiting?'':btn(done?'reply':'done',done?'Reopen':'Done','finish()','finish',true)}${btn('more','Conversation actions','this.nextElementSibling.hidden=!this.nextElementSibling.hidden')}<div class="menu" hidden>${btn('','Rename','renameChat()','',true)+btn('','Delete','removeChat()','',true)}</div></header><div tabindex="0" class="scroll chat"><div class="transcript">${body}</div></div>${composer(true,run||waiting)}`
}
const phone=(s,name='Talaria')=>`<section aria-label="${name}" class="screen">${status+s+gesture}</section>`
function draw(){
let desktop=page.startsWith('desktop')&&innerWidth>=880
let left=searching?search():list(section)
main.innerHTML=desktop?`<div class="desk"><aside class="side"><div class="mac"><i></i><i></i><i></i></div>${left}</aside><section class="detail">${opened<0?'<p class="empty">Open a conversation to read it here.</p>':chat(opened,true)}</section></div>`:phone(opened<0?left:chat(opened))
}
function go(v){section=v;opened=-1;searching=false;draw()}
function openChat(i){data[i][4]=0;opened=i;draw()}
function finish(){data[opened][0]=data[opened][0]==='done'?'reply':'done';go(section)}
function renameChat(){let n=prompt('Conversation title',data[opened][1]);if(n)data[opened][1]=n;draw()}
function removeChat(){if(confirm('Delete conversation?')){data[opened]=null;go(section)}}
function answer(s){let d=data[opened];d[5]=you(esc(s),'9:41')+by('9:41')+'Working...';d[0]='working';d[2]=s;draw()}
function stopRun(){let d=data[opened];d[0]='reply';d[2]='Stopped';d[5]=by('9:41')+'Stopped';draw()}
function send(e,r){e.preventDefault();let s=e.target.querySelector('[type=text]').value;if(r)return answer(s);data.unshift(['working',s,'Working...','9:41',0]);go('Inbox');document.querySelector('input[type=text]').value=''}
function system(){
return `<div class="pair"><section class="screen lock" aria-label="Lock screen"><div class="status">5G ${signal}</div>${icon('lock',26)}<div class="clock">9:41</div>Saturday, December 12<button class="notice" onclick="openChat(0)"><span class="meta">${logo(24,false,'currentColor')}Talaria &middot; now</span><b>Backup storage</b>Backups grew by 84 GB this week.</button><div class="bottom">${icon('camera',24)}</div>${gesture}</section><section class="screen share" aria-label="Android share sheet">${status}<div class="heading">${icon('back')}<h1>Files</h1>${icon('more')}</div><div class="doc">${icon('file',56)}disk-activity.log</div><div class="sheet"><div class="handle"></div><h2>Share file</h2><div class="file">${icon('file',24)}disk-activity.log<span>42 KB</span></div><div class="targets">${[['Talaria','New chat'],['Files','Save a copy'],['Notes','New note']].map(([name,action],i)=>`<button onclick="${i?'':'shareFile()'}"><span>${i?icon(i===1?'file':'copy',26):logo(32,false,'#edfff7')}</span>${name}<small>${action}</small></button>`).join('')}</div>${btn('','Cancel','go("Inbox")'.replaceAll('"',"'"),'outline',true)}${gesture}</div></section></div>`
}
function shareFile(){go('Inbox');document.querySelector('input[type=text]').value='disk-activity.log'}
function sheet(){return `<section class="proof light"><h1 class="sr">Talaria logo</h1><div class="marks"><div>${logo(112)}Mark</div><div>${logo(72,true)}Wordmark</div><div><span class="appicon">${logo(76,false,'#edfff7')}</span>Maskable icon</div><div><span class="badge">${logo(24,false,'#fff')}</span>Badge</div></div>${['light','dark'].map(theme=>`<div class="sizes ${theme}">${[16,24,48,192].map(n=>`<div>${logo(n)}${n} px</div>`).join('')}</div>`).join('')}</section>`}
function portraits(){
 return '<section class="portraits"><h1 class="sr">Agent avatars at 24 px</h1>'+['light','dark'].map(theme=>`<div class="${theme}">${[hermes,{name:hermes.name}].map(agent=>`<div><h2>${agent.photo?'Profile photo':'No photo'}</h2><div class="by">${avatar(agent)}Hermes <time>9:40</time></div></div>`).join('')}</div>`).join('')+'</section>'
}
if(opened===0)data[0][4]=0
if(page.startsWith('desktop'))window.matchMedia('(min-width:880px)').addEventListener('change',draw)
if(page==='logo-sheet')main.innerHTML=sheet()
else if(page==='agent-avatars')main.innerHTML=portraits()
else if(page==='phone-notification')main.innerHTML=system()
else if(page==='phone-working-done')main.innerHTML='<div class="pair">'+phone(list('Working'),'Working')+phone(list('Done'),'Done')+'</div>'
else if(page.startsWith('phone-conversation'))openChat(5)
else if(page==='phone-approval')openChat(1)
else{searching=page==='phone-search';draw()}
