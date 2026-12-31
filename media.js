import {optimizePNG} from './png.js';
import {spawn} from 'node:child_process';
import {stat} from 'node:fs/promises';

const ffmpeg=process.env.FFMPEG_PATH||'ffmpeg';
const ffprobe=process.env.FFPROBE_PATH||'ffprobe';
const threads=String(Math.max(1,Math.min(16,parseInt(process.env.FFMPEG_THREADS)||3)));
const safeInput=['-protocol_whitelist','file','-format_whitelist','mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,png_pipe,jpeg_pipe,webp_pipe,gif'];
const runOptions=['-hide_banner','-nostdin','-y','-v','error','-filter_threads','2','-filter_complex_threads','2','-progress','pipe:1'];
const audioAAC=['-c:a','aac','-b:a','192k'];
const formats={'.mp4':'video/mp4','.mov':'video/quicktime','.webm':'video/webm','.gif':'image/gif','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'};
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
  const alpha=/^(yuva|gbrap|rgba|bgra|argb|abgr|ya|pal8)/.test(v.pix_fmt)||v.tags?.alpha_mode==='1'||type==='gif';
  return {w,h,ratio:w/h*(rotate?1/sar:sar),duration,audio:a?.codec_name||null,still,alpha,ext,codec:v.codec_name,index:v.index};
}
const clamp=(x,min,max,fallback)=>Number.isFinite(x)?Math.max(min,Math.min(max,x)):fallback;
export function settings(o={}){
  return {x:clamp(o.x,0,1,.5),y:clamp(o.y,0,1,.12),size:clamp(o.size,3,100,32),
    opacity:clamp(o.opacity,1,100,100),key:o.key===true,color:/^#[a-f0-9]{6}$/i.test(o.color)?o.color:'#000000',
    tolerance:clamp(o.tolerance,1,60,10),sound:['once','repeat','mute'].includes(o.sound)?o.sound:'once',
    quality:o.quality==='high'?'high':'fast',compact:o.compact===true};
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
    '-filter_complex',graph,'-map','[v]',...sound,...encoder(o.quality==='high',nv),
    '-t',String(video.duration),'-pix_fmt','yuv420p','-fps_mode','vfr','-movflags','+faststart',out],
    {signal,onTime,limit:1200000});
  if(process.env.USE_NVENC==='1'){
    try{await render(true)}catch(e){if(signal.aborted||e instanceof MediaError)throw e;await render(false)}
  }else await render(false);
  return {path:out,ext:'.mp4'};
}
export async function compress(job,info,signal,onTime){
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
    ext='.mp4';args=['-c','copy','-map_metadata','-1','-movflags','+faststart'];
  }else if(info.alpha){
    ext='.webm';args=['-c:v','libvpx-vp9','-pix_fmt','yuva420p','-auto-alt-ref','0','-cpu-used','5','-deadline','realtime','-row-mt','1','-threads',threads,'-b:v','0','-crf','25','-c:a','libopus','-b:a','160k'];
  }else{
    ext='.mp4';args=['-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2','-c:v','libx264','-threads',threads,'-preset','veryfast','-crf','21','-pix_fmt','yuv420p',...(info.audio==='aac'?['-c:a','copy']:audioAAC),'-movflags','+faststart'];
  }
  const path=job.base+ext;
  await execute(ffmpeg,[...runOptions,...input(job.source,info),'-map','0:'+info.index,'-map','0:a?',...args,path],{signal,onTime,limit:1200000});
  if((await stat(path)).size>=job.bytes)return original;
  return {path,ext};
}
