export class BodyTooLargeError extends Error {
  constructor(){super('The response or request is too large.');}
}

export async function readLimitedBody(response:Response|Request,limit:number):Promise<ArrayBuffer>{
  if(Number(response.headers.get('content-length'))>limit){
    await response.body?.cancel();
    throw new BodyTooLargeError();
  }
  const reader=response.body?.getReader();
  if(!reader)return new ArrayBuffer(0);
  const chunks:Uint8Array[]=[];
  let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>limit){await reader.cancel();throw new BodyTooLargeError();}
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
  const joined=new Uint8Array(size);
  let offset=0;
  for(const chunk of chunks){joined.set(chunk,offset);offset+=chunk.length;}
  return joined.buffer;
}
