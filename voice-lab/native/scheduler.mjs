export class ServiceError extends Error {
  constructor(status,message){super(message);this.status=status;}
}

/** One resident inference process; cancelled work holds its slot until ORT returns. */
export class SynthesisQueue {
  constructor({maxPending=3,maxQueueMs=2000}={}){this.maxPending=maxPending;this.maxQueueMs=maxQueueMs;this.pending=[];this.active=null;}
  submit(work,signal){
    if(signal?.aborted)return Promise.reject(new ServiceError(499,'Request cancelled.'));
    if(this.active&&this.pending.length>=this.maxPending)return Promise.reject(new ServiceError(503,'The speech service is busy. Please try again.'));
    return new Promise((resolve,reject)=>{
      const item={work,signal,resolve,reject,queuedAt:performance.now(),timer:null,abort:null};
      item.abort=()=>{
        const index=this.pending.indexOf(item);
        if(index>=0){this.pending.splice(index,1);this.cleanup(item);}
        reject(new ServiceError(499,'Request cancelled.'));
      };
      signal?.addEventListener('abort',item.abort,{once:true});
      if(this.active)item.timer=setTimeout(()=>{
        const index=this.pending.indexOf(item);if(index<0)return;
        this.pending.splice(index,1);this.cleanup(item);
        reject(new ServiceError(503,'The speech service is busy. Please try again.'));
      },this.maxQueueMs);
      this.pending.push(item);this.drain();
    });
  }
  cleanup(item){clearTimeout(item.timer);item.signal?.removeEventListener('abort',item.abort);}
  async drain(){
    if(this.active)return;
    while(this.pending.length){
      const item=this.pending.shift();this.active=item;clearTimeout(item.timer);
      try{
        if(item.signal?.aborted)throw new ServiceError(499,'Request cancelled.');
        const result=await item.work(performance.now()-item.queuedAt);
        if(item.signal?.aborted)throw new ServiceError(499,'Request cancelled.');
        item.resolve(result);
      }catch(error){item.reject(error);}
      finally{this.cleanup(item);this.active=null;}
    }
  }
  get state(){return {active:this.active?1:0,pending:this.pending.length,maxPending:this.maxPending,maxQueueMs:this.maxQueueMs};}
}
