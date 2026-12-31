const $=id=>document.getElementById(id);
const icon=name=>'<svg class="icon" aria-hidden="true"><use href="icons.svg#'+name+'"/></svg>';
document.querySelectorAll('[data-icon]').forEach(el=>{if(el.id)el.innerHTML=icon(el.dataset.icon);else el.outerHTML=icon(el.dataset.icon)});
const clamp=(n,min=0,max=1)=>Math.max(min,Math.min(n,max));
const bytes=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':n>=1024?(n/1024).toFixed(1)+' KB':n+' B';
const time=n=>Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0');
const escapeText=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const pickFile=id=>{$(id).value='';$(id).click()};
const setIcon=(id,name)=>$(id).innerHTML=icon(name);
const pressed=(el,on)=>el.setAttribute('aria-pressed',String(on));
const reels=9/16;
const defaults=()=>({x:.5,y:.12,size:32,opacity:100,key:false,color:'#000000',tolerance:10,sound:'once',quality:'fast'});
const videoTypes=/\.(mp4|m4v|mov|webm|mkv|avi)$/i;
const imageTypes=/\.(png|jpe?g|gif|webp)$/i;
let preset=defaults(),logo,changed=true,noticeTimer,aspect=reels,localVideo,loading=false;
let mode='video',compact=false,busy=false,serverJobs=[],clockDelta=0,previewRatio=null;
let metadataOnly=false,stripMetadata=false;
let maxVideo=512*1048576,maxLogo=100*1048576,remote,requestId=0;
const batch={video:[],compress:[]};
const film=$('film'),surface=$('surface'),ctx=surface.getContext('2d',{willReadFrequently:true});
const mark=$('mark'),stage=$('stage');
function toast(message){
 clearTimeout(noticeTimer);$('notice').textContent=message;$('notice').hidden=false;
 noticeTimer=setTimeout(()=>$('notice').hidden=true,4800);
}
function range(id,value){
 const el=$(id);el.value=value;
 el.style.setProperty('--p',(el.value-el.min)/(el.max-el.min)*100+'%');
 if($(id+'Val'))$(id+'Val').textContent=el.value+'%';
}
function dirty(){
 changed=true;
 $('save').innerHTML=icon('Save')+'Save placement';
 $('auto').checked=false;
}
function saved(){
 changed=false;$('save').innerHTML=icon('Check')+'Placement saved';
}
function storage(action,value){
 return new Promise((resolve,reject)=>{
   const open=indexedDB.open('AllUpdatesLogoStudio',1);
   open.onupgradeneeded=()=>open.result.createObjectStore('settings');
   open.onerror=()=>reject(open.error);
   open.onsuccess=()=>{
     const db=open.result;
     const tx=db.transaction('settings',action==='get'?'readonly':'readwrite');
     const store=tx.objectStore('settings');
     const op=action==='put'?store.put(value,'preset'):store[action]('preset');
     tx.oncomplete=()=>{resolve(op.result);db.close()};
     tx.onabort=tx.onerror=()=>{db.close();reject(tx.error)};
   };
 });
}
async function savePreset(automatic=true){
 if(!logo||loading)throw Error('Please wait for the logo to load.');
 const original=logo;
 const values=JSON.stringify(preset);
 await storage('put',{file:logo.sample?null:logo.file,preset:{...preset},automatic});
 if(logo===original&&JSON.stringify(preset)===values){
   saved();$('auto').checked=automatic;
 }
}
$('save').onclick=async()=>{
 try{await savePreset();toast('Saved on this device. New videos will start automatically.')}
 catch{toast('Could not save in this browser. You can still export manually.')}
};
$('auto').onchange=async()=>{
 if(!changed||$('auto').checked){
  try{await savePreset($('auto').checked)}
  catch{$('auto').checked=false;toast('Saving is unavailable. Use the start button instead.')}
 }
};
$('reset').onclick=async()=>{
 if(loading)return;
 if((!logo?.sample||!changed)&&!confirm('Clear your saved settings and restore the sample logo?'))return;
 try{await storage('delete')}catch{toast('Your previous preset could not be removed.')}
 preset=defaults();$('auto').checked=false;ratioPicker.value=String(reels);applyPreviewRatio();
 await loadLogo(null);sync();dirty();
};
const points=[];
for(const [i,v] of ['Top','Middle','Bottom'].entries()){
 for(const [k,h] of ['left','center','right'].entries()){
   const el=document.createElement('button');
   const p={x:[.05,.5,.95][k],y:[.12,.5,.88][i],name:i===1&&k===1?'Center':v+' '+h,el};
   el.title=p.name;el.setAttribute('aria-label',p.name);
   el.onclick=()=>{preset.x=p.x;preset.y=p.y;position();dirty()};
   $('anchors').append(el);points.push(p);
 }
}
function dimensions(){
 const w=Math.min(preset.size/100,(logo?.ratio||4.124)/aspect);
 const h=w*aspect/(logo?.ratio||4.124);
 return {w,h,x:preset.x*(1-w),y:preset.y*(1-h)};
}
function position(){
 const {w,h,x,y}=dimensions();
 Object.assign(mark.style,{width:w*100+'%',height:h*100+'%',left:x*100+'%',top:y*100+'%'});
 surface.style.opacity=preset.opacity/100;
 let title='Custom';
 for(const p of points){
  const matches=Math.abs(p.x-preset.x)<.001&&Math.abs(p.y-preset.y)<.001;
  pressed(p.el,matches);if(matches)title=p.name;
 }
 $('positionName').textContent=title;
}
let drag;
mark.addEventListener('pointerdown',e=>{
 if(e.button!==0||drag)return;
 e.preventDefault();mark.setPointerCapture(e.pointerId);
 drag={id:e.pointerId,cx:e.clientX,cy:e.clientY,rect:stage.getBoundingClientRect(),initial:dimensions(),handle:e.target.dataset.handle};
});
mark.addEventListener('pointermove',e=>{
 if(!drag||e.pointerId!==drag.id)return;
 const {cx,cy,rect,initial:r,handle}=drag;
 const dx=(e.clientX-cx)/rect.width,dy=(e.clientY-cy)/rect.height;
 if(!handle){
  preset.x=clamp((r.x+dx)/Math.max(.0001,1-r.w));preset.y=clamp((r.y+dy)/Math.max(.0001,1-r.h));
 }else{
  const right=handle.endsWith('e'),down=handle.startsWith('s');
  const ratio=r.h/r.w;
  const shift=((right?dx:-dx)+ratio*(down?dy:-dy)*rect.height**2/rect.width**2)/(1+(ratio*rect.height/rect.width)**2);
  preset.size=clamp(Math.round((r.w+shift)*100),3,100);
  const {w,h}=dimensions();
  preset.x=clamp((r.x+(right?0:r.w-w))/Math.max(.0001,1-w));preset.y=clamp((r.y+(down?0:r.h-h))/Math.max(.0001,1-h));
  range('size',preset.size);
 }
 position();dirty();
});
mark.onlostpointercapture=()=>drag=null;
mark.onkeydown=e=>{
 const delta={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];
 if(!delta)return;
 e.preventDefault();const step=e.shiftKey ? .05 : .005;
 preset.x=clamp(preset.x+delta[0]*step);preset.y=clamp(preset.y+delta[1]*step);position();dirty();
};
function sync(){
 for(const name of ['size','opacity','tolerance'])range(name,preset[name]);
 for(const name of ['sound','color','quality'])$(name).value=preset[name];
 $('remove').setAttribute('aria-checked',String(preset.key));$('keyOptions').hidden=!preset.key;
 position();draw();
}
for(const id of ['size','opacity','tolerance','color','sound','quality']){
 $(id).oninput=()=>{
   preset[id]=['size','opacity','tolerance'].includes(id)?Number($(id).value):$(id).value;
   if(id==='sound')syncAudio();
   sync();dirty();
 };
}
function draw(){
 if(!logo)return;
 const {width:w,height:h}=surface;
 ctx.clearRect(0,0,w,h);
 ctx.drawImage(logo.media,0,0,w,h);
 if(preset.key){
  const frame=ctx.getImageData(0,0,w,h),d=frame.data,c=parseInt(preset.color.slice(1),16);
  const red=c>>16,green=c>>8&255,blue=c&255;
  for(let i=0;i<d.length;i+=4){
   const diff=Math.sqrt(((d[i]-red)**2+(d[i+1]-green)**2+(d[i+2]-blue)**2)/(3*255*255));
   d[i+3]*=clamp((diff-preset.tolerance/100)/.045);
  }
  ctx.putImageData(frame,0,0);
 }
}
function autoColor(){
 if(!logo)return;
 const {width:w,height:h}=surface;
 ctx.clearRect(0,0,w,h);ctx.drawImage(logo.media,0,0,w,h);
 const samples=[[.02,.02],[.98,.02],[.02,.98],[.98,.98],[.5,.02],[.5,.98]].map(([x,y])=>ctx.getImageData(Math.floor(x*w),Math.floor(y*h),1,1).data);
 const score=p=>samples.reduce((n,q)=>n+Math.abs(q[0]-p[0])+Math.abs(q[1]-p[1])+Math.abs(q[2]-p[2]),0);
 const pick=samples.sort((a,b)=>score(a)-score(b))[0];
 preset.color='#'+[...pick].slice(0,3).map(x=>x.toString(16).padStart(2,'0')).join('');
}
$('remove').onclick=()=>{preset.key=!preset.key;if(preset.key)autoColor();sync();dirty()};
$('pick').onclick=()=>{autoColor();sync();dirty()};
function decode(url,video){
 return new Promise((resolve,reject)=>{
  const el=document.createElement(video?'video':'img');
  const timer=setTimeout(()=>reject(Error('Cannot preview this format.')),10000);
  el[video?'onloadeddata':'onload']=()=>{clearTimeout(timer);resolve(el)};
  el.onerror=()=>{clearTimeout(timer);reject(Error('Cannot preview this format.'))};
  if(video){el.playsInline=true;el.preload='auto';el.loop=true;el.muted=true}
  el.src=url;
 });
}
async function loadLogo(file,restore=false){
 if(loading)return;
 loading=true;
 $('save').disabled=$('replace').disabled=true;
 let url;
 try{
  const sample=!file;
  if(sample)file=new File([await (await fetch('sample.png')).blob()],'All Updates.png',{type:'image/png'});
  if(file.size>maxLogo)throw Error('Logo limit is '+Math.round(maxLogo/1048576)+" MB"+'.');
  const video=videoTypes.test(file.name);
  if(!video&&!imageTypes.test(file.name))throw Error('Choose a PNG, JPG, static WebP, GIF or video logo.');
  url=URL.createObjectURL(file);
  let media,metadata,poster=false;
  try{media=await decode(url,video)}
  catch{
   toast('Preparing a still preview of this logo…');
   metadata=await upload(file,'logo',{poster:true});poster=true;
   media=await decode('/api/poster/'+metadata.id,false);
  }
  if(video&&!poster&&media.duration>180.001)throw Error('Video logos must be 3 minutes or shorter.');
  const w=media.videoWidth||media.naturalWidth,h=media.videoHeight||media.naturalHeight;
  if(!w||!h)throw Error('Could not read logo dimensions.');
  if(logo){logo.media.pause?.();URL.revokeObjectURL(logo.url)}
  const ratio=metadata?.ratio||w/h;
  logo={sample,media,file,url,ratio,video:video&&!poster,poster,animated:video||/\.gif$/i.test(file.name)};
  remote=metadata?{file,...metadata}:null;
  if(!restore){preset.key=false;preset.sound='once';dirty()}
  $('soundRow').hidden=!video;
  $('logoName').textContent=file.name;
  $('logoMeta').textContent=sample?'Sample logo':(poster?'Still preview · ':video?'Video logo · ':'')+bytes(file.size);
  surface.width=Math.max(1,Math.round(Math.min(w,720,480*ratio)));surface.height=Math.max(1,Math.round(surface.width/ratio));
  const thumb=$('thumb');thumb.width=surface.width;thumb.height=surface.height;thumb.getContext('2d').drawImage(media,0,0,thumb.width,thumb.height);
  sync();syncAudio();
  if(!film.paused&&logo.video)media.play().catch(()=>{});
  return true;
 }catch(e){if(url)URL.revokeObjectURL(url);toast(e.message);return false}
 finally{loading=false;$('save').disabled=$('replace').disabled=false}
}
$('replace').onclick=()=>pickFile('logoFile');
$('logoFile').onchange=e=>{if(e.target.files[0])loadLogo(e.target.files[0])};
// The ratio belongs to the preview. Loading a file must never lock it to Source.
const ratioPicker = $('aspect');
const sourceOption = ratioPicker.querySelector('option[value="source"]');
const previewHint = $('sample').closest('.hint');
const pickVideo = $('useLocal');
const useSample = $('useSample');
const fileDetails = document.createElement('div');
const addPreview = document.createElement('button');
let previewFile = null;

