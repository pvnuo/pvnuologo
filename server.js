import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {join,extname,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdir,rm,stat,statfs,readdir,rename} from 'node:fs/promises';
import {createReadStream,createWriteStream} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import {checkBinaries,probe,poster,compress,watermark,settings,MediaError,mime} from './lib/media.js';
import {archive} from './lib/archive.js';

const MB=1024*1024;
const config=(key,def,max=50000)=>Math.min(max,Math.max(1,parseInt(process.env[key])||def));
const PORT=Number(process.env.PORT??3000);
const ROOT=fileURLToPath(new URL('./public/',import.meta.url));
const TEMP=join(process.env.TEMP_ROOT||tmpdir(),'all-updates-logo-studio-'+PORT);
const WORKERS=config('WORKERS',2,8);
const MAX_ACTIVE=config('QUEUE_LIMIT',80,500);
const TTL=process.env.NODE_ENV==='test'?config('TEST_TTL',900)*1000:900000;
const MAX_VIDEO=config('MAX_VIDEO_MB',512,4096)*MB;
const MAX_LOGO=config('MAX_LOGO_MB',100,1024)*MB;
const BUDGET=config('TEMP_BUDGET_MB',4096,100000)*MB;
const MIN_FREE=config('FREE_SPACE_MB',256)*MB;
const allowedMedia=/^\.(mp4|m4v|mov|webm|mkv|avi|png|webp|jpg|jpeg|gif)$/;
const key=()=>randomBytes(18).toString('hex');
const jobs=new Map(),logos=new Map(),owners=new Map();
const queues=new Map(),rotation=[];
let busy=0,uploadCount=0,reserved=0,cleaning=false;
const files=new Map();
const remove=async path=>{
  if(!path)return;
  try{await rm(path,{force:true});files.delete(path)}catch{setTimeout(()=>remove(path),10000).unref()}
};
const diskFree=async()=>{const d=await statfs(TEMP);return d.bavail*d.bsize};
function fail(status,message){throw Object.assign(new Error(message),{status})}
function json(res,data,status=200){res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data))}
function cleanName(raw){
  let name;
  try{name=decodeURIComponent(raw||'file')}catch{name='file'}
  return basename(name).replace(/[^\p{L}\p{N}._ ()-]/gu,'_').slice(-132)||'file';
}
function downloadHeader(name){return "attachment; filename=\""+name.replace(/[^A-Za-z0-9._ -]/g,'_')+"\"; filename*=UTF-8''"+encodeURIComponent(name)}
function view(j){
  const {id,kind,name,state,progress,bytes,size,filename,error,unchanged,created,expires}=j;
  return {id,kind,name,state,progress,bytes,size,filename,error,unchanged,created,expires};
}
function all(owner){return [...jobs.values()].filter(j=>j.owner===owner&&!j.removed)}
function session(req,res){
  let owner=req.headers.cookie?.match(/(?:^|;\s*)auls=([a-f0-9]{36})(?:$|;)/)?.[1];
  if(!owner||!owners.has(owner)){
    if(owners.size>20000)fail(503,'Server is busy. Please try again later.');
    owner=key();
    const secure=req.headers['x-forwarded-proto']==='https'?'; Secure':'';
    res.setHeader('Set-Cookie','auls='+owner+'; HttpOnly; SameSite=Strict; Max-Age=86400; Path=/'+secure);
  }
  owners.set(owner,Date.now());
  return owner;
}
function enqueue(owner,action){
  return new Promise((resolve,reject)=>{
    if(!queues.has(owner)){queues.set(owner,[]);rotation.push(owner)}
    queues.get(owner).push({action,resolve,reject});
    pump();
  });
}
function pump(){
  while(busy<WORKERS&&rotation.length){
    const owner=rotation.shift(),q=queues.get(owner),t=q.shift();
    if(q.length)rotation.push(owner);else queues.delete(owner);
    busy++;
    Promise.resolve().then(t.action).then(t.resolve,t.reject).finally(()=>{busy--;pump()});
  }
}
async function receive(req,path,limit){
  const bytes=Number(req.headers['content-length']);
  if(!Number.isSafeInteger(bytes)||bytes<1)fail(411,'Choose a non-empty file.');
  if(bytes>limit)fail(413,'File is over the '+limit/MB+' MB limit.');
  const free=await diskFree();
  const used=[...files.values()].reduce((v,n)=>v+n,0);
  if(used+reserved+bytes>BUDGET||free<bytes+MIN_FREE+reserved)fail(507,'Temporary storage is busy. Download and delete finished files, then retry.');
  let read=0;
  reserved+=bytes;
  try{
    await pipeline(req,new Transform({transform(chunk,enc,done){
      read+=chunk.length;
      done(read>bytes?new Error('Upload too large'):null,chunk);
    }}),createWriteStream(path,{flags:'wx',mode:0o600}));
    if(read!==bytes)fail(400,'Upload interrupted.');
    files.set(path,bytes);
    return bytes;
  }catch(e){await remove(path);throw e}
  finally{reserved-=bytes}
}
function release(logo){
  if(logo){logo.refs--;if(!logo.refs)logo.expires=Date.now()+TTL}
}
async function erase(j){
  j.removed=true;j.controller.abort();
  if(j.readers||j.state==='processing'||j.state==='uploading')return;
  if(!jobs.delete(j.id))return;
  if(j.state==='queued')release(j.logo);
  await Promise.all([remove(j.path),remove(j.source)]);
}
async function cleanup(){
  if(cleaning)return;
  cleaning=true;
  try{
    const now=Date.now();
    for(const [id,time] of owners)if(now-time>86400000)owners.delete(id);
    for(const [id,l] of logos)if(!l.refs&&l.expires<=now){
      logos.delete(id);await Promise.all([remove(l.path),remove(l.poster)]);
    }
    let used=reserved+[...files.values()].reduce((n,v)=>n+v,0);
    let free=await diskFree();
    for(const j of jobs.values()){
      if(j.removed||j.expires<=now){await erase(j);continue}
      if(j.state==='processing'){
        for(const ext of ['.mp4','.webm','.webp','.png']){
          const info=await stat(j.base+ext).catch(()=>null);
          if(info)used+=info.size;
        }
        if(used>BUDGET||free<MIN_FREE){
          j.spaceError=true;j.controller.abort();
        }
      }
    }
  }finally{cleaning=false}
}
async function processJob(j){
  if(j.removed)return;
  j.state='processing';j.progress=1;
  const signal=j.controller.signal;
  try{
    const info=await probe(j.source,j.kind==='compress',signal);
    const progress=sec=>{if(info.duration&&Number.isFinite(sec))j.progress=Math.min(99,Math.max(1,Math.round(sec/info.duration*100)))};
    const result=await (j.kind==='compress'?compress:watermark)(j,info,signal,progress);
    if(signal.aborted)throw new Error('Cancelled');
    const size=(await stat(result.path)).size;
    if(!size)throw new MediaError('No output was produced. Check the file and try again.');
    const valid=await probe(result.path,j.kind==='compress',signal);
    if((info.audio||(j.logo?.info.audio&&j.options.sound!=='mute'))&&!valid.audio)
      throw new MediaError('Audio verification failed. Please try another file.');
    if(info.duration&&valid.duration<info.duration-.25)throw new MediaError('Output was incomplete. Try a different source.');
    j.path=j.base+'.result';
    await rename(result.path,j.path);files.set(j.path,size);
    j.size=size;j.unchanged=result.unchanged;j.ext=result.ext;
    j.filename=result.unchanged?j.name:j.name.replace(/\.[^.]*$/,'')+(j.kind==='video'?'-AllUpdates':'-optimized')+result.ext;
    j.progress=100;j.state='ready';
  }catch(e){
    if(!j.removed&&!(e instanceof MediaError))console.warn('Processing failed:',e.message.slice(-500));
    j.error=j.spaceError?'Temporary storage is full. Free space and retry.':e instanceof MediaError?e.message:'Could not process this file. Check its codec and try again.';
    j.state='error';
  }finally{
    j.expires=Date.now()+TTL;
    release(j.logo);
    await Promise.all([j.source,...['.mp4','.webm','.webp','.png'].map(x=>j.base+x)].map(remove));
    if(j.removed)await erase(j);
  }
}
async function upload(req,res,owner,kind){
  if(req.headers['x-studio']!=='1')fail(403,'Use the studio to upload files.');
  if(uploadCount>=16||jobs.size+uploadCount>=MAX_ACTIVE*3||
      [...jobs.values()].filter(x=>!x.expires).length>=MAX_ACTIVE)fail(429,'Queue busy. Try again shortly.');
  if(kind!=='logo'&&all(owner).filter(j=>!j.expires).length>=20)fail(429,'Wait until a slot opens. You can process 20 files at once.');
  if(kind==='logo'&&([...logos.values()].filter(x=>x.owner===owner).length>=20||logos.size>500))fail(429,'Too many temporary logos. Try again in 15 minutes.');
  let raw;
  try{raw=JSON.parse(decodeURIComponent(req.headers['x-options']||'{}'));if(!raw||typeof raw!=='object')throw Error()}catch{fail(400,'Invalid settings.')}
  const id=key(),base=join(TEMP,id),source=base+'.source';
  const name=cleanName(req.headers['x-name']);
  const originalExt=extname(name).toLowerCase();
  if(!allowedMedia.test(originalExt))fail(415,'Unsupported extension. Check the accepted formats.');
  uploadCount++;
  try{
    if(kind==='logo'){
      try{
        const bytes=await receive(req,source,MAX_LOGO);
        const info=await enqueue(owner,()=>probe(source,true));
        const entry={owner,info,path:source,expires:Date.now()+TTL,refs:0};
        if(raw.poster){
          entry.poster=base+'.png';
          await enqueue(owner,()=>poster(source,info,entry.poster));
          files.set(entry.poster,(await stat(entry.poster)).size);
        }
        logos.set(id,entry);
        return json(res,{id,bytes,ratio:info.ratio,audio:!!info.audio,still:info.still,expires:entry.expires});
      }catch(e){await remove(source);await remove(base+'.png');throw e}
    }
    let logo;
    if(kind==='video'){
      logo=logos.get(raw.logo);
      if(!logo||logo.owner!==owner||(!logo.refs&&logo.expires<=Date.now()))fail(409,'Logo expired. Please retry.');
      logo.refs++;
    }
    const j={id,kind,owner,logo,base,source,originalExt,name,options:settings(raw),state:'uploading',created:Date.now(),
      progress:0,controller:new AbortController(),readers:0};
    jobs.set(id,j);
    try{
      j.bytes=await receive(req,source,kind==='video'?MAX_VIDEO:MAX_LOGO);
      if(j.removed)fail(400,'Cancelled.');
      j.state='queued';
      json(res,view(j),202);
      enqueue(owner,()=>processJob(j)).catch(e=>console.warn(e.message));
    }catch(e){
      jobs.delete(id);release(logo);await remove(source);throw e;
    }
  }finally{uploadCount--}
}
async function route(req,res){
  const path=new URL(req.url,'http://localhost').pathname;
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; object-src 'none'; form-action 'self'");
  if(path==='/health')return json(res,{ok:true});
  if(!path.startsWith('/api/')){
    const entry=path==='/'?'index.html':path.slice(1);
    const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml','.ttf':'font/ttf','.mp4':'video/mp4'};
    const type=types[extname(entry)];
    if(!type||!/^[a-zA-Z0-9._-]+$/.test(entry))fail(404,'Page not found.');
    const p=join(ROOT,entry),s=await stat(p).catch(()=>null);
    if(!s?.isFile())fail(404,'Page not found.');
    if(type==='video/mp4'){
      // Mobile Safari requests a byte range before it starts MP4 playback.
      res.setHeader('Accept-Ranges','bytes');
      const range=req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
      if(range){
        const start=range[1]?Number(range[1]):Math.max(0,s.size-Number(range[2]));
        const end=range[1]&&range[2]?Math.min(s.size-1,Number(range[2])):s.size-1;
        if(start>end||!Number.isInteger(start)||start>=s.size){res.writeHead(416,{'Content-Range':'bytes */'+s.size});return res.end()}
        res.writeHead(206,{'Content-Type':type,'Content-Length':end-start+1,'Content-Range':'bytes '+start+'-'+end+'/'+s.size});
        return pipeline(createReadStream(p,{start,end}),res);
      }
    }
    res.writeHead(200,{'Content-Type':type,'Content-Length':s.size,'Cache-Control':/\.(webp|png|ttf)$/.test(entry)?'public, max-age=86400':'no-cache'});
    return pipeline(createReadStream(p),res);
  }
  res.setHeader('Cache-Control','private, no-store');
  const owner=session(req,res);
  if(req.method==='GET'&&path==='/api/jobs'){
    return json(res,{now:Date.now(),maxLogo:MAX_LOGO,maxVideo:MAX_VIDEO,jobs:all(owner).filter(j=>j.state!=='uploading'&&(!j.expires||j.expires>Date.now())).map(view)});
  }
  if(req.method==='POST'&&['/api/logo','/api/video','/api/compress'].includes(path))return upload(req,res,owner,path.slice(5));
  const [, ,action,id]=path.split('/');
  if(req.method==='GET'&&action==='poster'){
    const l=logos.get(id);
    if(!l?.poster||l.owner!==owner||l.expires<=Date.now())fail(404,'Preview expired.');
    res.setHeader('Content-Type','image/png');
    return pipeline(createReadStream(l.poster),res);
  }
  const j=jobs.get(id);
  if(req.method==='DELETE'&&action==='jobs'&&j?.owner===owner&&req.headers['x-studio']==='1'){
    await erase(j);return json(res,{ok:true});
  }
  if(req.method==='GET'&&['download','zip'].includes(action)){
    const ids=(id||'').split(',');
    const entries=ids.map(i=>jobs.get(i));
    if(entries.length>20||new Set(ids).size!==ids.length||entries.some(item=>!item||item.owner!==owner||item.state!=='ready'||item.removed||item.expires<=Date.now()))
      fail(404,'This download is unavailable or expired.');
    for(const item of entries)item.readers++;
    try{
      if(action==='zip'){
        res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':downloadHeader('All-Updates.zip')});
        return await pipeline(archive(entries),res);
      }
      if(!j)fail(404,'File not found.');
      res.writeHead(200,{'Content-Type':mime(j.ext),'Content-Length':j.size,'Content-Disposition':downloadHeader(j.filename)});
      return await pipeline(createReadStream(j.path),res);
    }finally{
      for(const item of entries){item.readers--;if(item.removed)await erase(item)}
    }
  }
  fail(404,'Not found.');
}
await checkBinaries().catch(()=>{console.error('Install FFmpeg and FFprobe, then reopen your terminal. See README.md.');process.exit(1)});
await mkdir(TEMP,{recursive:true,mode:0o700});
let initialized=false;
const server=http.createServer((req,res)=>{
  if(!initialized)return json(res,{error:'Studio starting. Please retry.'},503);
  route(req,res).catch(e=>{
    if(res.headersSent||res.destroyed){res.destroy();return}
    const expected=e.status||e instanceof MediaError;
    if(!expected)console.warn(e.message);
    json(res,{error:expected?e.message:'The server could not finish this request. Please retry.'},e.status||(expected?422:500));
  });
});
server.requestTimeout=900000;
server.headersTimeout=30000;
server.listen(PORT,process.env.HOST||'0.0.0.0',async()=>{
  // Only this instance's own randomized temporary media are removed on restart.
  for(const f of await readdir(TEMP))if(/^[\da-f]{36}\.(source|result|png|webp|webm|mp4)$/.test(f))await remove(join(TEMP,f));
  initialized=true;
  setInterval(()=>cleanup().catch(e=>console.warn(e.message)),1000).unref();
  console.log('All Updates Logo Studio • http://localhost:'+server.address().port);
});
