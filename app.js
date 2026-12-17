/* LiveLens Studio. Inputs and outputs live in this page only. */
(function(){
'use strict';
const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s)),B=LiveBinary;
const native=window.LiveLensIO;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=n=>'<svg class="ico" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">'+(ICONS[n]||'')+'</svg>';
const txt=(s,v)=>$(s).textContent=v,html=(s,v)=>$(s).innerHTML=v,hide=(s,v=true)=>$(s).hidden=v;
const on=(s,f)=>$(s).onclick=f;
for(const el of $$('[data-i]'))el.outerHTML=icon(el.dataset.i);
const pad=n=>String(n).padStart(2,'0'),fixed=(n,d=3)=>+Number(n).toFixed(d);
const size=blob=>blob.size>1048576?(blob.size/1048576).toFixed(1)+' MB':Math.round(blob.size/1024)+' KB';
const stem=name=>name.replace(/\.[^.]+$/,'');
const norm=v=>String(v).toLowerCase().normalize('NFKD').replace(/[\s\-_·.,\/\u0300-\u036f]/g,'');
const matches=(q,...args)=>q.trim().split(/\s+/).every(word=>args.some(v=>norm(v).includes(norm(word))));
const seconds=s=>Math.floor((s||0)/60)+':'+pad(Math.floor((s||0)%60));
const shutter=s=>s>0?(s<1&&Math.abs(1/s-Math.round(1/s))<.001?'1/'+Math.round(1/s):String(fixed(s,8))):'';
const coord=(lat,lon)=>Number.isFinite(lat)&&Number.isFinite(lon)?Math.abs(fixed(lat,6))+'° '+(lat<0?'S':'N')+' · '+Math.abs(fixed(lon,6))+'° '+(lon<0?'W':'E'):'无定位';
const shotDate=v=>/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(v)&&Number.isFinite(Date.parse(v+'Z'))?v.length===16?v+':00':v:'';
const wait=()=>new Promise(r=>setTimeout(r,15));
const isTouch=()=>matchMedia('(pointer: coarse)').matches||innerWidth<=860;
let photos=[],pending=[],selected=0,inJob=false,abort=false,jobNumber=0,toastTimer,map,netController,sessionId=0,lastGeocode=0;
const blank={cfg:null},current=()=>photos[selected],conf=()=>current()?.cfg||blank.cfg;
const modal=$('#dialog'),body=$('#dlgBody'),video=$('#movie'),cover=$('#cover');
let tab='gear';
function flash(text,ms=3500){
  clearTimeout(toastTimer);txt('#toast',text);hide('#toast',false);toastTimer=setTimeout(()=>hide('#toast'),ms);
}
function teardown(){map?.remove();map=null;netController?.abort();netController=null;sessionId++;}
function close(){teardown();if(modal.open)modal.close();body.replaceChildren();}
function open(title,markup){
  teardown();txt('#dlgTitle',title);body.innerHTML=markup;body.scrollTop=0;
  if(!modal.open)modal.showModal();
}
on('#close',close);modal.addEventListener('cancel',e=>{e.preventDefault();close()});
modal.addEventListener('click',e=>{let r=modal.getBoundingClientRect();if(e.target===modal&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))close()});
function message(title,description){
  open(title,'<p class="explain">'+esc(description)+'</p><button id="ok" class="outline wide">知道了</button>');on('#ok',close);
}
function confirmDo(title,description,action,handler){
  open(title,'<p class="explain">'+esc(description)+'</p><div class="dialogbuttons"><button id="back" class="outline">取消</button><button id="ok" class="primary">'+esc(action)+'</button></div>');
  on('#back',close);on('#ok',()=>{close();handler()});
}
function status(s){txt('#busy span',s);if(abort)throw new Error('处理已取消');}
async function job(label,work){
  if(inJob)return;
  inJob=true;abort=false;const id=++jobNumber;
  const delay=setTimeout(()=>{if(inJob&&id===jobNumber)hide('#busy',false)},220);status(label);
  try{await work();}
  catch(err){message(abort?'已取消':'无法完成处理',err.message||String(err));}
  finally{inJob=false;clearTimeout(delay);hide('#busy');hide('#cancelJob',false);abort=false;}
}
on('#cancelJob',()=>{abort=true;txt('#busy span','正在停止…')});
function offsetFromMinutes(m){return (m<0?'-':'+')+pad(Math.floor(Math.abs(m)/60))+':'+pad(Math.abs(m)%60);}
function offsetZone(zone,d){
  try{
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d).map(x=>[x.type,x.value]));
    return offsetFromMinutes(Math.round((Date.UTC(+parts.year,+parts.month-1,+parts.day,+parts.hour%24,+parts.minute)-Math.floor(+d/60000)*60000)/60000));
  }catch(_){return offsetFromMinutes(-d.getTimezoneOffset());}
}
const defaultOffset=()=>offsetFromMinutes(-new Date().getTimezoneOffset());
function zonedStamp(date,zone){
  const sign=zone[0]==='-'?-1:1,mins=Number(zone.slice(1,3))*60+Number(zone.slice(-2));
  return new Date(date.getTime()+sign*mins*60000).toISOString().slice(0,19);
}
function syncZone(c){
  if(!c.region)return;
  if(c.time==='now'||!shotDate(c.date)){c.zone=offsetZone(c.region,new Date());return;}
  let off=offsetZone(c.region,new Date(c.date+'Z'));
  c.zone=offsetZone(c.region,new Date(c.date+off));
}
function fillProfile(c,k,n=0){
  const a=GEAR[k],l=a.lenses[n];
  Object.assign(c,{make:a.make,model:a.model,software:a.software,lensMake:a.lensMake,gear:k,lensIndex:n,custom:false,lens:l.lens,focal:l.focal,eq:l.eq,f:l.f,info:l.info.slice()});
}
function defaultConfig(m) {
  const date=shotDate(m.date),zone=/^[+-]\d{2}:\d{2}$/.test(m.zone)?m.zone:defaultOffset();
  const c={iso:m.iso||100,shutter:shutter(m.sec)||'1/250',ev:fixed(m.ev||0,2),flash:m.flash??16,wb:m.wb??0,clean:true,
    lat:Number.isFinite(m.lat)?fixed(m.lat,7):'',lon:Number.isFinite(m.lon)?fixed(m.lon,7):'',place:'',region:'',zone,
    time:date?'keep':'now',date:date||zonedStamp(new Date(),zone),vary:false,stagger:false,scene:''};
  const device=GEAR.findIndex(d=>norm(d.model)===norm(m.model||''));
  const lensIndex=device<0?-1:GEAR[device].lenses.findIndex(l=>l.eq===m.eq);
  fillProfile(c,Math.max(0,device),Math.max(0,lensIndex));
  if(m.model||m.lens){
    for(const key of ['model','make','software','lensMake','lens','focal','eq','f'])if(m[key])c[key]=m[key];
    if(Array.isArray(m.info)&&m.info.length===4)c.info=m.info.slice();
    if(device<0){
      c.custom=true;c.gear=-1;
      if(!m.lens)c.lens=m.model+' '+c.focal+'mm f/'+c.f;
      if(!m.lensMake)c.lensMake=m.make||'';
      if(!m.software)c.software='';
      if(!m.info)c.info=[c.focal,c.focal,c.f,c.f];
    }else if(lensIndex<0||m.lens&&m.lens!==GEAR[device].lenses[lensIndex]?.lens)c.custom=true;
  }
  return c;
}
const styleTheme=light=>{
  document.documentElement.classList.toggle('light',light);html('#theme',icon(light?'moon':'sun'));
  $('#theme').title=light?'切换暗色模式':'切换亮色模式';
  $('meta[name="theme-color"]').content=light?'#f4f4f5':'#101113';
};
try{styleTheme(localStorage.getItem('ll-theme')==='light')}catch(_){}
on('#theme',()=>{const v=!document.documentElement.classList.contains('light');styleTheme(v);try{localStorage.setItem('ll-theme',v?'light':'dark')}catch(_){}});
async function convert(file){
  if(/\.jpe?g$/i.test(file)||file.type==='image/jpeg')return file;
  if(!/\.(?:png|webp)$/i.test(file)&&!['image/webp','image/png'].includes(file.type))throw new Error('只支持 JPG、PNG、WebP 和 MOV。HEIC 请先转为 JPEG。');
  const url=URL.createObjectURL(file),img=new Image();
  try{
    img.src=url;await img.decode();
    const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
    const ctx=canvas.getContext('2d');if(!ctx)throw new Error('当前设备无法转换这张图片');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0);
    const out=await new Promise(res=>canvas.toBlob(res,'image/jpeg',.98));canvas.width=canvas.height=1;
    if(!out)throw new Error('图片过大，无法转为 JPEG');return out;
  }finally{URL.revokeObjectURL(url);}
}
async function readPhoto(file,demo=false,geo){
  const jpg=await convert(file),m=B.jpeg(await B.asBytes(jpg));
  delete m.segments;
  const url=jpg.url||URL.createObjectURL(jpg);
  try{
    const bitmap=new Image();bitmap.src=url;await bitmap.decode();
  }catch(_){if(!jpg.url)URL.revokeObjectURL(url);throw new Error('图片无法解码');}
  const cfg=defaultConfig(m);if(demo)cfg.place=PLACES[geo].name;
  return {name:stem(file.name),original:file.name,jpg,m,url,cfg,demo,initialPlace:cfg.place,marker:null,clip:null,converted:jpg!==file};
}
async function readClip(file,demo=false){
  const {id,seconds,still,metadata}=await B.movie(file);
  const url=file.url||URL.createObjectURL(file.slice(0,file.size,video.canPlayType('video/quicktime')?'video/quicktime':'video/mp4'));
  return {file,name:stem(file.name),url,id,seconds,still,metadata,demo};
}
function attach(p,c){
  p.clip=c;p.marker=null;
  if(!p.m.date&&c.metadata?.creationdate){
    const v=c.metadata.creationdate;
    if(shotDate(v.slice(0,19))){
      p.cfg.time='keep';p.cfg.date=v.slice(0,19);
      if(/[+-]\d\d:\d\d$/.test(v))p.cfg.zone=v.slice(-6);
    }
  }
}
function bindNames(){
  pending=pending.filter(c=>{
    const photo=photos.find(p=>!p.clip&&p.name.normalize().toLowerCase()===c.name.normalize().toLowerCase()&&!!p.demo===!!c.demo);
    if(photo)attach(photo,c);return !photo;
  });
}
function release(p){
 const mediaURL=p.file?.url||p.jpg?.url;
 if(mediaURL)native.release(mediaURL);
 if(p.url!==mediaURL)URL.revokeObjectURL(p.url);
 if(p.clip)release(p.clip);
}
function resetQueue(){
  video.pause();photos.forEach(release);pending.forEach(release);photos=[];pending=[];selected=0;
}
async function ingest(files,forcePair=false){
 if(!files.length)return;
 await job('正在读取本地文件',async()=>{
  const bad=[],pics=[],clips=[];let i=0;const target=current();
  try{
    for(const file of files){
      status('正在读取 '+(++i)+' / '+files.length);
      try{
        if(/\.mov$/i.test(file.name)||file.type==='video/quicktime')clips.push(await readClip(file));
        else if(forcePair)throw new Error('请选择 MOV 文件');
        else pics.push(await readPhoto(file));
      } catch(e){bad.push(file.name+' · '+e.message);}
    }
    status('正在匹配实况');
  }catch(e){pics.forEach(release);clips.forEach(release);throw e;}
  if(forcePair&&target&&clips.length){
    if(target.clip)release(target.clip);attach(target,clips.shift());
  }else if(pics.length||clips.length){
    if(photos.some(p=>p.demo))resetQueue();
    if(pics.length)selected=photos.length;
    photos.push(...pics);pending.push(...clips);bindNames();
  }
  draw();
  if(bad.length)message('部分文件未导入',bad.slice(0,5).join('。')+(bad.length>5?' 等 '+bad.length+' 个文件':''));
  else if(!forcePair&&pending.length&&current()&&!current().clip)pairDialog();
  else if(forcePair)flash('已绑定视频，导出时将统一两端配对编号');
  else flash(pics.length?'已载入 '+pics.length+' 张照片，当前共 '+photos.filter(p=>p.clip).length+' 组实况':pending.length?'视频已待配对，请继续选择照片':'已自动配对同名视频');
 });
}
function demoFile(name,b64,type){
  const chars=atob(b64),data=new Uint8Array(chars.length);
  for(let i=0;i<chars.length;i++)data[i]=chars.charCodeAt(i);
  return new File([data],name,{type});
}
async function samples(){
  if(!globalThis.DEMO||photos.length||pending.length)return;
  const entries=[];
  try{
    for(const d of DEMO){
      const p=await readPhoto(demoFile(d.name+'.JPG',d.jpg,'image/jpeg'),true,d.geo);
      if(d.mov)attach(p,await readClip(demoFile(d.name+'.MOV',d.mov,'video/quicktime'),true));
      entries.push(p);
    }
    if(photos.length||pending.length||inJob){entries.forEach(release);return;}
    photos=entries;selected=0;draw();
  }catch(_){entries.forEach(release);draw();}
}
function pickAlbum(){
 job('正在读取系统相册…',async()=>{
   hide('#cancelJob');
   const {items=[],errors=[]}=await native.pick();
   if(!items.length&&!errors.length)return;
   const loaded=[];
   for(const [i,item] of items.entries()){
     const {jpgUrl,jpgSize,movUrl,movSize,isLive,originalFormat}=item;
     const base=stem(item.name)||'IMG_'+(i+1);
     status('正在导入 '+(i+1)+' / '+items.length);
     try{
       const p=await readPhoto(native.source(jpgUrl,jpgSize,base+'.JPG','image/jpeg'));
       p.converted=!/^JPE?G$/i.test(originalFormat);
       if(isLive||movUrl){
         const clip=await readClip(native.source(movUrl,movSize,base+'.MOV','video/quicktime'));
         attach(p,clip);
       }
       loaded.push(p);
     }catch(e){
       if(jpgUrl)native.release(jpgUrl);
       if(movUrl)native.release(movUrl);
       errors.push(item.name+' · '+e.message);
     }
   }
   if(loaded.length){
     if(photos.some(p=>p.demo))resetQueue();
     selected=photos.length;
     photos.push(...loaded);
     draw();
   }
   if(errors.length)message('已导入 '+loaded.length+' 张，'+errors.length+' 张未导入',errors.slice(0,4).join('。'));
   else flash('已导入 '+loaded.length+' 张照片，其中 '+loaded.filter(p=>p.clip).length+' 张实况');
 });
}
const pickPhotos=native?pickAlbum:()=>$('#files').click();
if(native){
 document.documentElement.classList.add('native');
 hide('#fromFiles',false);
 on('#fromFiles',()=>$('#files').click());
 txt('#empty h2','从系统相册导入');
 txt('#empty p','可多选实况和普通照片，也可从文件导入 JPG 与 MOV。');
 html('#start',icon('plus')+'导入照片');
 txt('#empty small','实况照片 / HEIC / JPG');
}
for(const id of ['#import','#start'])on(id,pickPhotos);
on('#again',samples);
$('#files').onchange=e=>{const files=[...e.target.files];e.target.value='';ingest(files)};
$('#videoFile').onchange=e=>{const files=[...e.target.files];e.target.value='';if(files.length){close();ingest(files,true)}};
let dragDepth=0;
window.addEventListener('dragenter',e=>{if([...e.dataTransfer.types].includes('Files')&&!inJob&&!modal.open){e.preventDefault();dragDepth++;hide('#drop',false)}});
window.addEventListener('dragover',e=>e.preventDefault());
window.addEventListener('dragleave',()=>{if(--dragDepth<=0){dragDepth=0;hide('#drop')}});
window.addEventListener('drop',e=>{e.preventDefault();dragDepth=0;hide('#drop');if(!inJob&&!modal.open)ingest([...e.dataTransfer.files])});
on('#clear',()=>confirmDo('清空照片队列？','只移除本页的照片和编辑记录，设备上的原片会保留。','清空队列',()=>{resetQueue();draw()}));
function remove(i){
 const old=photos.splice(i,1)[0];release(old);
 if(i<selected||selected>=photos.length)selected=Math.max(0,selected-1);draw();
}