const design = document.createElement('style');
design.textContent = `
  #preview .ratio {height:40px; border-color:#514067}
  #aspect {cursor:pointer; min-width:96px; touch-action:manipulation; color:#eee4ff}
  #preview .ratio:focus-within {border-color:#bd93ff; box-shadow:0 0 0 3px #a678ff26}
  #preview .hint {min-height:0; flex:none; gap:10px; padding:12px 0; flex-wrap:wrap}
  #preview .hint>span {flex:1; white-space:nowrap}
  #preview .video-actions {display:flex; align-items:center; flex-wrap:wrap; gap:8px; min-width:0}
  #preview .video-actions button {height:44px; font-size:13px; min-height:44px; padding:0 15px; touch-action:manipulation}
  #preview .video-actions svg {width:17px; height:17px; flex:none}
  #preview #useSample {color:#d1c5e8; padding:0 4px; font-size:12px}
  #preview .file-details {flex:none; font-size:12px; color:#bbb4cc; line-height:1.4; padding:0 0 13px; overflow-wrap:anywhere}
  #preview .file-details strong {font-size:13px; display:block; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; margin-bottom:3px}
  #preview .file-details button {text-decoration:underline; color:#cfb1ff; font-size:inherit; padding:0 2px}
  #preview.has-file .hint>span {display:none}
  #preview.has-file .video-actions {width:100%}
  #preview.has-file #useSample {margin-right:auto}
  #preview #viewport.square {aspect-ratio:1/1; max-height:510px}
  #batch #browse {background:linear-gradient(165deg,#a46aff,#7934e6); border:1px solid #b48aff; color:white; min-height:46px; border-radius:12px; box-shadow:inset 0 1px 1px #ffffff42, 0 4px 14px #7e3cf12c}
  #batch #browse:hover {filter:brightness(1.1)}
  @media(max-width:680px){
    #preview .video-actions button {padding:0 12px}
    #preview .video-actions {gap:6px}
    #preview.has-file .video-actions {display:grid; grid-template-columns:1fr 1fr}
    #preview.has-file #useSample {grid-column:1/-1; grid-row:2; justify-self:center; margin:0; height:32px; min-height:32px}
    #preview.has-file .video-actions button:not(#useSample) {padding:0 6px; font-size:12px; gap:5px}
    #preview .ratio {height:42px}
    #batch #browse {width:100%}
    #preview.large .file-details {display:none}
  }
  @media(max-width:375px){
    #preview .ratio svg:first-child {display:none}
    #preview #aspect {padding-left:9px; min-width:76px}
    #preview .bar .inline {gap:4px}
    #preview.has-file .video-actions button:not(#useSample) svg {display:none}
  }
`;
document.head.append(design);
const actions = document.createElement('div');
actions.className = 'video-actions';
pickVideo.className = 'primary';
pickVideo.title = 'Choose a video from your phone or computer for a local preview';
useSample.innerHTML = icon('RotateCcw') + 'Use sample';
addPreview.className = 'border';
addPreview.innerHTML = icon('Plus') + 'Add to batch';
actions.append(useSample, pickVideo, addPreview);
$('previewMenu').remove();
$('sample').replaceWith(actions);
fileDetails.className = 'file-details';
fileDetails.setAttribute('aria-live','polite');
previewHint.after(fileDetails);
$('browse').innerHTML = icon('CloudUpload') + '<span>Choose videos</span>';
const helpParagraph = $('guide').querySelectorAll('p')[1];
if (helpParagraph) helpParagraph.textContent = 'Tap Upload video to preview your own clip on this device. The preview starts at 9:16. Change the ratio anytime, or choose Source to see the original frame. Exports keep the original frame. Drag the logo, pull a corner or tap a position. Save placement keeps your logo and settings in this browser. Use Add to batch to export your preview clip.';

