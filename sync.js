(()=>{
const box=document.createElement('section');
$('#library').append(box);
const note=document.createElement('p');note.setAttribute('role','status');
const tell=t=>note.textContent=t;
if(!window.CFG?.url||!CFG.key){tell('Sync is off. Add your Supabase details to config.js.');box.append(note);return}
const sb=supabase.createClient(CFG.url,CFG.key);
let meta={t:{},dirty:{},up:{},sig:{}},user=null,running=null,again=false,timer;
try{meta=Object.assign(meta,JSON.parse(localStorage.getItem('sync')||'{}'))}catch(e){}
const keep=()=>{try{localStorage.setItem('sync',JSON.stringify(meta))}catch(e){}};
const sig=b=>JSON.stringify([b.ch,b.pos,b.size,b.marks]);
const hash=async s=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,'0')).join('');
const check=r=>{if(r.error)throw r.error;return r.data};

window.touched=(k,b)=>{
  if(b){const s=sig(b);if(meta.sig[k]===s&&!b.deleted)return;meta.sig[k]=s}
  meta.t[k]=Date.now();meta.dirty[k]=1;keep();
  clearTimeout(timer);timer=setTimeout(sync,3000);
};

async function seed(){
  for(const b of await req(store('books').getAll())){
    const k='b:'+b.id;if(!meta.t[k]){meta.t[k]=1;meta.dirty[k]=1;meta.sig[k]=sig(b)}
  }
  for(const n of await req(store('notes').getAllKeys())){
    const k='n:'+n;if(!meta.t[k]){meta.t[k]=1;meta.dirty[k]=1}
  }
  keep();
}
async function removeLocal(id){
  await req(store('books','readwrite').delete(id));
  await req(store('notes','readwrite').delete(IDBKeyRange.bound(id+':',id+':~')));
}
async function apply(k,v){
  const id=k.slice(2);
  if(k[0]==='n'){
    await req(store('notes','readwrite').put(v.strokes,id));
    if(book&&!$('#reader').hidden&&id===key()&&!live){strokes=v.strokes;history=[];draw()}
    return;
  }
  if(v.deleted){delete meta.up[id];return removeLocal(id)}
  let b=await req(store('books').get(id));
  if(!b){
    tell('Downloading '+v.title+'…');
    const file=check(await sb.storage.from('books').download(v.path));
    b={id,title:v.title,data:await file.arrayBuffer()};
  }
  Object.assign(b,{ch:v.ch,pos:v.pos,size:v.size,marks:v.marks});
  await req(store('books','readwrite').put(b));
  if(book&&book.id===id)Object.assign(book,{marks:v.marks});
  meta.sig[k]=sig(b);meta.up[id]=v.path;
}
async function pull(){
  const rows=[];
  for(let i=0;;i+=1000){
    const d=check(await sb.from('items').select('key,t').order('key').range(i,i+999));
    rows.push(...d);if(d.length<1000)break;
  }
  for(const r of rows){
    if(r.t<=(meta.t[r.key]||0))continue;
    const {value}=check(await sb.from('items').select('value').eq('key',r.key).single());
    await apply(r.key,value);
    meta.t[r.key]=r.t;delete meta.dirty[r.key];keep();
  }
}
async function push(){
  let failed=0;
  for(const k of Object.keys(meta.dirty)){
    try{
      const id=k.slice(2),t=meta.t[k];let value;
      if(k[0]==='n'){
        const s=await req(store('notes').get(id));
        if(s)value={strokes:s};
      }else{
        const b=await req(store('books').get(id));
        const path=meta.up[id]||user.id+'/'+await hash(id);
        if(b){
          if(!meta.up[id]){
            tell('Uploading '+b.title+'…');
            check(await sb.storage.from('books').upload(path,new Blob([b.data],{type:'application/epub+zip'}),{upsert:true}));
            meta.up[id]=path;keep();
          }
          value={title:b.title,ch:b.ch,pos:b.pos,size:b.size,marks:b.marks,path};
        }else{
          check(await sb.storage.from('books').remove([path]));
          delete meta.up[id];value={deleted:true};
        }
      }
      if(value)check(await sb.from('items').upsert({user_id:user.id,key:k,value,t}));
      if(meta.t[k]===t)delete meta.dirty[k];
      keep();
    }catch(e){console.error(e);failed++}
  }
  if(failed)throw Error(failed+' item(s) did not upload. Books over 50 MB are too large for the free plan.');
}
function sync(){
  if(!user||!db)return Promise.resolve();
  if(running){again=true;return running}
  running=(async()=>{
    try{
      tell('Syncing…');
      await seed();await pull();await push();
      tell('Synced at '+new Date().toLocaleTimeString());
    }catch(e){tell(navigator.onLine?'Sync problem: '+e.message:'Offline. Changes will sync later.')}
    if(!$('#library').hidden)await list();
    running=null;if(again){again=false;sync()}
  })();
  return running;
}
function ui(){
  box.textContent='';
  if(user){
    const a=document.createElement('button');a.textContent='Sync now';a.onclick=sync;
    const o=document.createElement('button');o.textContent='Sign out';o.onclick=()=>sb.auth.signOut();
    box.append(a,' ',o);
  }else{
    box.innerHTML='<input id="em" type="email" placeholder="Email" autocomplete="username"> <input id="pw" type="password" placeholder="Password" autocomplete="current-password"> <button id="in">Sign in to sync</button>';
    box.querySelector('#in').onclick=async()=>{
      const {error}=await sb.auth.signInWithPassword({email:box.querySelector('#em').value,password:box.querySelector('#pw').value});
      if(error)tell(error.message);
    };
  }
  box.append(note);
}
sb.auth.onAuthStateChange((_,s)=>{
  const was=user?.id;user=s?.user||null;ui();
  if(user&&user.id!==was)setTimeout(async()=>{while(!db)await new Promise(r=>setTimeout(r,100));sync()});
});
ui();
document.addEventListener('visibilitychange',sync);
addEventListener('online',sync);
})();