function pairState(p){
 if(!p.clip)return p.m.id?'缺少动态文件':'静态照片';
 const c=p.clip;
 if(!c.still)return '需补建定时轨';
 return p.m.id&&c.id&&p.m.id===c.id?'实况已配对':'需统一配对编号';
}
function pairDialog(){
 const p=current();
 if(!p){message('选择照片','请先导入一张照片，再绑定视频。');return;}
 open('实况配对','<div class="help"><h3>'+esc(p.original)+'</h3><p>'+esc(p.clip?p.clip.file.name+' · '+fixed(p.clip.seconds,2)+' 秒 · '+pairState(p):'为这张照片选择一段 MOV，文件名可以不同。')+'</p></div>'+
 (!p.clip?.still?'<p class="tip">缺少定时轨时会自动补建。默认用视频中点，可先在预览中拖到匹配画面，再在此标记。请使用与静态照片内容一致的短片。</p>':'<p class="tip">将保留原实况的定时轨和关键帧位置。</p>')+
 (p.clip&&!p.clip.still?'<button class="outline wide" id="mark">'+icon('focus')+'标记当前帧 · '+fixed(video.currentTime,2)+' 秒</button><p class="tip">当前标记 '+fixed(p.marker??p.clip.seconds/2,2)+' 秒</p>':'')+
 pending.map((c,i)=>'<button class="result" data-bind="'+i+'">'+icon('film')+'<span class="ell">'+esc(c.file.name)+'<small>'+fixed(c.seconds,2)+' 秒 · '+(c.still?'含实况轨':'将补建实况轨')+'</small></span>'+icon('link-2')+'</button>').join('')+
 '<button class="primary wide" id="pickClip">'+icon('folder-open')+(p.clip?'更换 MOV 文件':'选择 MOV 文件')+'</button>'+
 (p.clip?'<button id="detach" class="flat wide">'+icon('unlink-2')+'取消当前配对</button>':''));
 on('#pickClip',()=>$('#videoFile').click());
 if($('#detach'))on('#detach',()=>{pending.push(p.clip);p.clip=null;p.marker=null;close();draw()});
 if($('#mark'))on('#mark',()=>{p.marker=Math.min(p.clip.seconds,Math.max(0,video.currentTime));close();flash('已记录封面时间 '+fixed(p.marker,2)+' 秒')});
 for(const el of $$('[data-bind]'))el.onclick=()=>{const c=pending.splice(+el.dataset.bind,1)[0];if(p.clip)pending.push(p.clip);attach(p,c);close();draw()};
}
on('#pair',pairDialog);$('#pair').title='实况配对';$('#details').title='查看原片信息';
$('#details').setAttribute('aria-label','原片信息');$('#pair').setAttribute('aria-label','实况配对');
function originalInfo(){
 const p=current();if(!p)return;
 const {m,clip:c}=p;
 const rows=[['原片',p.original],['尺寸',m.width+' × '+m.height+' px · '+size(p.jpg)],['厂商 / 机型',[m.make,m.model].filter(Boolean).join(' · ')],['系统版本',m.software],['镜头',m.lens||'缺少镜头信息'],['物理 / 等效',m.focal?m.focal+' mm / '+(m.eq?m.eq+' mm':'—'):''],['曝光',[m.f?'ƒ/'+m.f:'',m.sec?shutter(m.sec)+' s':'',m.iso?'ISO '+m.iso:''].filter(Boolean).join('  ·  ')],['拍摄时间',m.date?m.date.replace('T',' ')+' '+m.zone:''],['GPS',coord(m.lat,m.lon)],['方向',m.orientation],['实况状态',pairState(p)],['照片 UUID',m.id],['视频 UUID',c?.id],['StillImageTime',c?c.still?'已检出 mebx 轨':'缺少 · 导出时补建':'无 MOV'],['动态片段',c?c.file.name+' · '+fixed(c.seconds,3)+' 秒':'']];
 open('原片信息','<dl class="readings">'+rows.map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+esc(v||'未记录')+'</dd></div>').join('')+'</dl><p class="tip">'+(p.converted?'已按原尺寸转为 JPEG，透明区域为白色。':'JPEG 仅重建元数据，保留原有压缩图像与 ICC 色彩配置。')+(c?' 导出时会为这组文件生成新的配对 UUID。':'')+'</p>');
}
on('#details',originalInfo);
function draw(){
 const p=current();txt('#counter',photos.length);hide('#importTip',!p?.demo);
 $('#clear').disabled=!photos.length&&!pending.length;
 $('#export').disabled=!p;$('#apply').disabled=photos.length<2;$('#reset').disabled=!p;
 hide('#empty',!!p);hide('#media',!p);hide('#meta',!p);hide('#pendingBar',!pending.length);
 hide('#again',!!pending.length);hide('#sampleTag',!p?.demo);
 html('#strip',photos.length?photos.map((it,i)=>'<div class="tile '+(i===selected?'current':'')+'"><button class="choose" data-choose="'+i+'" title="'+esc(it.original)+'" aria-label="选择 '+esc(it.original)+'"><img alt="" loading="lazy" src="'+it.url+'">'+(it.clip?'<span class="live-dot">'+icon('live')+'</span>':'')+'</button><button class="delete" title="移除" aria-label="移除 '+esc(it.original)+'" data-delete="'+i+'">'+icon('x')+'</button></div>').join('')+'<button class="add-tile" title="添加照片" aria-label="添加照片">'+icon('plus')+'</button>':'');
 if(photos.length){
   on('.add-tile',pickPhotos);
   const it=$('.tile.current'),bar=$('#strip');
   const a=it.getBoundingClientRect(),b=bar.getBoundingClientRect();
   if(a.right>b.right)bar.scrollLeft+=a.right-b.right+3;else if(a.left<b.left)bar.scrollLeft+=a.left-b.left-3;
 }
 if(pending.length){
   html('#pendingBar',esc(pending.length+' 段视频待配对')+'<button id="pendingPair">'+(p?'选择配对':'导入照片')+'</button><button id="dropPending">移除待配对视频</button>');
   on('#pendingPair',()=>p?pairDialog():$('#files').click());on('#dropPending',()=>{pending.forEach(release);pending=[];draw()});
 }
 clearTimeout(hoverTimer);hovering=false;stopFrames();video.pause();video.removeAttribute('src');video.load();hide('#movie');cover.removeAttribute('src');
 $('#stage').classList.toggle('example',!!p?.demo);
 $('#stage').classList.toggle('portrait',p?((p.m.orientation>=5?p.m.width:p.m.height)>(p.m.orientation>=5?p.m.height:p.m.width)):false);
 fields();
 if(!p)return;
 cover.src=p.url;
 txt('#filename',p.original);$('#filename').title=p.original;
 txt('#dims',p.m.width+' × '+p.m.height+'  ·  '+size(p.jpg));
 const c=p.clip,m=p.m;
 hide('#live',!c);hide('#controls',!c);
 if(c){
  video.src=c.url;video.muted=true;video.preload='metadata';html('#sound',icon('volume-x'));
  txt('#elapsed','0:00');txt('#duration',seconds(c.seconds));$('#seek').value=0;$('#seek').style.setProperty('--p','0%');
 }
 const chip=(ico,t,cls='')=>'<span class="'+cls+'">'+icon(ico)+'<span class="ell">'+esc(t)+'</span></span>';
 html('#original',chip('camera',m.model||'未记录机型')+chip('aperture',m.lens?[(m.eq||m.focal)?(m.eq||m.focal)+' mm':'',m.f?'ƒ/'+m.f:''].filter(Boolean).join('  ·  ')||m.lens:'缺少镜头',m.lens?'':'warning')+
 (m.sec?chip('timer',shutter(m.sec)+' s','extra'):'')+(m.iso?chip('gauge','ISO '+m.iso,'extra'):'')+
 (Number.isFinite(m.lat)?chip('map-pin',p.initialPlace||coord(m.lat,m.lon),'extra'):'')+
 (c||m.id?chip(pairState(p)==='实况已配对'?'circle-check':'circle-alert',pairState(p),pairState(p)==='实况已配对'?'good':'warning'):''));
}
$('#strip').onclick=e=>{
 const del=e.target.closest('[data-delete]'),choose=e.target.closest('[data-choose]');
 if(del)remove(+del.dataset.delete);
 if(choose){selected=+choose.dataset.choose;draw();}
};
// Windows WebKit distributions may lack a media backend. The bundled example
// has an offline contact sheet of its own decoded frames, never used for uploads.
let frameImage=null,frameToken=0,framePosition=0,framePlaying=false;
const frames=$('#frames');
function stopFrames(clear=true){
 frameToken++;framePlaying=false;html('#play',icon('play'));
 if(clear){hide('#frames');framePosition=0;}
}
async function showFrame(t){
 if(!frameImage){frameImage=new Image();frameImage.src='./demo-frames.webp';}
 const token=frameToken;
 if(!frameImage.complete)await frameImage.decode().catch(()=>{});
 if(!frameImage.naturalWidth||token!==frameToken||!current()?.clip?.demo)return;
 const i=Math.min(24,Math.max(0,Math.floor(t*10)));
 frames.getContext('2d').drawImage(frameImage,i%5*540,Math.floor(i/5)*360,540,360,0,0,540,360);
 framePosition=t;hide('#movie');hide('#frames',false);
 const fraction=t/2.5;$('#seek').value=fraction;$('#seek').style.setProperty('--p',fraction*100+'%');txt('#elapsed',seconds(t));
}
function examplePlayback(){
 if(framePlaying){stopFrames(false);return;}
 const token=++frameToken,begin=performance.now()-(framePosition%2.5)*1000;
 framePlaying=true;html('#play',icon('pause'));
 function update(){
   if(token!==frameToken)return;
   let t=(performance.now()-begin)/1000;
   if(t>=2.5){stopFrames();$('#seek').value=0;$('#seek').style.setProperty('--p','0%');txt('#elapsed','0:00');hovering=false;return;}
   showFrame(t);setTimeout(update,85);
 }
 update();
}
function play(force=false){
 if(!current()?.clip)return;
 const c=current().clip;
 if(video.error&&c.file.url&&c.url===c.file.url){
   if(c.loading)return;
   c.loading=true;
   native.preview(c.file).then(url=>{
     if(current()?.clip!==c){URL.revokeObjectURL(url);return;}
     c.url=url;video.src=url;play(true);
   }).catch(e=>flash(e.message)).finally(()=>{c.loading=false});
   return;
 }
 if(video.error&&current().clip.demo){examplePlayback();return;}
 if(video.paused||force){
  if(video.ended)video.currentTime=0;
  video.play().catch(e=>{if(e.name!=='AbortError'){if(current()?.clip?.demo){examplePlayback();return;}hide('#movie');flash('此浏览器无法预览该视频编码，仍可原样封装。')}});
 }else video.pause();
}
let hovering=false,hoverTimer;
on('#play',()=>{hovering=false;play()});on('#live',()=>{hovering=false;play()});
$('#stage').onpointerenter=e=>{
 if(e.pointerType!=='mouse'||!current()?.clip||!video.paused||video.currentTime>0||matchMedia('(prefers-reduced-motion:reduce)').matches)return;
 hoverTimer=setTimeout(()=>{if(video.paused&&video.muted&&!modal.open){hovering=true;play(true)}},650);
};
$('#stage').onpointerleave=()=>{clearTimeout(hoverTimer);if(hovering){stopFrames();video.pause();video.currentTime=0;hide('#movie');hovering=false;}};
$('#stage').onclick=e=>{if(e.target===video||e.target===cover||e.target===frames){hovering=false;play()}};
video.onplaying=()=>{hide('#movie',false);html('#play',icon('pause'))};
video.onpause=()=>html('#play',icon('play'));
video.onended=()=>{hide('#movie');hovering=false;video.currentTime=0;html('#play',icon('play'))};
video.ontimeupdate=()=>{const pos=video.currentTime/(video.duration||1);$('#seek').value=pos;$('#seek').style.setProperty('--p',pos*100+'%');txt('#elapsed',seconds(video.currentTime))};
$('#seek').oninput=e=>{if(video.error&&current()?.clip?.demo){stopFrames(false);showFrame(Number(e.target.value)*2.5);return;}if(Number.isFinite(video.duration)){video.pause();hovering=false;video.currentTime=Number(e.target.value)*video.duration;hide('#movie',false)}};
on('#sound',()=>{hovering=false;video.muted=!video.muted;html('#sound',icon(video.muted?'volume-x':'volume-2'))});
function expand(){
 const large=$('#stage').classList.toggle('large');html('#full',icon(large?'minimize':'expand'));$('#full').title=large?'退出放大':'放大预览';
 document.body.style.overflow=large?'hidden':'';
}
on('#full',expand);
window.addEventListener('keydown',e=>{
 if(modal.open||inJob||/INPUT|SELECT|TEXTAREA/.test(e.target.tagName))return;
 if(e.key==='Escape'&&$('#stage').classList.contains('large'))expand();
 if(!photos.length)return;
 if(e.key==='ArrowLeft'||e.key==='ArrowRight'){selected=(selected+photos.length+(e.key==='ArrowLeft'?-1:1))%photos.length;draw();}
});


