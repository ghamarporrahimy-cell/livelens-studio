/* LiveLens Studio • local JPEG, QuickTime & ZIP writers. No network I/O. */
(function (root) {
'use strict';
const U = Uint8Array, utf = new TextEncoder(), decoder = new TextDecoder();
const ascii = x => utf.encode(x), str = bytes => decoder.decode(bytes).replace(/\0+$/, '');
function cat(...parts) {
  const out = new U(parts.reduce((s, x) => s+x.length, 0));
  let p = 0; for (const b of parts) { out.set(b, p); p+=b.length; } return out;
}
function check(v,msg) { if(!v) throw new Error(msg); }
function numbers(width,little,ns) {
  const a=new U(ns.length*width), dv=view(a);
  ns.forEach((n,i)=>width===4 ? dv.setUint32(i*4,n,little) : dv.setUint16(i*2,n,little));
  return a;
}
const view = a=>new DataView(a.buffer,a.byteOffset,a.length);
const w = (...ns)=>numbers(2,false,ns), u=(...ns)=>numbers(4,false,ns);
const read=(b,i)=>view(b).getUint32(i);
const asBytes=async blob=>new U(await blob.arrayBuffer());
function uuid() {
  const b=crypto.getRandomValues(new U(16)); b[6]=64|(b[6]&15); b[8]=128|(b[8]&63);
  return [...b].map((v,i)=>([4,6,8,10].includes(i)?'-':'')+v.toString(16).padStart(2,'0')).join('').toUpperCase();
}
const validId=id=>/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);
const sizes={1:1,2:1,3:2,4:4,5:8,7:1,9:4,10:8};
function tiff(bytes){
  const dv=view(bytes),little=dv.getUint16(0)===0x4949,short=i=>dv.getUint16(i,little),long=i=>dv.getUint32(i,little);
  check((little||short(0)===0x4d4d)&&short(2)===42,'EXIF 格式异常');
  function readIFD(off) {
    const obj={}; if(!off)return obj;
    const count=short(off);check(count<=2048&&off+count*12+2<=bytes.length,'无效的 EXIF 目录');
    for(let i=0;i<count;i++){
      const p=off+2+i*12,tag=short(p),kind=short(p+2),n=long(p+4),len=sizes[kind]*n;
      if(!len || len>bytes.length)continue;
      const start=len>4?long(p+8):p+8;
      if(start+len>bytes.length)continue;
      const raw=bytes.subarray(start,start+len);
      if(kind===2) obj[tag]=str(raw);
      else if(kind===7||kind===1)obj[tag]=raw;
      else if(n<=64){
        const values=Array.from({length:n},(_,k)=>{
          const loc=start+k*sizes[kind];
          if(kind===3)return short(loc); if(kind===4)return long(loc);
          const signed=j=>dv.getInt32(j,little);
          if(kind===9)return signed(loc);
          if(kind===10)return signed(loc)/(signed(loc+4)||1);
          return long(loc)/(long(loc+4)||1);
        }); obj[tag]=n===1?values[0]:values;
      }
    } return obj;
  }
  const d=readIFD(long(4)),e=readIFD(d[34665]),g=readIFD(d[34853]);
  const note=e[37500]; let id='';
  if(note instanceof U && str(note.subarray(0,14))==='Apple iOS\0\0\x01MM' && note.length>16){
    let n=view(note).getUint16(14);
    for(let i=0;i<n && 28+12*i<=note.length;i++){
      const p=16+12*i;
      if(view(note).getUint16(p)===17 && view(note).getUint16(p+2)===2){
        let at=read(note,p+8), len=read(note,p+4);
        const candidate=str(note.subarray(at,at+len)); if(validId(candidate))id=candidate;
      }
    }
  }
  const deg=(x,sign)=>Array.isArray(x)&&x.length===3?(x[0]+x[1]/60+x[2]/3600)*sign:null;
  let dt=e[36867]||e[36868]||d[306]||'';
  dt=String(dt).replace(/^(\d{4}):(\d\d):(\d\d) /,'$1-$2-$3T');
  return {id,make:d[271],model:d[272],software:d[305],orientation:d[274]||1,lensMake:e[42035],lens:e[42036],
    info:e[42034],focal:e[37386],eq:e[41989],f:e[33437],ev:e[37380],iso:e[34855],sec:e[33434],wb:e[41987],flash:e[37385],
    date:dt,zone:e[36881]||e[36880]||'',lat:deg(g[2],g[1]==='S'?-1:1),lon:deg(g[4],g[3]==='W'?-1:1),
    color:e[40961],meter:e[37383],program:e[34850],originalExtra:!!(d[315]||d[270]||e[37510])};
}
function jpeg(bytes) {
  check(bytes[0]===255 && bytes[1]===216,'JPEG 文件头无效');
  let p=2,scan=0,exif={},height=0,width=0; const segments=[];
  while(p<bytes.length-1){
    let start=p; check(bytes[p]===255,'JPEG 数据段不完整');
    while(bytes[p]===255)p++;
    let marker=bytes[p++];
    if(marker===218){scan=start;break;}
    if(marker===217)break;
    if(marker===1||(marker>=208&&marker<=215)){segments.push({start,end:p,marker});continue;}
    const length=view(bytes).getUint16(p),end=p+length;
    check(length>=2&&end<=bytes.length,'损坏的 JPEG 数据');
    if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)){
      height=view(bytes).getUint16(p+3);width=view(bytes).getUint16(p+5);
    }
    if(marker===225&&str(bytes.subarray(p+2,p+8))==='Exif'){
      try{exif=tiff(bytes.subarray(p+8,end));}catch(_){exif.unreadable=true;}
    }
    segments.push({start,end,marker}); p=end;
  }
  check(scan>0 && width && height,'JPEG 缺少有效像素数据');
  return {...exif,orientation:exif.orientation||1,width,height,scan,segments};
}
function rational(num) {
  check(Number.isFinite(num),'参数需要有效数字');
  if(num>0 && num<1 && Math.abs(1/num-Math.round(1/num))<1e-7)return u(1,Math.round(1/num));
  const den=Math.abs(num)>2000?1000:1000000;
  let n=Math.round(num*den),a=Math.abs(n),b=den;while(b)[a,b]=[b,a%b];
  return u(n/a,den/a);
}
function address(val){
  const ms=Math.round(Math.abs(val)*360000000),deg=Math.floor(ms/360000000),rem=ms%360000000;
  return u(deg,1,Math.floor(rem/6000000),1,rem%6000000,100000);
}
function note(id){
  check(validId(id),'配对编号格式无效');
  return cat(ascii('Apple iOS\0\0\x01MM'),w(2,1,9),u(1,15),w(17,2),u(37,44,0),ascii(id+'\0'));
}
function exifSegment(original,cfg,id){
  const {make,model,software,lensMake,lens,focal,eq,f,iso,sec,ev,lat,lon,zone,date}=cfg;
  const t=(k,x)=>[k,2,ascii(String(x).replace(/\0/g,'')+'\0')],s=(k,x)=>[k,3,w(x)],b=(k,x)=>[k,4,u(x)],rat=(k,x)=>[k,5,rational(x)],sr=(k,x)=>[k,10,rational(x)];
  const dt=date?date.slice(0,19).replace('T',' ').replaceAll('-',':'):'';
  const gps=Number.isFinite(lat)&&Number.isFinite(lon);
  if(gps)check(Math.abs(lat)<=90&&Math.abs(lon)<=180,'请输入有效经纬度');
  const orient=original.orientation;
  const primary=[t(271,make),t(272,model),s(274,orient>=1&&orient<=8?orient:1),rat(282,72),rat(283,72),s(296,2),t(305,software),s(531,1),b(34665,0)];
  if(dt)primary.push(t(306,dt));
  if(gps)primary.push(b(34853,0));
  const details=[rat(33434,sec),rat(33437,f),s(34850,cfg.clean?2:original.program||2),s(34855,Math.min(iso,65535)),[36864,7,ascii('0232')],
    [37121,7,U.of(1,2,3,0)],sr(37377,-Math.log2(sec)),rat(37378,2*Math.log2(f)),sr(37380,ev),
    s(37383,cfg.clean?5:original.meter||5),s(37385,cfg.flash),rat(37386,focal),[40960,7,ascii('0100')],
    s(40961,original.color||1),b(40962,original.width),b(40963,original.height),s(41986,0),s(41987,cfg.wb),s(41989,eq),
    [42034,5,cat(...cfg.info.map(rational))],t(42035,lensMake),t(42036,lens)];
  if(iso>=65535) details.push(s(34864,3),b(34867,iso));
  if(dt){details.push(t(36867,dt),t(36868,dt));if(zone)details.push(t(36880,zone),t(36881,zone),t(36882,zone));}
  if(id)details.push([37500,7,note(id)]);
  const geo=gps?[[0,1,U.of(2,3,0,0)],t(1,lat<0?'S':'N'),[2,5,address(lat)],t(3,lon<0?'W':'E'),[4,5,address(lon)],t(18,'WGS-84')]:[];
  const size=items=>6+12*items.length;
  const exOff=8+size(primary),gpsOff=exOff+size(details);
  primary.find(x=>x[0]===34665)[2]=u(exOff);
  if(gps)primary.find(x=>x[0]===34853)[2]=u(gpsOff);
  let offset=gpsOff+(gps?size(geo):0);const tail=[];
  function ifd(rows){
    return cat(w(rows.length),...rows.sort((a,b)=>a[0]-b[0]).map(([k,kind,raw])=>{
      const n=raw.length;let data;
      if(n<=4)data=cat(raw,new U(4-n));
      else{data=u(offset);tail.push(raw);offset+=n;if(n&1){tail.push(U.of(0));offset++;}}
      return cat(w(k,kind),u(n/sizes[kind]),data);
    }),u(0));
  }
  const block=cat(ascii('Exif\0\0MM'),w(42),u(8),ifd(primary),ifd(details),gps?ifd(geo):new U(),...tail);
  check(block.length<65534,'镜头文字过长，无法安全写入 EXIF');
  return cat(w(0xffe1,block.length+2),block);
}
async function editJpeg(file,cfg,id) {
  const bytes=await asBytes(file),j=jpeg(bytes);
  // A native source is range-backed. Reuse the scan we just parsed instead
  // of requesting every EXIF/table slice again across the bridge.
  if(file.assemble)file=new Blob([bytes],{type:'image/jpeg'});
  // Keep ICC, Adobe transforms, tables and every byte from the first SOS through EOI.
  const out=[w(0xffd8),exifSegment(j,cfg,id)];
  for(const {marker,start,end} of j.segments){
    if([225,237,254].includes(marker))continue;
    if(cfg.clean && marker>=227 && marker<=239 && marker!==238) continue;
    out.push(file.slice(start,end));
  }
  out.push(file.slice(j.scan));
  return new Blob(out,{type:'image/jpeg'});
}

