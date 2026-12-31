import {readFile, writeFile} from 'node:fs/promises';
import {crc32,inflate,deflate} from 'node:zlib';
import {promisify} from 'node:util';

const unzip=promisify(inflate),zip=promisify(deflate);

// Repack the lossless PNG stream without re-rendering any pixels or dropping
// ancillary chunks. Unsupported, animated or very large inputs stay untouched.
export async function optimizePNG(source,target,bytes,signal){
  if(bytes>32*1024*1024)return false;
  const original=await readFile(source,{signal});
  const parts=[];
  let first=-1,last=-1,ended=false;
  for(let offset=8;offset+12<=bytes;){
    const size=original.readUInt32BE(offset);
    const next=offset+12+size;
    if(next>bytes)return false;
    const type=original.toString('ascii',offset+4,offset+8);
    if(type==='acTL')return false;
    if(type==='IDAT'){
      if(last!==-1&&offset!==last)return false;
      if(first===-1)first=offset;
      parts.push(original.subarray(offset+8,next-4));
      last=next;
    }
    if(type==='IEND'){ended=true;break}
    offset=next;
  }
  if(!ended||first===-1)return false;
  let raw;
  try{raw=await unzip(Buffer.concat(parts),{maxOutputLength:64*1024*1024})}catch{return false}
  signal.throwIfAborted();
  const payload=await zip(raw,{level:9});
  if(payload.length+12>=last-first)return false;
  const chunk=Buffer.alloc(payload.length+12);
  chunk.writeUInt32BE(payload.length,0);
  chunk.write('IDAT',4);
  payload.copy(chunk,8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4,-4)),chunk.length-4);
  await writeFile(target,Buffer.concat([original.subarray(0,first),chunk,original.subarray(last)]),{signal,mode:0o600});
  return true;
}