// Form and presets
const themes=[['sun','晴天户外',64,1000,0],['sunset','黄金日落',100,320,-0.3],['lamp-desk','室内柔光',320,100,0.3],['moon-star','城市夜景',800,40,-0.7],['shuffle','自然微随机']];
html('#scenes',themes.map(([ico,text],i)=>'<button data-scene="'+i+'">'+icon(ico)+text+'</button>').join(''));
const wiggle=n=>Math.max(1,Math.round(n*(.91+Math.random()*.18)));
function vary(c){
 c.iso=wiggle(+c.iso);const t=readShutter(c.shutter);
 c.shutter=t<1?'1/'+wiggle(1/t):String(fixed(t*(.91+Math.random()*.18),3));
}
for(const button of $$('[data-scene]'))button.onclick=()=>{
 const c=conf(),i=+button.dataset.scene,t=themes[i];c.scene=String(i);
 if(i===4){if(!readShutter(c.shutter)||!+c.iso){c.shutter='1/250';c.iso=100;}vary(c);c.vary=true;}
 else{c.iso=t[2];c.shutter='1/'+t[3];c.ev=t[4];c.wb=0;c.flash=16;c.vary=false;}
 fields();
};
function switchTab(next){
 tab=next;
 $$('[data-tab]').forEach(el=>{const show=next===el.dataset.tab;el.setAttribute('aria-selected',show);hide('#'+el.dataset.tab,!show)});
 if(next==='location')updateDateUI();
}
$$('[data-tab]').forEach(el=>el.onclick=()=>switchTab(el.dataset.tab));
function deviceIcon(gear){
 return gear?.kind==='phone'?'<span class="phone" aria-hidden="true"></span>':'<span class="device-icon">'+icon('camera')+'</span>';
}
function profileUI(){
 const c=conf(),gear=GEAR[c.gear];
 html('#gearSelect',deviceIcon(gear)+'<span class="picktitle">'+esc(c.model||'自定义设备')+'</span><span class="spacer"></span><small>'+esc(c.custom?'自定义':gear?.brand||'')+'</small>'+icon('chevrons-up-down'));
 txt('#lensHint',!gear?'手动填写镜头信息':gear.model==='iPhone Duo'?'自定义方案':gear.lenses.length+' 款镜头选项');
 const ls=gear?.lenses||[];
 const arr=ls.map((l,i)=>({l,i})).sort((a,b)=>gear.kind==='phone'?a.l.eq-b.l.eq:0);
 $('#lenses').style.gridTemplateColumns='repeat('+Math.min(4,Math.max(1,arr.length))+',minmax(0,1fr))';
 html('#lenses',arr.length?arr.map(({l,i})=>'<button data-lens="'+i+'" aria-pressed="'+(i===c.lensIndex&&!c.custom)+'" title="'+esc(l.lens)+'"><strong>'+esc(l.label)+'</strong><small>'+(gear.kind==='phone'?l.eq+' mm · ':'')+'ƒ/'+l.f+'</small></button>').join(''):'<button id="openLib">从预设库选择</button>');
 for(const el of $$('[data-lens]'))el.onclick=()=>{
  const l=gear.lenses[+el.dataset.lens];Object.assign(c,{focal:l.focal,eq:l.eq,f:l.f,lens:l.lens,info:l.info.slice(),lensIndex:+el.dataset.lens,custom:false});
  fields();
 };
 if($('#openLib'))on('#openLib',deviceDialog);
}
function searchField(id,ph){return '<div class="searchbox">'+icon('search')+'<input type="search" id="'+id+'" aria-label="'+esc(ph)+'" placeholder="'+esc(ph)+'" autocomplete="off"></div>'}
function deviceDialog(){
 let filter='全部';const brands=[filter,...new Set(GEAR.map(g=>g.brand))];
 open('选择设备预设',searchField('gearSearch','搜索机型、品牌或镜头')+'<div class="tags" id="brands">'+brands.map(b=>'<button data-brand="'+b+'">'+b+'</button>').join('')+'</div><div class="results" id="gearList"></div><p class="tip">'+GEAR.length+' 个设备方案 · 镜头及固件值可编辑。iPhone Duo 为自定义方案。</p>');
 function render(){
  const q=$('#gearSearch').value;
  $$('[data-brand]').forEach(b=>b.classList.toggle('active',filter===b.dataset.brand));
  html('#gearList',GEAR.map((d,i)=>{
   if(filter!=='全部'&&filter!==d.brand||!matches(q,d.model,d.alias,d.brand,d.brand==='Apple'?'苹果':'',d.make+' '+d.model,d.lenses.map(l=>l.lens).join(' ')))return '';
   return '<button data-gear="'+i+'" class="result '+(i===conf().gear?'active':'')+'">'+deviceIcon(d)+'<span><b>'+esc(d.model)+'</b><small>'+esc(d.brand)+' · '+d.lenses.length+' 个选项 · '+esc(d.alias||d.lenses[0].label)+'</small></span>'+icon(i===conf().gear?'check':'chevron-right')+'</button>';
  }).join('')||'<p class="tip">未找到匹配设备。可关闭窗口后输入自定义机型。</p>');
  $$('[data-gear]').forEach(el=>el.onclick=()=>{fillProfile(conf(),+el.dataset.gear);close();fields()});
 }
 $$('[data-brand]').forEach(b=>b.onclick=()=>{filter=b.dataset.brand;$('#gearSearch').value='';render();$('#gearList').scrollTop=0});
 $('#gearSearch').oninput=()=>{filter='全部';render();$('#gearList').scrollTop=0};render();if(!isTouch())$('#gearSearch').focus();
}
on('#optics',()=>{
 const c=conf(),keys=['最短焦距 (mm)','最长焦距 (mm)','短焦端最大光圈','长焦端最大光圈'];
 open('镜头规格 · LensInfo','<p class="explain">这四个值描述镜头支持的物理焦段和最大光圈。定焦镜头可在两端输入相同数值。</p><div class="fields lens-ranges">'+keys.map((name,i)=>'<label>'+name+'<input data-opt="'+i+'" type="number" min="0.01" step="any" value="'+esc(c.info[i])+'"></label>').join('')+'</div><p class="tip" id="rangeHint"></p><div class="dialogbuttons"><button class="outline" id="fixedLens">用当前定焦值</button><button class="primary" id="setLens">应用镜头规格</button></div>');
 on('#fixedLens',()=>$$('[data-opt]').forEach((x,i)=>x.value=i<2?c.focal:c.f));
 on('#setLens',()=>{
   const a=$$('[data-opt]').map(x=>Number(x.value));
   if(a.some((x,i)=>!Number.isFinite(x)||x<=0||x>(i<2?60000:256))||a[0]>+c.focal||a[1]<+c.focal){txt('#rangeHint','请检查参数，焦距范围需要包含当前的物理焦距。');return;}
   c.info=a;c.custom=true;close();profileUI();
 });
});
on('#gearSelect',deviceDialog);
on('#custom',()=>{conf().custom=true;profileUI();const target=$('[data-key="make"]');target.focus();target.select();flash('直接编辑下方字段即可自定义设备和镜头');});
const control=k=>$('[data-key="'+k+'"]');
const zoneChoices=Array.from({length:105},(_,i)=>offsetFromMinutes((i-48)*15));
function updateDateUI(){
 const c=conf(),date=control('date');
 if(c.time==='now')c.date=zonedStamp(new Date(),c.zone);
 if(c.time==='keep')c.date=shotDate(current()?.m.date)||shotDate(current()?.clip?.metadata.creationdate?.slice(0,19))||'';
 date.value=c.date;date.disabled=c.time!=='custom';
 txt('#zoneName',c.region||'UTC'+c.zone);
 if(!zoneChoices.includes(c.zone))zoneChoices.push(c.zone);
 html('#zone',zoneChoices.map(v=>'<option value="'+v+'">UTC'+v+'</option>').join(''));$('#zone').value=c.zone;
 $$('[data-time]').forEach(b=>b.classList.toggle('active',c.time===b.dataset.time));
 txt('#timeTip',c.time==='keep'?(c.date?'保留原片显示的当地时间，定位后更新时区。':'原片缺少拍摄时间，保留模式下不写入时间。'):c.time==='now'?'以导出时刻为准，按所选时区写入。':'使用指定的当地时间，按拍摄日期计算夏令时。');
}
function updateGeoUI(){
 const c=conf(),has=c.lat!==''&&c.lon!=='';
 txt('#placeName',c.place||(has?coord(+c.lat,+c.lon):'搜索城市、地标或酒店'));
 $('#choosePlace').title='搜索地点 · '+PLACES.length+' 个离线地点';
 $('#eraseGPS').disabled=c.lat===''&&c.lon==='';
}
function fields(){
 const c=conf();profileUI();updateDateUI();updateGeoUI();
 $$('[data-key]').forEach(el=>{
   const k=el.dataset.key;if(el.type==='checkbox'){el.checked=!!c[k];return;}
   if(el.tagName==='SELECT'&&!Array.from(el.options).some(x=>x.value===String(c[k])))el.add(new Option('原片值 '+c[k],c[k]));
   el.value=c[k]??'';
 });
 $$('[data-scene]').forEach(el=>el.classList.toggle('active',el.dataset.scene===c.scene));
}
for(const el of $$('[data-key]')){
 const k=el.dataset.key;
 el.oninput=()=>{
  const c=conf();c[k]=el.type==='checkbox'?el.checked:el.value;
  if(['model','lens','make','focal','eq','f','lensMake'].includes(k)){c.custom=true;if(k==='focal'||k==='f')c.info=[+c.focal,+c.focal,+c.f,+c.f];profileUI();}
  if(['shutter','iso','ev'].includes(k)){c.scene='';$$('[data-scene]').forEach(e=>e.classList.remove('active'))}
  if(k==='lat'||k==='lon'){c.place='';updateGeoUI();}
  if(k==='zone'){c.region='';updateDateUI();}
 };
 el.onchange=()=>{
  const c=conf();
  if(k==='date'&&c.time==='custom'){c.date=shotDate(el.value);syncZone(c);updateDateUI();}
  if(k==='lat'||k==='lon'){
   c.region='';
   if(c.lat!==''&&c.lon!==''&&Math.abs(+c.lat)<=90&&Math.abs(+c.lon)<=180){
    c.region=tzlookup(+c.lat,+c.lon);syncZone(c);updateDateUI();
   } updateGeoUI();
  }
 };
}
$$('[data-time]').forEach(el=>el.onclick=()=>{
 const c=conf();c.time=el.dataset.time;
 if(c.time==='keep')c.date=shotDate(current()?.m.date)||shotDate(current()?.clip?.metadata.creationdate?.slice(0,19))||'';
 if(c.time==='custom'&&!c.date)c.date=zonedStamp(new Date(),c.zone);
 syncZone(c);updateDateUI();
});
on('#reset',()=>{const p=current();if(!p)return;p.cfg=defaultConfig(p.m);p.cfg.place=p.initialPlace;p.marker=null;fields();flash('已恢复本张照片的初始设置')});
on('#eraseGPS',()=>{const c=conf();c.lat=c.lon=c.place=c.region='';fields();flash('导出时将移除照片和视频的定位')});
function setPlace(name,lat,lon,zone){
 const c=conf();c.lat=fixed(+lat,7);c.lon=fixed(+lon,7);c.place=name;c.region=zone||tzlookup(c.lat,c.lon);syncZone(c);close();fields();
}
const searchCache=new Map();
const sources={nominatim:'https://nominatim.openstreetmap.org/search',tiles:'https://tile.openstreetmap.org/{z}/{x}/{y}.png'};
const osmCredit='<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>';
function placeDialog(){
 open('查找拍摄地点','<div class="horizontal">'+searchField('placeSearch','搜索城市、酒店、地标')+'<button class="outline" id="online">'+icon('globe')+'在线搜</button></div><p id="placeStatus" class="tip"></p><div class="results" id="placeList"></div><p class="tip">默认离线查找。点击「在线搜」只发送查询词，不要输入私人地址。'+osmCredit+'</p>');
 const item=$('#placeSearch');const serial=sessionId;
 function drawPlaces(list,online=false){
  txt('#placeStatus',online?'在线结果 · '+list.length+' 个地点':'离线地点库 · '+PLACES.length+' 个地点 · 点击自动匹配时区');
  html('#placeList',list.slice(0,100).map((p,i)=>'<button class="result" data-place="'+i+'">'+icon('map-pin')+'<span><b>'+esc(p.name)+'</b><small>'+esc((p.country||'')+' · '+coord(+p.lat,+p.lon))+'</small></span>'+icon('chevron-right')+'</button>').join('')||'<p class="tip">未找到匹配地点。可以换用其他关键词、在线搜索或手动输入经纬度。</p>');
  $('#placeList').scrollTop=0;$$('[data-place]').forEach(el=>el.onclick=()=>{const p=list[+el.dataset.place];setPlace(p.name,p.lat,p.lon,p.zone)});
 }
 function filter(){
  netController?.abort();
  const q=item.value;
  drawPlaces(PLACES.filter(p=>matches(q,p.name,p.alias,p.country,p.country+' '+p.name,p.country+' '+p.alias)));
 }
 async function online(){
  const q=item.value.trim();if(!q){txt('#placeStatus','请先输入查询词');return;}
  if(searchCache.has(q)){drawPlaces(searchCache.get(q),true);return;}
  if(location.protocol==='file:'||!navigator.onLine){txt('#placeStatus','当前离线，仍可搜索内置地点或填写坐标。');return;}
  if(Date.now()-lastGeocode<1400){txt('#placeStatus','请稍候两秒再发起查询。');return;}
  lastGeocode=Date.now();netController?.abort();
  const ctl=netController=new AbortController(),timer=setTimeout(()=>ctl.abort(),8000);
  txt('#placeStatus','正在查询 OpenStreetMap…');
  try{
    const r=await fetch(sources.nominatim+'?format=jsonv2&limit=8&accept-language=zh-CN,en&q='+encodeURIComponent(q),{signal:ctl.signal,credentials:'omit'});
    if(!r.ok)throw Error('请求受限');
    const results=(await r.json()).filter(x=>x.display_name&&Math.abs(+x.lat)<=90&&Math.abs(+x.lon)<=180).map(x=>({name:x.display_name,country:'OSM',lat:+x.lat,lon:+x.lon}));
    if(searchCache.size>75)searchCache.clear();searchCache.set(q,results);
    if(serial===sessionId&&item.value.trim()===q)drawPlaces(results,true);
  }catch(_){if(serial===sessionId&&item.value.trim()===q)txt('#placeStatus','在线搜索暂不可用，仍可使用离线结果或手动输入。');}
  finally{clearTimeout(timer);}
 }
 item.oninput=filter;item.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();const first=$('#placeList button');if(first)first.click()}};
 on('#online',online);filter();if(!isTouch())item.focus();
}
on('#choosePlace',placeDialog);
on('#mapOpen',()=>{
 const c=conf(),has=c.lat!==''&&c.lon!==''&&Math.abs(+c.lat)<=85&&Math.abs(+c.lon)<=180;
 let point=has?[+c.lat,+c.lon]:[31.2304,121.4737];
 if(typeof L==='undefined'||!globalThis.LAND||!globalThis.topojson){message('地图暂不可用','可使用离线地点库或直接填写经纬度。');return;}
 const connected=location.protocol!=='file:'&&navigator.onLine;
 open('地图选点','<div class="horizontal map-intro"><span id="mapHint">离线地图 · 点击设置地点</span><button class="text" id="street">'+icon('globe')+'在线街道图</button></div><div id="map"></div><p id="mapState" class="tip"></p><div class="dialogbuttons"><button class="outline" id="backPlaces">离线地点库</button><button class="primary" id="confirmPoint">使用此位置</button></div><p class="tip">离线图用于大致选区。在线街道图将向 OpenStreetMap 请求当前视野的地图图块。</p>');
 const serial=sessionId;
 const status=s=>{if(serial===sessionId)txt('#mapHint',s)};
 txt('#mapState',coord(...point));
 const m=map=L.map('map',{preferCanvas:true,maxBounds:[[-85.05,-180],[85.05,180]],maxBoundsViscosity:1,minZoom:1,maxZoom:10,attributionControl:true,zoomControl:true}).setView(point,has?6:3);
 m.attributionControl.setPrefix('');
 const land=L.geoJSON(topojson.feature(LAND,LAND.objects.land),{interactive:false,smoothFactor:1,attribution:'Natural Earth',style:{weight:1,color:'#769098',fillColor:'#344b52',fillOpacity:1}}).addTo(m);
 const pins=L.layerGroup().addTo(m);
 let layer,online=false,lastZoom=m.getZoom(),timer;
 const marker=L.circleMarker(point,{radius:8,fillColor:'#ffbc5d',fillOpacity:1,color:'#18191b',weight:3,interactive:false}).addTo(m);
 function pick(lat,lon,place=''){
  point=[lat,lon];marker.setLatLng(point).bringToFront();txt('#mapState',(place?place+' · ':'')+coord(lat,lon));
 }
 function labels(){
   pins.clearLayers();if(online||serial!==sessionId)return;
   const used=[],bounds=m.getBounds();
   const items=PLACES.filter(a=>bounds.contains([a.lat,a.lon]));
   for(const a of items){
    const pt=m.latLngToContainerPoint([a.lat,a.lon]);
    if(used.some(p=>Math.abs(p.x-pt.x)<78&&Math.abs(p.y-pt.y)<30))continue;
    used.push(pt);
    L.circleMarker([a.lat,a.lon],{radius:3,fillOpacity:1,color:'#d2e0e2',weight:1,bubblingMouseEvents:false})
     .addTo(pins).bindTooltip(esc(a.name),{permanent:true,direction:'right',offset:[4,0],className:'city-label'}).on('click',()=>pick(a.lat,a.lon,a.name));
   }
   marker.bringToFront();
 }
 labels();m.on('moveend',labels);
 m.on('click',e=>{const v=e.latlng.wrap();pick(v.lat,v.lng)});
 const street=$('#street');
 function fallback(reason){
   if(serial!==sessionId)return;clearTimeout(timer);if(layer){layer.remove();layer=null;}
   online=false;street.disabled=false;street.innerHTML=icon('globe')+'在线街道图';
   m.setMaxZoom(10);m.setView(point,Math.min(lastZoom,8),{animate:false});
   if(!m.hasLayer(land))land.addTo(m);
   labels();status(reason);
 }
 on('#street',()=>{
   if(online){fallback('离线地图 · 点击设置地点');return;}
   if(!connected||!navigator.onLine){status('当前离线，可继续选点');return;}
   const unable=()=>fallback('街道图不可用，已回到离线图');
   lastZoom=m.getZoom();street.disabled=true;status('正在加载街道图…');online=true;pins.clearLayers();
   m.setMaxZoom(19);m.setView(point,14,{animate:false});
   const selectedLayer=layer=L.tileLayer(sources.tiles,{maxZoom:19,noWrap:true,attribution:osmCredit,updateWhenIdle:true});
   selectedLayer.on('load',()=>{
     if(serial!==sessionId||layer!==selectedLayer)return;clearTimeout(timer);
     if(!$('#map .leaflet-tile-loaded')){unable();return;}
     land.remove();street.disabled=false;street.innerHTML=icon('map')+'离线图';status('在线街道图 · 点击设置地点');
   }).on('tileerror',()=>{if(layer===selectedLayer)setTimeout(()=>{if(layer===selectedLayer&&!$('#map .leaflet-tile-loaded'))unable()},650)});
   timer=setTimeout(()=>{if(layer===selectedLayer)unable()},7500);
   selectedLayer.addTo(m);
 });
 requestAnimationFrame(()=>{if(serial===sessionId)m.invalidateSize()});
 on('#confirmPoint',()=>setPlace('',...point));on('#backPlaces',placeDialog);
});
// Validation, batch application and exports
function readShutter(v){
 const s=String(v).trim().replace(/\s*s$/i,'');
 if(!/^\d*\.?\d+(?:\s*\/\s*\d*\.?\d+)?$/.test(s))return NaN;
 const [a,b=1]=s.split('/').map(Number);return a/b;
}
function checked(c){
 function number(x,min,max,name,integer=false){
   if(String(x).trim()===''||!Number.isFinite(+x)||+x<min||+x>max||(integer&&!Number.isInteger(+x)))throw Error(name+'需要填写 '+min+' 到 '+max+' 的'+(integer?'整数':'有效数值'));
   return +x;
 }
 const out={...c};
 for(const [key,label] of Object.entries({make:'设备厂商',model:'设备型号',software:'系统版本',lensMake:'镜头厂商',lens:'镜头名称'})){
   out[key]=String(c[key]||'').trim();if(!out[key])throw Error('请填写'+label);
 }
 out.f=number(c.f,.1,256,'光圈');out.focal=number(c.focal,.01,60000,'物理焦距');
 out.eq=number(c.eq,1,65535,'等效焦距',true);out.iso=number(c.iso,1,1024000,'ISO',true);
 out.ev=number(c.ev,-10,10,'曝光补偿');out.wb=+c.wb;out.flash=+c.flash;
 out.sec=number(readShutter(c.shutter),.000001,86400,'快门秒数（如 1/250）');
 if(c.lat===''&&c.lon===''){out.lat=null;out.lon=null;}
 else{out.lat=number(c.lat,-90,90,'纬度');out.lon=number(c.lon,-180,180,'经度');}
 if(!/^[+-]\d\d:\d\d$/.test(c.zone))throw Error('时区偏移无效');
 if(c.time==='custom'&&!shotDate(c.date))throw Error('请选择完整的自定义拍摄时间');
 if(!Array.isArray(c.info)||c.info.length!==4||c.info.some(v=>!Number.isFinite(v)||v<0)||out.focal<c.info[0]||out.focal>c.info[1])
  out.info=[out.focal,out.focal,out.f,out.f];
 return out;
}
on('#apply',()=>{
 const p=current();if(!p||photos.length<2)return;
 try{checked(p.cfg)}catch(e){flash(e.message);return;}
 const c=p.cfg;
 const loc=c.lat===''?'清除所有定位':'统一拍摄地点';
 confirmDo('应用到全部 '+photos.length+' 张照片？','将复制本张的设备、镜头、曝光、时间模式和清理选项，并'+loc+'。'+(c.time==='keep'?'各张原片的当地时间会保留。':'')+(c.vary?'ISO 和快门将轻微浮动。':''),'全部应用',()=>{
   for(const it of photos){
    if(it===p)continue;it.cfg={...c,info:c.info.slice()};
    if(c.time==='keep'){
      it.cfg.date=shotDate(it.m.date)||shotDate(it.clip?.metadata.creationdate?.slice(0,19))||'';
      syncZone(it.cfg);
    }
    if(c.vary)vary(it.cfg);
   }
   flash('已应用到 '+photos.length+' 张照片，可逐张继续调整');
 });
});
function finalConfig(p,now,add=0){
 const c=checked(p.cfg);syncZone(c);
 if(c.time==='now')c.date=zonedStamp(now,c.zone);
 else if(c.time==='keep')c.date=shotDate(p.m.date)||shotDate(p.clip?.metadata.creationdate?.slice(0,19))||'';
 else c.date=shotDate(c.date);
 if(c.date&&add)c.date=new Date(Date.parse(c.date+'Z')+60000*add).toISOString().slice(0,19);
 if(c.date&&(+c.date.slice(0,4)<1904||!Number.isFinite(Date.parse(c.date+c.zone))))throw Error('拍摄时间或时区超出范围');
 syncZone(c);
 return c;
}
function safeName(name){
 const clean=name.normalize().replace(/[\x00-\x1f<>:"/\\|?*\u202e]/g,'_').trim().replace(/^\.+|\.+$/g,'').trim();
 const chars=Array.from(clean).slice(0,124);
 if(native){
   const encoder=new TextEncoder();
   while(encoder.encode(chars.join('')).length>224)chars.pop();
 }
 return chars.join('')||'IMG_0001';
}
async function produce(p,cfg,name){
 const id=p.clip?B.uuid():null;
 const jpg=await B.editJpeg(p.jpg,cfg,id);
 const check=B.jpeg(await B.asBytes(jpg));
 if(check.width!==p.m.width||check.height!==p.m.height||(id&&id!==check.id)||check.model!==cfg.model||check.lens!==cfg.lens)throw Error('JPEG 参数复核失败，请检查输入。');
 const arr=[native?native.named(jpg,name+'.JPG'):new File([jpg],name+'.JPG',{type:'image/jpeg'})];
 if(p.clip){
   const mov=await B.editMovie(p.clip.file,cfg,id,p.marker);
   const verify=await B.movie(mov);
   if(!verify.still||verify.id!==id||verify.metadata.model!==cfg.model)throw Error('视频没有通过实况配对复核');
   arr.push(native?native.named(mov,name+'.MOV'):new File([mov],name+'.MOV',{type:'video/quicktime'}));
 }
 return arr;
}
function download(file){
 const a=document.createElement('a');const url=URL.createObjectURL(file);
 a.href=url;a.download=file.name;a.rel='noopener';document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),90000);
}
function canShare(files){
 try{return !!((isTouch()||/Android|iPhone|iPad/i.test(navigator.userAgent))&&window.isSecureContext&&navigator.share&&navigator.canShare&&navigator.canShare({files}));}catch(_){return false;}
}
async function save(file){
 if(canShare([file])){
   try{await navigator.share({files:[file]});return;}
   catch(e){if(e.name==='AbortError')return;}
 }
 download(file);
}
function downloadZip(out,name,all){
 if(native)return shareNative(native.named(out,name+'.zip'));
 const zipped=new File([out],name+'.zip',{type:'application/zip'});
 if(all){
  open('批量导出已就绪','<p class="explain">'+photos.length+' 张照片与 '+photos.filter(p=>p.clip).length+' 段实况视频已打包，共 '+size(out)+'。同名文件已按组保留。</p><button id="saveZip" class="primary wide">'+icon('file-archive')+'下载 ZIP</button><button class="flat wide" id="zipGuide">查看 iPhone 导入指南</button>');
  on('#saveZip',()=>download(zipped));on('#zipGuide',guide);
 }else download(zipped);
}
function bulk(){
 close();
 job('准备批量导出',async()=>{
  const names=new Set(),output=[],now=new Date();let minutes=0;
  const stagger=conf().stagger;
  for(let i=0;i<photos.length;i++){
    const p=photos[i];status('处理 '+(i+1)+' / '+photos.length);
    if(i&&stagger)minutes+=1+Math.floor(Math.random()*5);
    const base=safeName(p.name);let name=base,n=1;
    while(names.has(name.toLowerCase()))name=base+'_'+(++n);names.add(name.toLowerCase());
    try{
     const c=finalConfig(p,now,minutes);output.push(...await produce(p,c,name));
    }catch(e){throw Error(p.original+' · '+e.message)}
    await wait();
  }
  const pack=await B.zip(output,(j,n)=>status('校验并打包 '+j+' / '+n));
  await downloadZip(pack,'LiveLens_'+photos.length,true);
 });
}
async function shareNative(file){
 const label='正在准备文件';
 const reply=await native.transfer([file],(n,total)=>status(label+' · '+Math.floor(n*100/total)+'%'),()=>{
   status('请选择备份位置');hide('#cancelJob');
 },true);
 if(reply.completed)flash('文件已分享');
}
function backup(work){
 close();
 job('正在准备备份',async()=>{hide('#busy',false);await shareNative(await work())});
}
function saveAlbum(all,prepared,source){
 const selectedPhotos=all?[...photos]:[current()];
 const stagger=all&&conf().stagger;
 close();
 job('正在准备保存',async()=>{
   hide('#busy',false);
   const now=new Date(),n=selectedPhotos.length;
   let minutes=0,done=0;
   // Check every configuration before creating the first library asset.
   const configs=selectedPhotos.map((p,i)=>{
     if(i&&stagger)minutes+=1+Math.floor(Math.random()*5);
     try{return all?finalConfig(p,now,minutes):source;}
     catch(e){throw Error(p.original+' · '+e.message)}
   });
   for(const [i,p] of selectedPhotos.entries()){
     const label='正在写入相册 '+(i+1)+' / '+n;
     const cfg=configs[i];
     hide('#cancelJob',false);
     try{
       status(label+'…');
       const files=all?await produce(p,cfg,safeName(p.name)):prepared;
       await native.transfer(files,(sent,total)=>status(label+' · '+Math.floor(sent*100/total)+'%'),()=>{
         status(label+'…');hide('#cancelJob');
       },false,{
         creationDate:cfg.date?cfg.date+cfg.zone:null,
         latitude:cfg.lat,longitude:cfg.lon
       });
       done++;
     }catch(e){
       throw Error((all?'已保存 '+done+' / '+n+' 张，停止于 '+p.original+'。':'')+e.message);
     }
   }
   flash(all?'已将 '+n+' 张照片保存到系统相册，其中 '+selectedPhotos.filter(p=>p.clip).length+' 张实况。':
     (prepared.length===2?'已作为实况照片保存到系统相册！':'已保存到系统相册！'),5000);
 });
}
function nativeExport(files){
 const [jpg,mov]=files;
 const button=(id,style,symbol,text)=>'<button id="'+id+'" class="'+style+'">'+icon(symbol)+text+'</button>';
 const batch=photos.length>1;
 const summary=(batch&&conf().stagger?'按队列逐张增加 1–5 分钟。':'')+(pending.length?'未绑定的 '+pending.length+' 段视频不会保存。':'');
 const main=button('saveAlbum','primary wide',mov?'live':'image',mov?'一键保存到相册（真 LIVE 实况）':'保存到相册');
 const group=batch?button('saveAllAlbum','outline wide','files','一键批量保存到相册（全部 '+photos.length+' 张）'):'';
 const copies=button('saveJpg','outline','image','照片 .JPG')+(mov?button('saveMov','outline','film','动态 .MOV'):'');
 return '<div class="album-actions">'+main+group+'</div>'+
   '<p class="tip">'+(mov?'照片与动态将合并为一张实况照片。':'将另存为新照片，原片不变。')+summary+'</p>'+
   '<div class="backup-label">文件备份</div><div class="dialogbuttons">'+copies+'</div>'+
   (mov?button('saveZip','outline wide','package','导出实况 ZIP · '+size({size:jpg.size+mov.size})):'')+
   (batch?button('bulk','outline wide','file-archive','批量导出全部 '+photos.length+' 张 · ZIP'):'');
}
on('#export',()=>{
 const p=current();if(!p)return;
 job('正在写入并复核元数据',async()=>{
  if(native)hide('#busy',false);
  const source=finalConfig(p,new Date()),name=safeName(p.name);
  const files=await produce(p,source,name),[jpg,mov]=files;
  const pack=mov&&!native?await B.zip(files,()=>status('正在校验实况文件')):null;
  status('已完成');
  open('导出已就绪','<div class="export-ok"><img src="'+p.url+'" alt=""><div><b class="ell">'+esc(name)+'</b><p>'+esc(source.model)+' · '+source.eq+' mm · ƒ/'+source.f+'</p><p>'+(mov?'实况配对已验证 · JPG + MOV':p.converted?'已转换为高质量 JPEG':'JPEG 压缩图像已保留')+'</p></div>'+icon('circle-check')+'</div>'+
   (native?nativeExport(files):(mov?'<div class="dialogbuttons"><button id="saveJpg" class="outline">'+icon('image')+'保存照片 .JPG</button><button id="saveMov" class="outline">'+icon('film')+'保存动态 .MOV</button></div><button id="saveZip" class="primary wide">'+icon('package')+'打包下载 ZIP · '+size(pack)+'</button><button id="saveLivp" class="outline wide">'+icon('live')+'保存单文件 .livp 实况包</button><p class="tip">.livp 为同名 JPG 和 MOV 的未压缩实况包，需用兼容工具导入。单独存储两个文件可能拆散实况。</p>':
    '<button class="primary wide" id="saveJpg">'+icon(isTouch()?'smartphone':'download')+(isTouch()?'保存到手机相册':'保存照片 .JPG')+'</button><p class="tip">'+(canShare([jpg])?'在系统分享菜单选择「存储图像」。':'当前浏览器会下载 JPG，可在「文件」中打开并存储图像。')+'</p>')+
   (photos.length>1?'<button id="bulk" class="outline wide">'+icon('files')+'批量导出全部 '+photos.length+' 张 · ZIP</button><p class="tip">按各张当前设置导出。'+(conf().stagger?'按队列逐张增加 1–5 分钟。':'')+(pending.length?pending.length+' 段未绑定的视频不会打包。':'')+'</p>':'')
   )+'<button id="saveHelp" class="flat wide">'+icon('smartphone')+'保存到 iPhone 指南'+icon('chevron-right')+'</button>');
  if(native){
    on('#saveAlbum',()=>saveAlbum(false,files,source));
    if($('#saveAllAlbum'))on('#saveAllAlbum',()=>saveAlbum(true));
    on('#saveJpg',()=>backup(()=>jpg));
    if(mov){
      on('#saveMov',()=>backup(()=>mov));
      on('#saveZip',()=>backup(async()=>native.named(await B.zip(files,(i,n)=>status('正在打包 '+i+' / '+n)),name+'.zip')));
    }
  }else{
    on('#saveJpg',()=>save(jpg));
    if(mov){
      on('#saveMov',()=>save(mov));on('#saveZip',()=>downloadZip(pack,name,false));
      on('#saveLivp',()=>download(new File([pack],name+'.livp',{type:'application/octet-stream'})));
    }
  }
  if($('#bulk'))on('#bulk',bulk);on('#saveHelp',guide);
 });
});
function guide(){
 open('保存到 iPhone 指南','<div class="help">'+
 (native?
 '<h3>01　选择原片</h3><p>点「导入照片」多选相册中的实况或普通照片。HEIC 会按原尺寸以 95% 质量转为 JPEG，保留原方向和拍摄信息。也可从文件导入 JPG 与 MOV。</p>'+
 '<h3>02　调整并保存</h3><p>调整设备、镜头、曝光与地点后点「导出照片」。确认显示 JPG + MOV，再点「一键保存到相册」。首次使用请允许添加照片。在系统「照片」中长按新照片播放实况，上滑查看镜头和位置。批量保存会逐张写入，已成功的照片会保留。</p>'+
 '<h3>03　备份文件</h3><p>选 ZIP 或单个文件，再在分享菜单中选「存储到文件」。实况建议备份 ZIP，避免拆散。退出后重新打开可能需要重新选择原片。</p>':
 '<h3>在 iPhone 上一键直存真 LIVE 实况</h3><p>可安装 <a href="https://github.com/ghamarporrahimy-cell/livelens-studio/releases/latest" target="_blank" rel="noopener noreferrer">LiveLens Studio 原生 iOS App（.ipa）</a>。下载后需自签安装，或使用开发者提供的 TestFlight 邀请。网页导出的 .livp 实况包可交给兼容工具导入。</p>'+
 '<h3>01　选择原片</h3><p>普通照片可从相册选取。编辑实况时，请从「文件」同时选择原始 JPG 与 MOV。同名文件会配对，名称不同可点预览下方的链条图标。部分手机相册只交给网页一张静态照片。</p>'+
 '<h3>02　编辑与检查</h3><p>选择设备和镜头，按需修改曝光、地点与时间。点信息图标查看原片。可先应用到全部，再单张微调。JPEG 不重压缩，PNG / WebP 会转成白底 JPEG。当前不支持 HEIC、RAW 和分片视频。</p>'+
 '<h3>03　保存普通照片</h3><p>导出后选「保存到手机相册」，在系统分享菜单点「存储图像」。如果浏览器直接下载文件，在「文件」里打开照片，再点分享与存储图像。打开照片并上滑查看镜头和地图。</p>'+
 '<h3>04　保留实况效果</h3><p>下载 ZIP 并解压，保留同名 JPG 与 MOV。可通过支持 Live Photo 的 PhotoSync Companion 将两个原始文件一起传到 iPhone，或先将两者同时导入 Mac「照片」，确认出现 LIVE，再从「照片」用隔空投送发送实况。单独分享两个文件不保证合并。</p>')+
 '<h3>隐私与兼容</h3><p>原片和输出只在本机处理，关闭或刷新后请重新选择。只有主动在线搜索或载入在线街道图才会请求 OpenStreetMap。地点坐标、设备预设和系统版本可修正，请按实际拍摄信息填写。导出会重建 EXIF，移除作者、说明和备注，原文件始终不变。部分手机视频编码可能只能保存，不能在网页内播放。</p>'+
 '<p class="tip">仅编辑有权处理的作品。示例为演示素材，导入自己的文件后自动移除。</p></div><button class="primary wide" id="done">知道了</button>');
 on('#done',close);
}
on('#guide',guide);on('#phoneGuide',guide);
blank.cfg=defaultConfig({});
draw();
document.addEventListener('DOMContentLoaded',samples,{once:true});
})();
