// Store already-compressed media directly in a streaming ZIP64 archive.
import {crc32} from 'node:zlib';
import {createReadStream} from 'node:fs';
function fields(...values){
  const parts=values.map(v=>{
    if(Buffer.isBuffer(v))return v;
    const b=Buffer.alloc(typeof v==='bigint'?8:Array.isArray(v)?4:2);
    if(b.length===8)b.writeBigUInt64LE(v);
    else if(b.length===4)b.writeUInt32LE(v[0]);
    else b.writeUInt16LE(v);
    return b;
  });
  return Buffer.concat(parts);
}
export async function* archive(items){
  const index=[];
  let offset=0n;
  const max=[0xffffffff];
  for(const [i,item] of items.entries()){
    const name=Buffer.from(String(i+1).padStart(2,'0')+'-'+item.filename);
    const header=fields([0x04034b50],45,0x808,0,0,33,[0],max,max,name.length,20,name,1,16,0n,0n);
    yield header;
    let checksum=0,length=0n;
    for await(const chunk of createReadStream(item.path)){
      length+=BigInt(chunk.length);checksum=crc32(chunk,checksum);yield chunk;
    }
    const footer=fields([0x08074b50],[checksum],length,length);
    yield footer;
    index.push(fields([0x02014b50],45,45,0x808,0,0,33,[checksum],max,max,name.length,28,0,0,0,[0],max,name,1,24,length,length,offset));
    offset+=BigInt(header.length+footer.length)+length;
  }
  const central=Buffer.concat(index);
  yield central;
  const count=BigInt(index.length);
  yield fields([0x06064b50],44n,45,45,[0],[0],count,count,BigInt(central.length),offset,
    [0x07064b50],[0],offset+BigInt(central.length),[1],
    [0x06054b50],0,0,65535,65535,max,max,0);
}