/* ISO BMFF. Only the movie header is read into memory. Chunk coordinates belong to the original file. */
function box(kind,...parts){
  const size=8+parts.reduce((n,v)=>n+v.length,0);
  return cat(u(size),typeof kind==='string'?ascii(kind):u(kind),...parts);
}
function atomHead(bytes,pos,remaining) {
  const type=str(bytes.subarray(pos+4,pos+8));let length=read(bytes,pos),head=8;
  const open=length===0;
  if(length===1){length=Number(view(bytes).getBigUint64(pos+8));head=16;}
  if(open)length=remaining;
  check(Number.isSafeInteger(length)&&length>=head&&length<=remaining,'MOV 原子长度错误，请换用完整的原片');
  return {type,length,head,open};
}
function atoms(b,start=0) {
  const a=[];let i=start;
  while(i+8<=b.length){
    const h=atomHead(b,i,b.length-i);
    a.push({...h,raw:b.subarray(i,i+h.length),body:b.subarray(i+h.head,i+h.length)});
    i+=h.length;check(a.length<50000,'MOV 原子数量异常');
  }
  return a;
}
async function topLevel(file){
  let off=0;const list=[];
  while(off+8<=file.size){
    const bytes=await asBytes(file.slice(off,off+16)),h=atomHead(bytes,0,file.size-off);
    list.push({...h,off});off+=h.length;
    check(list.length<=4096,'分段 MOV 暂不支持');
  }
  check(list.some(a=>a.type==='mdat')&&list.filter(a=>a.type==='moov').length===1,'未识别到可用的 MOV 视频');
  check(!list.some(a=>['moof','sidx','mfra'].includes(a.type)),'暂不支持分片视频，请先导出为普通 MOV');
  return list;
}
const keyPrefix='com.apple.quicktime.',stillKey=keyPrefix+'still-image-time';
function parseMDTA(body){
  try{
    const m=atoms(body,read(body,0)===0?4:0);
    const k=m.find(x=>x.type==='keys'),v=m.find(x=>x.type==='ilst');
    if(!k||!v)return {};
    const names=atoms(k.body,8).map(a=>str(a.body)),obj={};
    for(const child of atoms(v.body)){
      const name=names[read(child.raw,4)-1],d=atoms(child.body).find(x=>x.type==='data');
      if(!d||!name)continue;
      if(name.startsWith(keyPrefix))obj[name.slice(keyPrefix.length)]=str(d.body.subarray(8));
    }
    return obj;
  }catch(_){return {};}
}
function getTrack(tr){
  const children=atoms(tr.body),tk=children.find(a=>a.type==='tkhd');
  const md=children.find(a=>a.type==='mdia'), list=md?atoms(md.body):[];
  const hd=list.find(a=>a.type==='hdlr'),mi=list.find(a=>a.type==='minf');
  const st=mi&&atoms(mi.body).find(a=>a.type==='stbl');
  const tbl=st?atoms(st.body):[],desc=tbl.find(a=>a.type==='stsd'),sz=tbl.find(a=>a.type==='stsz');
  const media=hd?str(hd.body.subarray(8,12)):'';
  const isStill=!!(desc&&sz&&read(sz.body,8)>0&&tbl.some(a=>['stco','co64'].includes(a.type)&&read(a.body,4)>0)&&
    atoms(desc.body,8).some(a=>a.type==='mebx'&&str(a.body).includes(stillKey)));
  return {id:tk?read(tk.body,tk.body[0]===1?20:12):0,isStill,media,children,tbl};
}
async function movie(file){
  const top=await topLevel(file), moov=top.find(a=>a.type==='moov');
  check(moov.length<=96*1024*1024,'MOV 索引过大，无法在浏览器安全处理');
  const bytes=await asBytes(file.slice(moov.off+moov.head,moov.off+moov.length)),tree=atoms(bytes);
  const hdr=tree.find(a=>a.type==='mvhd');
  check(hdr&&!tree.some(a=>['cmov','mvex'].includes(a.type)),'MOV 索引格式暂不支持');
  const mh=hdr.body, is64=mh[0]===1, scale=read(mh,is64?20:12),ticks=is64?Number(view(mh).getBigUint64(24)):read(mh,16);
  check(scale>0 && ticks>0&&Number.isSafeInteger(ticks),'无法读取 MOV 时长');
  const tracks=tree.filter(a=>a.type==='trak').map(getTrack),video=tracks.find(t=>t.media==='vide');
  check(video,'未找到视频轨');
  const metadata={};
  for(const item of tree){
    if(item.type==='meta')Object.assign(metadata,parseMDTA(item.body));
    if(item.type==='udta'){try{for(const child of atoms(item.body))if(child.type==='meta')Object.assign(metadata,parseMDTA(child.body));}catch(_){}}
  }
  return {id:metadata['content.identifier']||'',metadata,top,moov,tree,tracks,video,scale,ticks,seconds:ticks/scale,still:tracks.some(t=>t.isStill)};
}
function dateStamp(cfg){
  if(!cfg.date)return 0;
  const time=Math.floor(Date.parse(cfg.date+(cfg.zone||'Z'))/1000)+2082844800;
  return Number.isFinite(time)&&time>=0?time:0;
}
function stampHeader(a,stamp,next){
  const data=a.body.slice(),dv=view(data);
  if(stamp){
    if(data[0]===1){dv.setBigUint64(4,BigInt(stamp));dv.setBigUint64(12,BigInt(stamp));}
    else{dv.setUint32(4,stamp>4294967295?0:stamp);dv.setUint32(8,stamp>4294967295?0:stamp);}
  }
  if(next)dv.setUint32(data.length-4,next);
  return box(a.type,data);
}
function newMeta(id,cfg){
  const h=box('hdlr',u(0,0),ascii('mdta'),u(0,0,0),w(0));
  const rows=[['content.identifier',id],['live-photo.auto',U.of(1)],['full-frame-rate-playback-intent',U.of(1)],['make',cfg.make],['model',cfg.model],['software',cfg.software]];
  if(cfg.date)rows.push(['creationdate',cfg.date+(cfg.zone||'')]);
  if(Number.isFinite(cfg.lat)&&Number.isFinite(cfg.lon)){
    const fmt=(v,n)=>(v<0?'-':'+')+Math.abs(v).toFixed(6).padStart(n+7,'0');
    rows.push(['location.ISO6709',fmt(cfg.lat,2)+fmt(cfg.lon,3)+'/']);
  }
  const keys=box('keys',u(0,rows.length),...rows.map(([name])=>box('mdta',ascii(keyPrefix+name))));
  const ilst=box('ilst',...rows.map(([,value],i)=>box(i+1,box('data',u(typeof value==='string'?1:21,0),typeof value==='string'?ascii(value):value))));
  return box('meta',h,keys,ilst);
}
function timedTrack(meta,stamp,num,sampleOffset,marker){
  const {ticks,scale,video}=meta;check(ticks<4294967295,'视频过长，无法安全添加定时轨');
  const span=Math.min(ticks,Math.max(1,Math.round(scale/30)));
  const start=Math.max(0,Math.min(ticks-span,Math.round((marker??meta.seconds/2)*scale)));
  const matrix=u(65536,0,0,0,65536,0,0,0,1073741824);
  const epoch=stamp>4294967295?0:stamp;
  const tk=box('tkhd',u(15,epoch,epoch,num,0,start+span,0,0,0,0),matrix,u(0,0));
  const ed=box('edts',box('elst',start?u(0,2,start,0xffffffff,65536,span,0,65536):u(0,1,span,0,65536)));
  const ref=box('tref',box('cdsc',u(video.id)));
  function handler(k,label,fl=0){return box('hdlr',u(0),ascii(k+'appl'),u(fl,0),U.of(label.length),ascii(label));}
  const md=box('mdhd',u(0,epoch,epoch,scale,span,0x55c40000));
  const gm=box('gmhd',box('gmin',u(0,0x00408000,0x80008000,0)));
  const di=box('dinf',box('dref',u(0,1),box('alis',u(1))));
  const key=box(1,box('keyd',ascii('mdta'+stillKey)),box('dtyp',u(0,65)));
  const desc=box('stsd',u(0,1),box('mebx',u(0,1),box('keys',key)));
  const offs=sampleOffset<=4294967295?box('stco',u(0,1,sampleOffset)):box('co64',u(0,1,Math.floor(sampleOffset/4294967296),sampleOffset));
  const table=box('stbl',desc,box('stts',u(0,1,1,span)),box('stsc',u(0,1,1,1,1)),box('stsz',u(0,9,1)),offs);
  const minf=box('minf',gm,handler('dhlralis','Core Media Data Handler'),di,table);
  return box('trak',tk,ed,ref,box('mdia',md,handler('mhlrmeta','Core Media Metadata',1),minf));
}
function rewriteTrack(item,stamp){
  // Keep all sample tables, sample descriptions, transforms, edits and track references.
  const filter=x=>!['udta','meta','uuid','XMP ','free','skip'].includes(x.type);
  return box('trak',...atoms(item.body).filter(filter).map(t=>{
    if(t.type==='tkhd')return stampHeader(t,stamp);
    if(t.type!=='mdia')return t.raw;
    return box('mdia',...atoms(t.body).filter(filter).map(x=>x.type==='mdhd'?stampHeader(x,stamp):x.raw));
  }));
}
async function editMovie(file,cfg,id,marker) {
  check(validId(id),'缺少实况配对编号');
  const meta=await movie(file), parts=[];
  const {moov,top,tracks,tree,still}=meta,stamp=dateStamp(cfg);
  let count=0; const push=val=>{parts.push(val);count+=val.size??val.byteLength;};
  // Replace any non-terminal moov with a same-length *zeroed* free box.
  // Original mdat offsets, including co64 and multiple mdat, never change.
  function freeBytes(n){
    check(n<=0xffffffff,'不支持超大附加数据');
    push(cat(u(n),ascii('free')));n-=8;
    const zero=new U(Math.min(n,65536));
    while(n>0){push(zero.subarray(0,Math.min(n,zero.length)));n-=zero.length;}
  }
  for(const t of top){
    if(t.type==='moov'&&t.off+t.length===file.size)continue;
    if(['moov','meta','udta','uuid','XMP '].includes(t.type)||(cfg.clean&&['free','skip'].includes(t.type))){freeBytes(t.length);continue;}
    if(t.open){
      check(t.length<4294967296,'不支持未指定长度且超过 4 GB 的数据块');
      push(u(t.length));push(file.slice(t.off+4,t.off+t.length));
    }else push(file.slice(t.off,t.off+t.length));
  }
  const next=Math.max(...tracks.map(x=>x.id))+1;
  const children=tree.filter(x=>!['udta','meta','uuid','XMP ','skip','free','wide'].includes(x.type)).map(t=>
    t.type==='mvhd'?stampHeader(t,stamp,still?0:next+1):t.type==='trak'?rewriteTrack(t,stamp):t.raw);
  if(!still){
    children.push(timedTrack(meta,stamp,next,count+8,marker));
    push(box('mdat',box(1,U.of(255))));
  }
  children.push(newMeta(id,cfg));
  push(box('moov',...children));
  return file.assemble ? file.assemble(parts,'video/quicktime') : new Blob(parts,{type:'video/quicktime'});
}


