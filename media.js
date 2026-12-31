import {optimizePNG} from './png.js';
import {spawn} from 'node:child_process';
import {stat,readFile,writeFile} from 'node:fs/promises';
import {crc32} from 'node:zlib';

const ffmpeg=process.env.FFMPEG_PATH||'ffmpeg';
const ffprobe=process.env.FFPROBE_PATH||'ffprobe';
const threads=String(Math.max(1,Math.min(16,parseInt(process.env.FFMPEG_THREADS)||3)));
const safeInput=['-protocol_whitelist','file','-format_whitelist','mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,png_pipe,jpeg_pipe,webp_pipe,gif'];
const runOptions=['-hide_banner','-nostdin','-y','-v','error','-filter_threads','2','-filter_complex_threads','2','-progress','pipe:1'];
const audioAAC=['-c:a','aac','-b:a','192k'];
const formats={'.m4v':'video/mp4','.mkv':'video/x-matroska','.avi':'video/x-msvideo','.jpeg':'image/jpeg','.mp4':'video/mp4','.mov':'video/quicktime','.webm':'video/webm','.gif':'image/gif','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'};
export const mime=extension=>formats[extension]||'application/octet-stream';

export class MediaError extends Error {}
function execute(bin,args,{signal,limit=30000,onTime}={}) {
  return new Promise((resolve,reject)=>{
    const child=spawn(bin,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});
    let out='',err='',timedOut=false;
    const stop=()=>child.kill('SIGKILL');
    const timer=setTimeout(()=>{timedOut=true;stop()},limit);
    signal?.addEventListener('abort',stop,{once:true});
    if(signal?.aborted)stop();
    child.stdout.on('data',b=>{
      if(!onTime){if(out.length<500000)out+=b;return}
      out+=b;
      const lines=out.split('\n');out=lines.pop();
      for(const line of lines)if(line.startsWith('out_time_us='))onTime(Number(line.slice(12))/1e6);
    });
    child.stderr.on('data',b=>{err=(err+b).slice(-2000)});
    child.on('error',reject);
    child.on('close',code=>{
      signal?.removeEventListener('abort',stop);
      clearTimeout(timer);
      if(timedOut)return reject(new MediaError('Processing timed out. Try a smaller file or Fast mode.'));
      if(code!==0)return reject(new Error(err||'Media process stopped.'));
      resolve(out);
    });
  });
}
export async function checkBinaries(){
  await Promise.all([execute(ffmpeg,['-version']),execute(ffprobe,['-version'])]);
}
export async function probe(file,logo=false,signal){
  let data;
  try{
    data=JSON.parse(await execute(ffprobe,['-v','error',...safeInput,'-show_entries',
      'stream=index,codec_type,codec_name,width,height,pix_fmt,avg_frame_rate,duration,nb_frames,sample_aspect_ratio:stream_disposition=attached_pic:stream_tags=alpha_mode:stream_side_data=rotation:format=format_name,duration','-of','json',file],{signal,limit:20000}));
  }catch{throw new MediaError('Cannot read this file. Choose a supported, playable file.')}
  const v=data.streams.find(x=>x.codec_type==='video'&&!x.disposition?.attached_pic);
  const a=data.streams.find(x=>x.codec_type==='audio');
  const type=data.format?.format_name||'';
  const still=['png_pipe','jpeg_pipe','webp_pipe'].includes(type);
  if(!v||!v.width||!v.height||(!logo&&(still||type==='gif')))throw new MediaError(logo?'Choose an image or a video logo.':'Choose a video file.');
  const pixels=v.width*v.height;
  if(Math.max(v.width,v.height)>8192||pixels>(still?24000000:9000000))throw new MediaError('Resolution is too large. Use up to 4K video or a 24 MP image.');
  const duration=Number(v.duration)||Number(data.format.duration)||0;
  if(!still&&(!(duration>0)||!isFinite(duration)))throw new MediaError('The video has no readable duration.');
  if(!still&&Math.max(duration,Number(data.format.duration)||0)>180.001)throw new MediaError('Videos must be 3 minutes or shorter.');
  const [n,d]=(v.avg_frame_rate||'0/1').split('/').map(Number);
  if(!still&&n/d>120.01)throw new MediaError('This clip exceeds 120 fps.');
  const rotate=Math.abs(v.side_data_list?.find(i=>i.rotation)?.rotation||0)%180===90;
  const [sn,sd]=(v.sample_aspect_ratio||'1:1').split(':').map(Number);
  const sar=(sn/sd)||1;
  if(sar<.01||sar>100||!Number.isFinite(sar))throw new MediaError('Invalid pixel aspect ratio.');
  const w=rotate?v.height:v.width,h=rotate?v.width:v.height;
  const ext=({png_pipe:'.png',jpeg_pipe:'.jpg',webp_pipe:'.webp',gif:'.gif',avi:'.avi'})[type]||
    (type.includes('matroska')?(['vp9','vp8','av1'].includes(v.codec_name)?'.webm':'.mkv'):['prores','qtrle','png'].includes(v.codec_name)?'.mov':'.mp4');
  const alpha=/^(yuva|gbrap|rgba|bgra|argb|abgr|ya|pal8)/.test(v.pix_fmt)||(v.tags?.alpha_mode==='1'||v.tags?.ALPHA_MODE==='1')||type==='gif';
  return {w,h,ratio:w/h*(rotate?1/sar:sar),duration,audio:a?.codec_name||null,audioCount:data.streams.filter(s=>s.codec_type==='audio').length,still,alpha,ext,codec:v.codec_name,index:v.index};
}
const clamp=(x,min,max,fallback)=>Number.isFinite(x)?Math.max(min,Math.min(max,x)):fallback;
export function settings(o={}){
  return {x:clamp(o.x,0,1,.5),y:clamp(o.y,0,1,.12),size:clamp(o.size,3,100,32),
    opacity:clamp(o.opacity,1,100,100),key:o.key===true,color:/^#[a-f0-9]{6}$/i.test(o.color)?o.color:'#000000',
    tolerance:clamp(o.tolerance,1,60,10),sound:['once','repeat','mute'].includes(o.sound)?o.sound:'once',
    quality:o.quality==='high'?'high':'fast',compact:o.compact===true&&o.metadataOnly!==true,
    metadataOnly:o.metadataOnly===true,stripMetadata:o.stripMetadata===true||o.metadataOnly===true};
}
function input(path,info,loop=false){
  const decoder=info.alpha&&['vp9','vp8'].includes(info.codec)?['-c:v',info.codec==='vp9'?'libvpx-vp9':'libvpx']:[];
  return [...safeInput,...(loop?['-stream_loop','-1']:[]),'-threads',threads,...decoder,'-i',path];
}
function encoder(high,nv=false){
  return nv?['-c:v','h264_nvenc','-preset',high?'p5':'p2','-rc','vbr','-cq',high?'17':'20','-b:v','0']:
    ['-c:v','libx264','-threads',threads,'-preset',high?'veryfast':'superfast','-crf',high?'16':'19'];
}
export async function poster(path,info,target,signal){
  await execute(ffmpeg,[...runOptions,...input(path,info),'-map','0:'+info.index,'-frames:v','1','-vf','scale=640:640:force_original_aspect_ratio=decrease,format=rgba','-threads','1',target],{signal});
}
function overlayGraph(video,logo,o){
  // Normalized travel keeps the same anchor for landscape, portrait and square.
  const fw=Math.min(o.size/100,logo.ratio/video.ratio);
  const width=Math.max(1,Math.round(video.w*fw));
  const height=Math.max(1,Math.round(video.h*fw*video.ratio/logo.ratio));
  let graph='[1:'+logo.index+']setpts=PTS-STARTPTS,scale='+width+':'+height+':flags=bicubic,setsar=1,format=rgba';
  if(o.key){
    // Multiplying with the old alpha also protects partly transparent graphics.
    graph+=',split=3[orig][ak][rgb];[orig]alphaextract[old];[ak]colorkey=0x'+o.color.slice(1)+':'+(o.tolerance/100)+':0.045,alphaextract[new];[old][new]blend=all_mode=multiply[mask];[rgb][mask]alphamerge';
  }
  graph+=',colorchannelmixer=aa='+(o.opacity/100)+'[mark];[0:'+video.index+']pad=ceil(iw/2)*2:ceil(ih/2)*2[base];[base][mark]overlay=x=(W-w)*'+o.x+':y=(H-h)*'+o.y+':eval=init:eof_action=repeat:format=yuv420[v]';
  return graph;
}
export async function watermark(job,video,signal,onTime) {
  const {info:logo,path}=job.logo,o=job.options;
  const out=job.base+'.mp4';
  let graph=overlayGraph(video,logo,o);
  let sound=[];
  if(logo.audio&&o.sound!=='mute'){
    graph+=';[1:a:0]asetpts=PTS-STARTPTS,atrim=duration='+Math.min(video.duration,o.sound==='repeat'?video.duration:logo.duration)+',aresample=48000,volume=0.9[voice]';
    if(video.audio){
      graph+=';[0:a:0]aresample=48000[main];[main][voice]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.96:level=false:latency=1[a]';
    }else graph+=';[voice]anull[a]';
    sound=['-map','[a]',...audioAAC];
  }else if(video.audio){
    sound=['-map','0:a:0',...(video.audio==='aac'?['-c:a','copy']:audioAAC)];
  }
  const render=nv=>execute(ffmpeg,[...runOptions,...input(job.source,video),...input(path,logo,!logo.still),
    '-filter_complex',graph,'-map','[v]',...sound,...encoder(o.quality==='high',nv),...removeTags('.mp4'),
    '-t',String(video.duration),'-pix_fmt','yuv420p','-fps_mode','vfr','-movflags','+faststart',out],
    {signal,onTime,limit:1200000});
  if(process.env.USE_NVENC==='1'){
    try{await render(true)}catch(e){if(signal.aborted||e instanceof MediaError)throw e;await render(false)}
  }else await render(false);
  return {path:out,ext:'.mp4'};
}
// Lossless tag removal for logo images. Move only complete, verified segments.
// Image samples, ICC profiles, transparency and animation timing stay intact.
function checkImage(ok){
  if(!ok)throw new MediaError('Cannot safely remove metadata from this image. Try another copy.');
}
function byteEditor(data){
  let from=0,to=0,changes=0;
  const keep=end=>{
    checkImage(end>=from && end<=data.length);
    if(to!==from)data.copy(data,to,from,end);
    to+=end-from;
    from=end;
  };
  return {
    replace(start,end,replacement){
      checkImage(++changes<=200000 && start<=end && end<=data.length);
      keep(start);
      from=end;
      if(replacement){
        checkImage(replacement.length<=from-to);
        replacement.copy(data,to);
        to+=replacement.length;
      }
    },
    finish(end){
      keep(end);
      return data.subarray(0,to);
    }
  };
}
const exifLabel=Buffer.from('Exif\0\0','ascii');
// Rebuild just the orientation entry. Never carry GPS, serials or thumbnails.
function orientationOnly(payload){
  const t=payload.subarray(payload.subarray(0,6).equals(exifLabel)?6:0);
  if(t.length<8)return null;
  const order=t.toString('latin1',0,2);
  if(order!=='II' && order!=='MM')return null;
  const u16=p=>order==='II'?t.readUInt16LE(p):t.readUInt16BE(p);
  const u32=p=>order==='II'?t.readUInt32LE(p):t.readUInt32BE(p);
  const dir=u32(4);
  if(u16(2)!==42 || dir<8 || dir+2>t.length)return null;
  const count=u16(dir);
  for(let k=0;k<count;k++){
    const pos=dir+2+k*12;
    if(pos+12>t.length)break;
    if(u16(pos)!==274||u16(pos+2)!==3||u32(pos+4)!==1)continue;
    const value=u16(pos+8);
    if(value<2||value>8)return null;
    const clean=Buffer.from('49492a0008000000010012010300010000000000000000000000','hex');
    clean.writeUInt16LE(value,18);
    return clean;
  }
  return null;
}
function cleanPNG(b){
  checkImage(b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')));
  const edit=byteEditor(b);
  const keep=new Set(['IHDR','PLTE','IDAT','IEND','tRNS','iCCP','sRGB','cHRM','gAMA',
    'pHYs','sBIT','bKGD','cICP','mDCV','cLLI','acTL','fcTL','fdAT']);
  let hasPixels=false;
  for(let p=8;p+12<=b.length;){
    const n=b.readUInt32BE(p),end=p+12+n;
    checkImage(end<=b.length);
    const type=b.toString('latin1',p+4,p+8);
    if(type==='IDAT')hasPixels=true;
    if(type==='IEND'){
      checkImage(hasPixels && n===0);
      return edit.finish(end);
    }
    if(type==='eXIf'){
      const t=orientationOnly(b.subarray(p+8,end-4));
      let chunk;
      if(t){
        chunk=Buffer.alloc(12+t.length);
        chunk.writeUInt32BE(t.length);chunk.write('eXIf',4);
        t.copy(chunk,8);
        chunk.writeUInt32BE(crc32(chunk.subarray(4,-4)),chunk.length-4);
      }
      edit.replace(p,end,chunk);
    }else if(!keep.has(type)){
      // Refuse unknown critical chunks. Drop private/text/time ancillary chunks.
      checkImage((b[p+4]&32)!==0);
      edit.replace(p,end);
    }
    p=end;
  }
  checkImage(false);
}
function cleanJPEG(b){
  checkImage(b.length>=4 && b.readUInt16BE(0)===0xffd8);
  const edit=byteEditor(b);
  let p=2,scan=false,hasPixels=false;
  while(p<b.length){
    if(scan){
      p=b.indexOf(255,p);
      checkImage(p>=0);
    }
    const start=p;
    checkImage(b[p]===255);
    while(b[p]===255)p++;
    checkImage(p<b.length);
    const code=b[p++];
    if(code===0xd9){
      checkImage(hasPixels);
      return edit.finish(p);
    }
    if(code===0||code===1||(code>=0xd0&&code<=0xd7))continue;
    checkImage(p+2<=b.length);
    const length=b.readUInt16BE(p),end=p+length;
    checkImage(length>=2 && end<=b.length);
    scan=code===0xda;
    if(scan)hasPixels=true;
    if(code===0xfe || (code>=0xe0 && code<=0xef)){
      const payload=b.subarray(p+2,end);
      const tag=payload.toString('latin1',0,12);
      let replacement;
      if(code===0xe1 && payload.subarray(0,6).equals(exifLabel)){
        const clean=orientationOnly(payload);
        if(clean){
          replacement=Buffer.concat([Buffer.from([255,225,0,0]),exifLabel,clean]);
          replacement.writeUInt16BE(replacement.length-2,2);
        }
      }else if(code===0xe0 && tag.startsWith('JFIF\0') && payload.length>=14){
        // Keep density but discard any JFIF preview thumbnail.
        replacement=Buffer.from(b.subarray(p-2,p+16));
        replacement.writeUInt16BE(16,2);
        replacement.fill(0,16);
      }else if((code===0xe2 && tag==='ICC_PROFILE\0') ||
               (code===0xee && tag.startsWith('Adobe') && payload.length===12)){
        p=end;continue;
      }
      edit.replace(start,end,replacement);
    }
    p=end;
  }
  checkImage(false);
}
function cleanWebP(b){
  checkImage(b.length>=20 && b.toString('latin1',0,4)==='RIFF' && b.toString('latin1',8,12)==='WEBP');
  const end=b.readUInt32LE(4)+8;
  checkImage(end<=b.length);
  const edit=byteEditor(b);
  let p=12,extended=false,orientation=false,pixels=false;
  while(p<end){
    checkImage(p+8<=end);
    const kind=b.toString('latin1',p,p+4),n=b.readUInt32LE(p+4);
    const next=p+8+n+(n&1);
    checkImage(next<=end);
    if(kind==='VP8X'){
      checkImage(p===12&&n===10);
      extended=true;
    }else if(kind==='VP8 '||kind==='VP8L'){
      pixels=true;
    }else if(kind==='EXIF'){
      const clean=orientationOnly(b.subarray(p+8,p+8+n));
      let chunk;
      if(clean){
        orientation=true;
        chunk=Buffer.concat([Buffer.from('EXIF\0\0\0\0','ascii'),clean]);
        chunk.writeUInt32LE(clean.length,4);
      }
      edit.replace(p,next,chunk);
    }else if(kind==='ANIM'||kind==='ANMF'){
      throw new MediaError('Use a GIF or WebM for an animated logo. Animated WebP is unsupported.');
    }else if(kind!=='ICCP'&&kind!=='ALPH')edit.replace(p,next);
    p=next;
  }
  checkImage(pixels);
  const out=edit.finish(end);
  out.writeUInt32LE(out.length-8,4);
  if(extended)out[20]=(out[20]&~0x0c)|(orientation?0x08:0);
  return out;
}
function cleanGIF(b){
  checkImage(b.length>=14 && ['GIF87a','GIF89a'].includes(b.toString('latin1',0,6)));
  const edit=byteEditor(b);
  const palette=flags=>(flags&128)?3*(2**((flags&7)+1)):0;
  let p=13+palette(b[10]),frames=0;
  const blocks=()=>{
    while(p<b.length){
      const n=b[p++];
      if(!n)return;
      p+=n;
    }
    checkImage(false);
  };
  while(p<b.length){
    const start=p,code=b[p++];
    if(code===0x3b){checkImage(frames>0);return edit.finish(p)}
    if(code===0x2c){
      checkImage(p+9<=b.length);
      p+=9+palette(b[p+8])+1;
      blocks();frames++;continue;
    }
    checkImage(code===0x21 && p<b.length);
    const label=b[p++];
    const app=label===0xff?b.toString('latin1',p+1,p+12):'';
    blocks();
    // Preserve graphic controls, plain-text rendering and the animation loop.
    if(label===0xf9||label===0x01||app==='NETSCAPE2.0'||app==='ANIMEXTS1.0'||app==='ICCRGBG1012')continue;
    edit.replace(start,p);
  }
  checkImage(false);
}
const imageCleaners={'.png':cleanPNG,'.jpg':cleanJPEG,'.webp':cleanWebP,'.gif':cleanGIF};

async function cleanImage(job,info,signal,optimize){
  const ext=info.ext;
  // Use the server's monitored temp paths. Avoid image extensions for JPEG
  // and GIF so the probe detects their bytes instead of assuming a PNG sequence.
  const path=job.base+(['.webp','.png'].includes(ext)?ext:'.mp4');
  let input=job.source;
  if(optimize&&ext==='.png'&&await optimizePNG(job.source,path,job.bytes,signal))input=path;
  const raw=await readFile(input,{signal});
  const cleaned=imageCleaners[ext](raw);
  signal.throwIfAborted();
  await writeFile(path,cleaned,{signal,mode:0o600});
  return {path,ext:ext==='.jpg' && job.originalExt==='.jpeg'?'.jpeg':ext};
}

// Drop descriptive tags on both the container and individual tracks. Keep
// playback information (rotation, color, sample aspect ratio and alpha).
function removeTags(ext,hasAlpha=false){
  const flags=['-map_metadata','-1','-map_metadata:s','-1','-map_chapters','-1',
    '-fflags','+bitexact'];
  if(['.mp4','.mov','.m4v'].includes(ext))flags.push('-write_tmcd','0');
  if(hasAlpha && (ext==='.webm'||ext==='.mkv'))flags.push('-metadata:s:v:0','alpha_mode=1');
  return flags;
}
const muxers={'.mp4':'mp4','.m4v':'mp4','.mov':'mov','.webm':'webm','.mkv':'matroska','.avi':'avi'};
async function cleanVideo(job,info,signal,onTime){
  const requested=job.originalExt;
  let ext=info.ext;
  if(['.mp4','.mov'].includes(ext)&&['.mp4','.mov','.m4v'].includes(requested))ext=requested;
  if(['.mkv','.webm'].includes(ext)&&requested==='.mkv')ext=requested;
  const format=muxers[ext];
  if(!format)throw new MediaError('Cannot clean this container without re-encoding.');
  const path=job.base+(['.mkv','.webm'].includes(ext)?'.webm':'.mp4');
  const muxOptions=['mp4','mov'].includes(format)?['-movflags','+faststart']:
    ['webm','matroska'].includes(format)?['-copyts']:[];
  // Remux packets, with no filters or encoders. Exclude attached thumbnails,
  // timed metadata/data tracks, chapter markers and file attachments.
  try{
    await execute(ffmpeg,[...runOptions,...safeInput,'-i',job.source,
      '-map','0:V','-map','0:a?','-map','0:s?','-c','copy',
      ...removeTags(ext,info.alpha),...muxOptions,'-f',format,path],
      {signal,onTime,limit:300000});
  }catch(e){
    if(signal.aborted||e instanceof MediaError)throw e;
    throw new MediaError('Could not remove tags without changing this file’s media. Try a compatible container.');
  }
  const checked=await probe(path,true,signal);
  if(checked.w!==info.w||checked.h!==info.h||checked.codec!==info.codec||
     checked.audio!==info.audio||checked.audioCount!==info.audioCount||
     (info.alpha&&!checked.alpha)||Math.abs(checked.duration-info.duration)>.25){
    throw new MediaError('Could not preserve the video, sound or transparency. No file was returned.');
  }
  return {path,ext};
}
async function cleanWithoutEncoding(job,info,signal,onTime,optimize=false){
  if(imageCleaners[info.ext])return cleanImage(job,info,signal,optimize);
  return cleanVideo(job,info,signal,onTime);
}
export async function compress(job,info,signal,onTime){
  const {compact,stripMetadata,metadataOnly}=job.options;
  if(metadataOnly || (stripMetadata&&!compact)){
    return cleanWithoutEncoding(job,info,signal,onTime,!metadataOnly);
  }
  const result=await compressNormally(job,info,signal,onTime);
  // If a conversion cannot save space, clean the source instead of giving
  // back a smaller file that still contains the original tags.
  if(result.unchanged && stripMetadata)return cleanWithoutEncoding(job,info,signal,onTime);
  return result;
}

async function compressNormally(job,info,signal,onTime){
  const {compact}=job.options;
  const original={path:job.source,ext:job.originalExt||info.ext,unchanged:true};
  let args,ext;
  if(info.still){
    if(!compact){
      if(info.ext!=='.png')return original;
      const path=job.base+'.png';
      const smaller=await optimizePNG(job.source,path,job.bytes,signal);
      return smaller?{path,ext:'.png'}:original;
    }
    ext='.webp';
    args=['-frames:v','1','-c:v','libwebp','-lossless','0','-quality','87','-compression_level','5','-pix_fmt','yuva420p'];
  }else if(!compact){
    // Preserve compressed packets. Skip formats whose remux could drop alpha or timing.
    if(info.ext!=='.mp4'||info.alpha||!['h264','hevc','av1'].includes(info.codec))return original;
    ext='.mp4';args=['-c','copy','-map_metadata','0','-movflags','+faststart'];
  }else if(info.alpha){
    ext='.webm';args=['-c:v','libvpx-vp9','-pix_fmt','yuva420p','-auto-alt-ref','0','-cpu-used','5','-deadline','realtime','-row-mt','1','-threads',threads,'-b:v','0','-crf','25','-c:a','libopus','-b:a','160k'];
  }else{
    ext='.mp4';args=['-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2','-c:v','libx264','-threads',threads,'-preset','veryfast','-crf','21','-pix_fmt','yuv420p',...(info.audio==='aac'?['-c:a','copy']:audioAAC),'-movflags','+faststart'];
  }
  const path=job.base+ext;
  await execute(ffmpeg,[...runOptions,...input(job.source,info),'-map','0:'+info.index,'-map','0:a?',...args,
    ...(job.options.stripMetadata?removeTags(ext,info.alpha):[]),path],{signal,onTime,limit:1200000});
  if((await stat(path)).size>=job.bytes)return original;
  return {path,ext};
}
