import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

/** Private persistent subprocess protocol; no model/session creation per request. */
export class NativeRuntime {
  constructor({python,model,timeoutMs=30000}){
    this.sequence=0;this.pending=null;this.failed=false;this.environment=null;this.timeoutMs=timeoutMs;
    this.child=spawn(python,['-u',fileURLToPath(new URL('../scripts/native-inference-host.py',import.meta.url)),model],{stdio:['pipe','pipe','pipe'],windowsHide:true});
    this.child.on('error',()=>this.fail(new Error('The native inference process could not start.')));
    this.child.on('exit',()=>this.fail(new Error('The native inference process stopped.')));
    this.child.stdin.on('error',()=>this.fail(new Error('The native inference connection closed.')));
    this.child.stderr.on('data',()=>{}); // No speech inputs or environment data in public logs.
    createInterface({input:this.child.stdout}).on('line',line=>{
      let message;try{message=JSON.parse(line);}catch{return this.fail(new Error('Invalid native inference response.'));}
      if(message.type==='hello'){this.environment=message;return;}
      const pending=this.pending;if(!pending||message.id!==pending.id)return;
      clearTimeout(pending.timer);this.pending=null;
      if(message.error)pending.reject(new Error('Native inference failed.'));else pending.resolve(message);
    });
  }
  fail(error){this.failed=true;const pending=this.pending;this.pending=null;if(pending){clearTimeout(pending.timer);pending.reject(error);}this.child.kill();}
  request(message){
    if(this.failed)return Promise.reject(new Error('The native inference process is unavailable.'));
    if(this.pending)return Promise.reject(new Error('Concurrent access to a single inference process.'));
    return new Promise((resolve,reject)=>{
      const id=++this.sequence;
      const timer=setTimeout(()=>this.fail(new Error('Native inference exceeded its time limit.')),this.timeoutMs);
      this.pending={id,resolve,reject,timer};
      this.child.stdin.write(JSON.stringify({...message,id})+'\n');
    });
  }
  close(){this.fail(new Error('The speech service is shutting down.'));}
}
