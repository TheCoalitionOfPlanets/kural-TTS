/** Serial inference with one replaceable pending request. Cancellation keeps the model warm. */
export class LatestJobQueue<T extends {job:string}> {
  private pending:T|null=null;
  private active:T|null=null;
  private revision=0;
  private running=false;
  private idle:Promise<void>=Promise.resolve();
  private run:(request:T,isCurrent:()=>boolean)=>Promise<void>;
  private onError:(error:unknown,request:T)=>void;
  constructor(run:(request:T,isCurrent:()=>boolean)=>Promise<void>,onError:(error:unknown,request:T)=>void){this.run=run;this.onError=onError;}
  submit(request:T){
    this.pending=request;this.revision++;
    if(!this.running){this.running=true;this.idle=this.drain();}
  }
  cancel(job:string){
    if(this.pending?.job===job){this.pending=null;this.revision++;}
    if(this.active?.job===job)this.revision++;
  }
  whenIdle(){return this.idle;}
  private async drain(){
    try{
      while(this.pending){
        const request=this.pending,revision=this.revision;this.pending=null;this.active=request;
        const isCurrent=()=>revision===this.revision;
        try{await this.run(request,isCurrent);}catch(error){if(isCurrent())this.onError(error,request);}
        this.active=null;
      }
    }finally{this.running=false;}
  }
}