const crcTable=Array.from({length:256},(_,n)=>{let x=n;for(let j=0;j<8;j++)x=(x>>>1)^((x&1)?0xedb88320:0);return x;});
async function crc32(blob){
  let sum=-1;
  for(let at=0;at<blob.size;at+=1024*1024){
    const a=await asBytes(blob.slice(at,at+1024*1024));
    for(let j=0;j<a.length;j++)sum=crcTable[(sum^a[j])&255]^(sum>>>8);
  }return (sum^-1)>>>0;
}
async function zip(files,notify=()=>{}){
  const short=(...ns)=>numbers(2,true,ns),long=(...ns)=>numbers(4,true,ns);
  check(files.length<65535&&files.reduce((v,f)=>v+f.size+2*ascii(f.name).length+120,22)<4294967295,'单个 ZIP 需小于 4 GB，请分批导出');
  const d=new Date(),tm=d.getHours()*2048+d.getMinutes()*32+(d.getSeconds()>>1),day=(d.getFullYear()-1980)*512+(d.getMonth()+1)*32+d.getDate();
  const body=[],index=[];let offset=0,dir=0,i=0;
  for(const f of files){
    const name=ascii(f.name);
    const common=cat(short(20,0x800,0,tm,day),long(await crc32(f),f.size,f.size),short(name.length,0));
    const local=cat(long(0x04034b50),common,name),entry=cat(long(0x02014b50),short(20),common,short(0,0,0),long(0,offset),name);
    body.push(local,f);index.push(entry);dir+=entry.length;offset+=local.length+f.size;
    notify(++i,files.length);
  }
  const end=cat(long(0x06054b50),short(0,0,files.length,files.length),long(dir,offset),short(0));
  const stream=files.find(f=>f.assemble),parts=[...body,...index,end];
  return stream ? stream.assemble(parts,'application/zip') : new Blob(parts,{type:'application/zip'});
}
root.LiveBinary=Object.freeze({uuid,jpeg,movie,editJpeg,editMovie,zip,asBytes,validId});
})(globalThis);
