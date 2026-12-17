/* WKScriptMessageHandlerWithReply. No callbacks or photo bytes on window. */
(function () {
'use strict';
const port = window.webkit?.messageHandlers?.liveLens;
const bridge = window.LiveLensNative;
if (!port?.postMessage && typeof bridge?.request !== 'function') return;

async function call(action, params = {}) {
  const body = {action, ...params};
  const reply = await (bridge?.request ? bridge.request(body) : port.postMessage(body));
  if (reply?.ok !== true) throw Error(reply?.error || '原生工作台未响应，请重新打开应用。');
  return reply;
}
const block = 1024 * 1024;

// A range-backed file can also be a sequence of unchanged source slices and
// small replacement headers. Never construct a File from a non-Blob part.
class MediaFile {
  constructor(size, read, type, name, url) {
    Object.assign(this, {size, read, type, name, url});
  }
  slice(start = 0, end = this.size) {
    const a = Math.max(0, Math.min(start, this.size)), b = Math.min(this.size, end);
    return new MediaFile(Math.max(0, b - a), (x,y) => this.read(a+x,a+y), this.type);
  }
  async arrayBuffer() {
    if (!this.size) return new ArrayBuffer(0);
    if (this.size <= block) return this.read(0,this.size);
    // Only JPEG scans and the MOV index need a contiguous array for parsing.
    const result = new Uint8Array(this.size);
    for (let i=0; i<this.size; i+=block) {
      result.set(new Uint8Array(await this.read(i,Math.min(i+block,this.size))),i);
    }
    return result.buffer;
  }
  assemble(parts,type) {
    let size = 0;
    const spans = parts.map(item => {
      const part = ArrayBuffer.isView(item) ? new Blob([item]) : item;
      const start = size;
      size += part.size;
      return {part,start,end:size};
    });
    return new MediaFile(size,async (a,b) => {
      const bytes = new Uint8Array(b-a);
      for (const {part,start,end} of spans) {
        if (start >= b) break;
        if (end <= a) continue;
        const left = Math.max(a,start);
        const sub = part.slice(left-start,Math.min(end,b)-start);
        bytes.set(new Uint8Array(await sub.arrayBuffer()),left-a);
      }
      return bytes.buffer;
    },type);
  }
}

function named(blob,name) {
  if (blob instanceof MediaFile) { blob.name=name; return blob; }
  return new File([blob], name, {type:blob.type});
}

function source(url,size,name,type) {
  if (!Number.isSafeInteger(size) || size <= 0 || !url) throw Error('相册资源不完整，请重试。');
  // Some WebKit versions refuse fetch for custom protocols. In that case
  // request just this bounded range through the same trusted message port.
  let usePort = false;
  return new MediaFile(size, async (start,end) => {
    if (!usePort) {
      try {
        const res = await fetch(url, {headers:{Range:'bytes='+start+'-'+(end-1)},credentials:'omit'});
        if (res.status === 206 && res.headers.get('Content-Range') === 'bytes '+start+'-'+(end-1)+'/'+size) {
          const bytes = await res.arrayBuffer();
          if (bytes.byteLength === end-start) return bytes;
        } else {
          await res.body?.cancel();
        }
      } catch (_) { /* retry below */ }
      usePort = true;
    }
    const {data} = await call('readMedia',{url,offset:start,length:end-start});
    const raw = atob(data), bytes = new Uint8Array(raw.length);
    if (bytes.length !== end-start) throw Error('相册文件读取不完整');
    for (let i=0; i<raw.length; i++) bytes[i]=raw.charCodeAt(i);
    return bytes.buffer;
  },type,name,url);
}

function encoded(blob) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',')+1));
    reader.onerror = () => reject(reader.error || Error('无法读取待保存的文件'));
    reader.readAsDataURL(blob);
  });
}
async function transfer(files, progress, commit, share=false, metadata={}) {
  const items = files.map(({name,size}) => ({name,size}));
  const total = items.reduce((v,f)=>v+f.size,0);
  const {uploadId} = await call('beginUpload',{files:items,share});
  let done=0;
  try {
    for (const [index,file] of files.entries()) {
      for (let offset=0; offset<file.size; offset+=block) {
        progress(done,total);
        const slice = file.slice(offset, offset+block);
        const blob = slice instanceof Blob ? slice : new Blob([await slice.arrayBuffer()]);
        const data = await encoded(blob);
        // One outstanding chunk only. Acknowledgement follows the disk write.
        const ack = await call('appendChunk',{uploadId,index,offset,data});
        if (ack.offset !== offset+slice.size) throw Error('文件写入长度不一致，已停止保存。');
        done+=slice.size;
      }
    }
    progress(done,total);
    commit();
    return await call(share ? 'commitShare' : 'commitSave',{uploadId,...metadata});
  } catch (err) {
    await call('abortUpload',{uploadId}).catch(()=>{});
    throw err;
  }
}
async function preview(file) {
  // Fallback only for decoders that reject a custom-scheme video URL.
  if (file.size > 64*block) throw Error('视频过大，无法切换本地预览模式。仍可保存原码流。');
  const parts=[];
  for(let i=0; i<file.size; i+=block) parts.push(new Blob([await file.slice(i,i+block).arrayBuffer()]));
  return URL.createObjectURL(new Blob(parts,{type:file.type}));
}
window.LiveLensIO = Object.freeze({
  named, source, transfer, preview,
  pick:()=>call('pickPhotos'),
  release:url=>call('releaseMedia',{url}).catch(()=>{})
});
})();