function updatePreviewInfo(){
  $('preview').classList.toggle('has-file', !!previewFile);
  fileDetails.hidden = useSample.hidden = addPreview.hidden = !previewFile;
  pickVideo.innerHTML = icon('Upload') + (previewFile ? 'Change video' : 'Upload video');
  fileDetails.replaceChildren();
  if (!previewFile) return;
  const filename = document.createElement('strong');
  filename.textContent = previewFile.name;
  filename.title = previewFile.name;
  fileDetails.append(filename);
  if (!previewRatio) return;
  fileDetails.append(film.videoWidth + ' × ' + film.videoHeight);
  if (Math.abs(aspect - previewRatio) > .002) {
    const original = document.createElement('button');
    original.type = 'button';
    original.textContent = 'View original';
    original.onclick = () => {ratioPicker.value = 'source'; applyPreviewRatio()};
    fileDetails.append(' · Preview cropped. Export keeps the full frame. ',original);
  } else {
    fileDetails.append(' · Full frame');
  }
}
function setAspect(n){
  if (!Number.isFinite(n) || n <= 0) return;
  aspect = n;
  stage.style.setProperty('--aspect',String(n));
  $('viewport').classList.toggle('portrait',n<1);
  $('viewport').classList.toggle('square',n===1);
  position();
}
function applyPreviewRatio(){
  const n = ratioPicker.value === 'source' ? (previewRatio || reels) : Number(ratioPicker.value);
  // Switching the preview shape must not replace or seek a user's video.
  if (!localVideo) {
    const portrait = n < 1;
    const src = portrait ? 'reels.mp4' : 'sample.mp4';
    if (film.getAttribute('src') !== src) {
      film.pause();
      film.poster = portrait ? 'reels.webp' : 'coast.webp';
      film.src = src;
    }
  }
  setAspect(n);
  updatePreviewInfo();
}
ratioPicker.disabled = false;
ratioPicker.value = String(reels);
sourceOption.hidden = sourceOption.disabled = true;
ratioPicker.addEventListener('change',applyPreviewRatio);
window.addEventListener('resize',()=>setAspect(aspect));
pickVideo.onclick = () => pickFile('sourceFile');
useSample.onclick = () => choosePreview();
$('sourceFile').onchange = e => {
  const file = e.target.files[0];
  if (file) choosePreview(file);
  e.target.value = '';
};
addPreview.onclick = () => {
  if (!previewFile || mode !== 'video') return;
  if (busy) return toast('Please wait for the current uploads to finish.');
  if (!batch.video.some(item=>item.file===previewFile)) addFiles([previewFile]);
  if ($('preview').classList.contains('large')) expand();
  $('batch').scrollIntoView({behavior:'smooth', block:'start'});
};
function choosePreview(file){
  if (file && (!file.size || !(videoTypes.test(file.name) || file.type.startsWith('video/')))) {
    toast('Choose a playable video file.');
    return;
  }
  film.pause();
  const previous = localVideo;
  previewFile = file || null;
  previewRatio = null;
  localVideo = file ? URL.createObjectURL(file) : null;
  if (!file || ratioPicker.value === 'source') ratioPicker.value = String(reels);
  sourceOption.disabled = sourceOption.hidden = !file;
  film.preload = file ? 'auto' : 'metadata';
  if (file) film.removeAttribute('poster');
  else film.poster = 'reels.webp';
  film.src = localVideo || 'reels.mp4';
  if (previous) URL.revokeObjectURL(previous);
  $('elapsed').textContent = '0:00';
  $('duration').textContent = '0:00';
  range('seek',0);
  applyPreviewRatio();
}
film.onerror = () => {
  if (localVideo && film.error) {
    choosePreview();
    toast('This browser cannot preview that codec. You can still upload the original for export.');
  }
};
film.onloadedmetadata = () => {
  if (localVideo && film.currentSrc !== localVideo) return;
  if (localVideo && film.videoWidth && film.videoHeight) {
    previewRatio = film.videoWidth / film.videoHeight;
    // Metadata can arrive after a tap. Only follow it for an explicit Source choice.
    if (ratioPicker.value === 'source') setAspect(previewRatio);
    updatePreviewInfo();
    // Ask mobile browsers to paint a frame even before the user taps Play.
    if (film.paused && !film.currentTime && film.duration > .1) {
      try {film.currentTime = .01} catch {}
    }
  }
  $('duration').textContent = time(Number.isFinite(film.duration) ? film.duration : 0);
  range('seek',0);
};
updatePreviewInfo();
function syncAudio(){
 if(logo?.video){
  logo.media.muted=film.muted||preset.sound==='mute'||(preset.sound==='once'&&film.currentTime>=logo.media.duration);
  logo.media.volume=.9;
 }
}
function syncMedia(){
 if(!logo?.video||!logo.media.duration)return;
 logo.media.currentTime=film.currentTime%logo.media.duration;
 syncAudio();
}
function play(){
 if(film.paused){
  if(!Number.isFinite(film.duration)&&film.readyState<1)film.load();
  film.play().catch(()=>toast('The browser cannot play this preview.'));
  syncMedia();if(logo?.video)logo.media.play().catch(()=>{});
 }else film.pause();
}
$('play').onclick=play;stage.onclick=e=>{if(e.target===stage)play()};
film.onplay=()=>{setIcon('play','Pause');$('play').setAttribute('aria-label','Pause')};
film.onpause=()=>{setIcon('play','Play');$('play').setAttribute('aria-label','Play');logo?.media.pause?.()};
film.ontimeupdate=()=>{
 range('seek',film.currentTime/(film.duration||8)*1000);
 $('elapsed').textContent=time(film.currentTime);
 syncAudio();
};
film.onseeked=syncMedia;
$('seek').oninput=()=>{if(film.duration)film.currentTime=Number($('seek').value)/1000*film.duration;range('seek',$('seek').value)};
$('volume').onclick=()=>{
 film.muted=!film.muted;syncAudio();
 setIcon('volume',film.muted?'VolumeX':'Volume2');$('volume').setAttribute('aria-label',film.muted?'Unmute':'Mute');
};
function expand(){
 const large=$('preview').classList.toggle('large');
 setIcon('expand',large?'Minimize':'Maximize');$('expand').setAttribute('aria-label',large?'Close full preview':'Expand preview');
}
$('expand').onclick=expand;
window.onkeydown=e=>{if(e.key==='Escape'){if($('preview').classList.contains('large'))expand()}};
let lastDraw=0;
function tick(now){
 if(logo?.animated&&!document.hidden&&now-lastDraw>40&&mode==='video'){draw();lastDraw=now}
 requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

function selectMode(kind){
 mode=kind;
 const video=kind==='video';
 if(!video)film.pause();
 for(const [id,on] of [['watermark',video],['compress',!video]]){
  $(id).classList.toggle('selected',on);pressed($(id),on);
 }
 $('editor').hidden=!video;$('compressPanel').hidden=video;
 $('headline').innerHTML=video?'Logo <em>Studio</em>':'Compress <em>logo</em>';
 $('strap').textContent=video?'Save your logo once. Watermark up to 20 videos at a time.':'Compress your logos, remove personal metadata, or do both.';
 $('batchTitle').textContent=video?'Upload videos':'Upload logos';
 $('dropLabel').textContent=video?'Drop your videos here':'Drop your logos here';
 $('browse').querySelector('span').textContent=video?'Choose videos':'Choose logos';
 $('batchFiles').accept=video?$('sourceFile').accept:$('logoFile').accept;
 setIcon('typeIcon',video?'Clapperboard':'Images');
 $('exportControls').hidden=!video;
 $('autoRow').querySelector('label').hidden=!video;
 $('cleanVideoNote').hidden=!video;
 updateLimits();renderList();renderResults();
}
function updateLimits(){
 $('limits').textContent=mode==='video'?'MP4, MOV, WEBM, MKV or AVI · 3 min max · '+Math.round(maxVideo/1048576)+" MB"+' each':'PNG, JPG, static WebP, GIF or video · 3 min max · '+Math.round(maxLogo/1048576)+" MB"+' each';
}
$('watermark').onclick=()=>selectMode('video');
$('compress').onclick=()=>selectMode('compress');
// Build these controls here so existing installations can keep their HTML and CSS.
const panel=$('compressPanel');
panel.querySelector('h2').innerHTML=icon('Shrink')+'Logo options';
panel.querySelector('.choices').insertAdjacentHTML('beforeend',
 '<button type="button" id="metadataOnly" aria-pressed="false">'+icon('Eraser')+
 '<span><strong>Metadata only</strong><small>Remove personal tags without re-encoding the image, video or audio.</small></span></button>');
$('lossless').querySelector('small').textContent='Keep original quality and sound. File size may stay the same.';
$('compact').querySelector('small').textContent='Re-encode for a smaller file. Quality, format and tags may change.';
panel.insertAdjacentHTML('beforeend',
 '<div class="metaSetting"><div><label for="stripMetadata">Remove metadata</label>'+
 '<small id="metaHint">Remove common tags such as author, location, capture date and comments.</small></div>'+
 '<button type="button" id="stripMetadata" class="toggle" role="switch" aria-checked="false" aria-describedby="metaHint"></button></div>');
$('autoRow').insertAdjacentHTML('afterend','<div id="cleanVideoNote">'+icon('ShieldCheck')+
 '<span>Personal metadata is removed automatically from watermarked videos.</span></div>');
design.textContent+=`
 #compressPanel .choices{grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
 #compressPanel .choices button{padding:19px 17px;gap:12px}
 #compressPanel .choices strong,.metaSetting label{font-size:16px;font-weight:700}
 #compressPanel .choices small,.metaSetting small{display:block;font-size:14px;font-weight:400;line-height:1.45;color:var(--muted);margin-top:5px}
 #compressPanel .choices svg,#cleanVideoNote svg,.metaSetting .toggle{flex-shrink:0}
 .metaSetting{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:18px 3px 0}
 .metaSetting label{cursor:pointer}
 .metaSetting .toggle:disabled{opacity:1;cursor:default}
 #cleanVideoNote:not([hidden]){display:flex;align-items:center;gap:8px;margin-top:11px;font-size:13px;color:var(--muted)}
 #cleanVideoNote svg{height:16px;width:16px;color:var(--violet)}
 @media(max-width:840px){
  #compressPanel .choices{grid-template-columns:1fr;gap:9px}
  #compressPanel .choices button{padding:14px}
  .metaSetting small,#compressPanel .choices small{font-size:13px}
 }
`;
const metaSwitch=$('stripMetadata');
const metaHint=$('metaHint').textContent;
const logoModes=['lossless','compact','metadataOnly'];
function updateLogoOptions(){
 const current=metadataOnly?'metadataOnly':compact?'compact':'lossless';
 for(const id of logoModes)pressed($(id),id===current);
 metaSwitch.setAttribute('aria-checked',String(metadataOnly||stripMetadata));
 metaSwitch.disabled=metadataOnly;
 $('metaHint').textContent=metadataOnly?'Included in Metadata only. Color and orientation details are kept for display.':metaHint;
 renderList();
}
for(const id of logoModes)$(id).onclick=()=>{
 compact=id==='compact';
 metadataOnly=id==='metadataOnly';
 updateLogoOptions();
};
metaSwitch.onclick=()=>{stripMetadata=!stripMetadata;updateLogoOptions()};
const guideText=$('guide').querySelectorAll('p');
guideText[2].textContent+=' Watermarked videos are automatically cleaned of common personal metadata.';
guideText[4].textContent='Open Compress logo. Lossless preserves quality. Smaller file may convert your logo to WebP, MP4 or WebM. Turn on Remove metadata in either mode to strip common personal tags, even when compression saves no space. Choose Metadata only to skip compression. Technical details needed for color, orientation and playback are kept. Cleanup does not hide the original name or text visible in the logo.';
$('help').onclick=()=>$('guide').showModal();$('close').onclick=()=>$('guide').close();
function dropOn(el,fn){
 el.ondragover=e=>{e.preventDefault();el.classList.add('over')};
 el.ondragleave=()=>el.classList.remove('over');
 el.ondrop=e=>{e.preventDefault();el.classList.remove('over');fn([...e.dataTransfer.files])};
}
dropOn($('logoDrop'),items=>{if(items.length)loadLogo(items[0])});
dropOn($('drop'),addFiles);
$('drop').onclick=()=>pickFile('batchFiles');
$('batchFiles').onchange=e=>addFiles([...e.target.files]);
function addFiles(items){
 if(!items.length)return;
 if(busy)return toast('Please wait for the current uploads to finish.');
 const list=batch[mode];
 const active=serverJobs.filter(j=>['queued','processing'].includes(j.state)).length;
 if(list.length+items.length+active>20)return toast('Up to 20 files at a time. You have '+Math.max(0,20-active-list.length)+' slots available.');
 const first=list.length===0;
 for(const file of items){
  const error=!videoTypes.test(file.name)&&!(mode==='compress'&&imageTypes.test(file.name))?'Unsupported file format.':
    !file.size?'Empty file.':file.size>(mode==='video'?maxVideo:maxLogo)?'File too large for this upload.':'';
  list.push({file,error,invalid:!!error});
 }
 renderList();
 const valid=items.find(f=>list.some(r=>r.file===f&&!r.invalid));
 if(!valid)return;
 if(mode==='video'&&first&&valid!==previewFile)choosePreview(valid);
 if(mode==='video'&&!changed&&$('auto').checked)startBatch();
}
function renderList(){
 const list=batch[mode];$('count').textContent=list.length+' / 20';
 $('pending').innerHTML=list.map((r,i)=>'<div class="row '+(r.error?'error':'')+'">'+icon(mode==='video'?'FileVideo':'FileImage')+
  '<div class="summary"><strong>'+escapeText(r.file.name)+'</strong><small>'+escapeText(r.error||r.message||bytes(r.file.size))+'</small>'+
  (r.message?'<div class="barline" style="--p:'+Number(r.progress||0)+'%"></div>':'')+'</div>'+
  (mode==='video'&&!r.invalid?'<button data-see="'+i+'" aria-label="Preview video" title="Preview">'+icon('Eye')+'</button>':'')+
  (!busy?'<button data-remove="'+i+'" aria-label="Remove" title="Remove">'+icon('X')+'</button>':'')+'</div>').join('');
 $('actions').hidden=!list.length;
 $('start').disabled=busy||!list.some(r=>!r.invalid);
 $('clear').disabled=busy;
 $('start').querySelector('span').textContent=busy?'Uploading…':mode==='video'?'Watermark videos':metadataOnly?'Remove metadata':stripMetadata?'Compress & clean':'Compress logos';
}
$('pending').onclick=e=>{
 const el=e.target.closest('button');if(!el)return;
 if(el.hasAttribute('data-see')){
  choosePreview(batch[mode][el.dataset.see].file);$('preview').scrollIntoView({behavior:'smooth',block:'center'});
 }else if(!busy){batch[mode].splice(Number(el.dataset.remove),1);renderList()}
};
$('clear').onclick=()=>{batch[mode]=[];renderList()};
function upload(file,kind,options,onProgress){
 return new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();
  xhr.open('POST','/api/'+kind);
  xhr.setRequestHeader('X-Studio','1');
  xhr.setRequestHeader('X-Name',encodeURIComponent(file.name));
  xhr.setRequestHeader('X-Options',encodeURIComponent(JSON.stringify(options)));
  xhr.setRequestHeader('Content-Type','application/octet-stream');
  xhr.timeout=900000;
  xhr.responseType='json';
  xhr.upload.onprogress=e=>{if(e.lengthComputable)onProgress?.(e.loaded/e.total)};
  xhr.onload=()=>{
   if(xhr.status>=200&&xhr.status<300&&xhr.response?.id)resolve(xhr.response);
   else reject(Object.assign(Error(xhr.response?.error||'Upload failed. Please retry.'),{status:xhr.status}));
  };
  xhr.onerror=xhr.ontimeout=xhr.onabort=()=>reject(Error('Upload interrupted. Check your connection and retry.'));
  xhr.send(file);
 });
}
let logoRequest;
async function ensureLogo(file){
 if(file===remote?.file&&remote.expires>Date.now()+clockDelta+15000)return remote.id;
 if(logoRequest?.file!==file){
  const promise=upload(file,'logo',{}).then(r=>{remote={file,...r};return r.id}).finally(()=>logoRequest=null);
  logoRequest={file,promise};
 }
 return logoRequest.promise;
}
async function startBatch(){
 if(busy)return;
 const type=mode,video=type==='video',list=batch[type];
 if(video&&(!logo||loading))return toast('Please wait for your logo to load.');
 if(video&&logo.sample&&changed&&!confirm('Use the sample All Updates logo for this batch? Choose Cancel to replace it.'))return;
 const options=video?{...preset}:{compact,metadataOnly,stripMetadata:metadataOnly||stripMetadata};
 const file=logo?.file;
 const tasks=list.filter(r=>!r.invalid);
 if(!tasks.length)return;
 busy=true;renderList();
 try{
  if(video){
   for(const r of tasks){r.message='Preparing logo…';r.error=''}renderList();
   await ensureLogo(file);
  }
  const worker=async()=>{
   while(tasks.length){
    const row=tasks.shift();
    try{
     row.error='';row.message='Waiting for a slot…';renderList();
     // Keep most large files on the client instead of staging 20 inputs on disk.
     while(serverJobs.filter(j=>j.state==='queued'||j.state==='processing').length>=4){
      await delay(1000);await refresh();
     }
     let job;
     for(let attempt=0;attempt<2&&!job;attempt++){
      const shared=video?await ensureLogo(file):null;
      row.message='Uploading…';renderList();
      try{
       job=await upload(row.file,type,{...options,logo:shared},amount=>{
        row.progress=Math.round(amount*100);row.message='Uploading '+row.progress+'%';renderList();
       });
      }catch(e){if(video&&e.status===409&&!attempt){remote=null;continue}throw e}
     }
     list.splice(list.indexOf(row),1);
     if(!serverJobs.some(j=>j.id===job.id))serverJobs.push(job);
     renderResults();renderList();
    }catch(e){row.message='';row.error=e.message;renderList()}
   }
  };
  await Promise.all([worker(),worker()]);
 }catch(e){for(const r of tasks){r.message='';r.error=e.message}toast(e.message)}
 finally{busy=false;renderList();refresh().catch(()=>{});}
}
$('start').onclick=startBatch;
function remaining(j){return Math.max(0,Math.ceil((j.expires-Date.now()-clockDelta)/1000))}
function summary(j){
 if(j.state==='error')return escapeText(j.error);
 if(j.state==='ready'){
  const percent=j.bytes?Math.round((1-j.size/j.bytes)*100):0;
  const saving=j.kind!=='compress'?'':j.unchanged?'Original kept · ':percent>0?percent+'% smaller · ':'';
  return saving+bytes(j.size)+' · Expires in <span data-clock="'+j.id+'">'+time(remaining(j))+'</span>';
 }
 return j.state==='queued'?'Queued':'Processing · '+j.progress+'%';
}
let signature='';
function renderResults(){
 const jobs=serverJobs.filter(j=>j.kind===mode&&(!j.expires||remaining(j)>0));
 const sig=mode+JSON.stringify(jobs);
 if(sig===signature)return;
 signature=sig;
 $('results').hidden=!jobs.length;
 const ready=jobs.filter(j=>j.state==='ready').slice(-20);
 $('archive').hidden=ready.length<2;$('archive').href='/api/zip/'+ready.map(j=>j.id).join(',');
 $('archive').innerHTML=icon('FileArchive')+'ZIP ('+ready.length+')';
 $('archive').title='Download up to 20 most recent ready files';
 $('deleteFinished').hidden=!jobs.some(j=>j.expires);
 $('files').innerHTML=jobs.map(j=>{
  const done=j.state==='ready';
  return '<div class="row '+j.state+'">'+icon(done?'CircleCheck':j.state==='error'?'CircleAlert':'Clock')+
   '<div class="summary"><strong>'+escapeText(j.filename||j.name)+'</strong><small>'+summary(j)+'</small>'+
   (j.state==='processing'?'<div class="barline" style="--p:'+j.progress+'%"></div>':'')+'</div>'+
   (done?'<a class="border download" download href="/api/download/'+j.id+'" aria-label="Download">'+icon('Download')+'Download</a>':'')+
   '<button data-delete="'+j.id+'" title="'+(j.expires?'Delete':'Cancel')+'" aria-label="'+(j.expires?'Delete':'Cancel')+'">'+icon(j.expires?'Trash2':'X')+'</button></div>';
 }).join('');
}
async function removeJob(id){
 const response=await fetch('/api/jobs/'+id,{method:'DELETE',headers:{'X-Studio':'1'}});
 if(response.ok||response.status===404){serverJobs=serverJobs.filter(j=>j.id!==id);renderResults()}
 else toast('Could not delete this file. Please retry.');
}
$('files').onclick=e=>{const el=e.target.closest('button');if(el&&confirm('Cancel or delete this file?'))removeJob(el.dataset.delete).catch(()=>toast('Please check your connection.'))};
$('deleteFinished').onclick=async()=>{
 if(!confirm('Delete all finished items in this tab?'))return;
 for(const j of serverJobs.filter(j=>j.kind===mode&&j.expires))await removeJob(j.id);
};
async function refresh(){
 const id=++requestId;
 const response=await fetch('/api/jobs',{cache:'no-store'});
 if(!response.ok)throw Error('Cannot connect to the processing server.');
 const data=await response.json();
 if(id!==requestId)return;
 maxLogo=data.maxLogo;maxVideo=data.maxVideo;
 clockDelta=data.now-Date.now();serverJobs=data.jobs;
 updateLimits();renderResults();
}
async function polling(){
 try{await refresh()}catch{if(!serverJobs.length)toast('Could not reach the server. Retrying…')}
 setTimeout(polling,serverJobs.some(j=>!j.expires)||busy?1100:13000);
}
setInterval(()=>{
 for(const el of document.querySelectorAll('[data-clock]')){
  const job=serverJobs.find(j=>j.id===el.dataset.clock);
  if(job){el.textContent=time(remaining(job));if(!remaining(job))renderResults()}
 }
},1000);
window.addEventListener('beforeunload',e=>{if(busy){e.preventDefault();e.returnValue=''}});
window.addEventListener('pageshow',e=>{if(e.persisted)refresh().catch(()=>{})});
setAspect(reels);
polling();
async function init(){
 let data;
 try{data=await storage('get')}catch{}
 if(data){
  preset={...defaults(),...data.preset};
  if(await loadLogo(data.file,true)){
   $('auto').checked=data.automatic;saved();return;
  }
 }
 await loadLogo(null);sync();
}
init();
