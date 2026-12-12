// Receiver-side signed-URL contract. Never take trust configuration from Cast customData.
(function(root) {
  'use strict';
  const failure=(code,status=0)=>Object.assign(new Error(code),{code,status});
  function endpoint(raw,allowed) {
    if(typeof raw!=='string'||raw!==raw.trim()||/\s|[\x00-\x1f\x7f\\]/.test(raw))throw failure('DRM_ENDPOINT_INVALID');
    let u; try{u=new URL(raw);}catch{throw failure('DRM_ENDPOINT_INVALID');}
    if(u.protocol!=='https:'||u.username||u.password||u.hash ||
       (allowed!==undefined && (!Array.isArray(allowed)||!allowed.includes(u.origin))))throw failure('DRM_ENDPOINT_INVALID');
    return u.href;
  }
  function config(data,origins={}) {
    if(data.licenseHeaders!=null && (typeof data.licenseHeaders!=='object' ||
      Array.isArray(data.licenseHeaders)||Object.keys(data.licenseHeaders).length))throw failure('DRM_LICENSE_HEADERS_UNSUPPORTED');
    return {licenseUrl:data.licenseUrl==null?undefined:endpoint(data.licenseUrl,origins.license),
      certificateUrl:data.certificateUrl==null?undefined:endpoint(data.certificateUrl,origins.certificate)};
  }
  const options=signal=>({signal,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store'});
  const cancelError=()=>failure('DRM_CANCELLED');
  function wait(ms,signal){
    return new Promise((resolve,reject)=>{
      if(signal.aborted)return reject(cancelError());
      const cancel=()=>{clearTimeout(timer);reject(cancelError());};
      const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve();},ms);
      signal.addEventListener('abort',cancel,{once:true});
    });
  }
  function retryAfterMs(value,now){
    if(!value)return 0;
    if(/^\d+$/.test(value))return Number(value)*1000;
    const date=Date.parse(value);return Number.isFinite(date)?Math.max(0,date-now):0;
  }
  // Bound the entire operation, including the body, even if a pending read
  // doesn't settle promptly when fetch is aborted.
  async function bounded(signal,ms,timeoutCode,run){
    if(signal?.aborted)throw cancelError();
    const ctl=new AbortController();
    let timer,cancel;
    const interrupted=new Promise((_,reject)=>{
      cancel=()=>{reject(cancelError());ctl.abort();};
      timer=setTimeout(()=>{reject(failure(timeoutCode));ctl.abort();},ms);
    });
    signal?.addEventListener('abort',cancel,{once:true});
    try {return await Promise.race([run(ctl.signal),interrupted]);}
    finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort',cancel);
    }
  }
  function discard(stream){
    // Neither a failed nor a stuck transport cleanup should mask the real error.
    try{Promise.resolve(stream?.cancel?.()).catch(()=>{});}catch{}
  }
  async function binary(res,signal,kind,limit){
    const invalid=()=>failure(kind+'_INVALID',res.status);
    const type=res.headers?.get('Content-Type')?.split(';')[0].trim();
    if(Number(res.headers?.get('Content-Length'))>limit || /(?:^|[+/])(?:html|json|xml)$/i.test(type)){
      discard(res.body);throw invalid();
    }
    const reader=res.body?.getReader?.();
    if(!reader){
      discard(res.body);
      throw (kind==='DRM_CERTIFICATE'?failure('DRM_CERTIFICATE_STREAM_UNAVAILABLE'):invalid());
    }
    const cancel=()=>discard(reader);
    signal.addEventListener('abort',cancel,{once:true});
    let out=new Uint8Array(4096),total=0,done=false;
    try {
      for(;;){
        const chunk=await reader.read();
        if(signal.aborted)throw cancelError();
        if(chunk.done){done=true;break;}
        const size=total+chunk.value.byteLength;
        if(size>limit)throw (kind==='DRM_CERTIFICATE'?failure('DRM_CERTIFICATE_TOO_LARGE'):invalid());
        if(size>out.length){
          const next=new Uint8Array(Math.min(limit,Math.max(size,2*out.length)));
          next.set(out);out=next;
        }
        out.set(chunk.value,total);total=size;
      }
      if(!total)throw invalid();
      return out.slice(0,total);
    } finally {
      signal.removeEventListener('abort',cancel);
      if(!done&&!signal.aborted)cancel();
      reader.releaseLock?.();
    }
  }
  function license(url,challenge,{signal,report=()=>{},fetchFn=fetch,now=Date.now,sleep=wait,random=Math.random,
    attemptMs=6000,budgetMs=18000}={}) {
    url=endpoint(url,root.SweetReceiverDrmOrigins?.license);
    const owner=new AbortController();
    const abort=()=>owner.abort();
    if(signal?.aborted)abort(); else signal?.addEventListener('abort',abort,{once:true});
    const op={readyState:1,status:0,abort,promise:null};
    op.promise=(async()=>{
      const end=now()+budgetMs;
      for(let attempt=1;attempt<=3;attempt++){
        if(owner.signal.aborted)throw cancelError();
        const remaining=end-now(); if(remaining<=0)throw failure('DRM_LICENSE_TIMEOUT');
        let delayHint=0,reason;
        op.status=0;
        try {
          report('start',op);
          const bytes=await bounded(owner.signal,Math.min(attemptMs,remaining),'DRM_LICENSE_TIMEOUT',async active=>{
            const res=await fetchFn(url,{...options(active),method:'POST',body:challenge});
            if(active.aborted){discard(res.body);throw cancelError();}
            op.status=res.status;
            if(res.status===200)return binary(res,active,'DRM_LICENSE',1024*1024);
            delayHint=retryAfterMs(res.headers?.get('Retry-After'),now());
            reason=failure('DRM_LICENSE_HTTP_'+res.status,res.status);
            discard(res.body);
          });
          if(owner.signal.aborted)throw cancelError();
          if(bytes)return bytes.buffer;
        }catch(error){
          if(owner.signal.aborted)throw cancelError();
          if(error?.code==='DRM_LICENSE_INVALID')throw failure('DRM_LICENSE_INVALID',200);
          reason=failure(error?.code==='DRM_LICENSE_TIMEOUT'?'DRM_LICENSE_TIMEOUT':'DRM_LICENSE_NETWORK');
        }finally{
          report('finish',op);
        }
        const status=reason.status;
        const transient=status===0||status===429||status===500||status===502||status===503||status===504;
        const delay=Math.max(delayHint,Math.round((500*2**(attempt-1))*(1+random()*0.25)));
        if(!transient||attempt===3||delay>=end-now())throw reason;
        await sleep(delay,owner.signal);
      }
    })().finally(()=>{op.readyState=4;signal?.removeEventListener('abort',abort);});
    return op;
  }
  async function certificate(url,{signal,fetchFn=fetch,timeoutMs=8000}={}){
    url=endpoint(url,root.SweetReceiverDrmOrigins?.certificate);
    return bounded(signal,timeoutMs,'DRM_CERTIFICATE_TIMEOUT',async active=>{
      const res=await fetchFn(url,options(active));
      if(active.aborted){discard(res.body);throw cancelError();}
      if(!res.ok){discard(res.body);throw failure('DRM_CERTIFICATE_INVALID');}
      return binary(res,active,'DRM_CERTIFICATE',64*1024);
    });
  }
  const api=Object.freeze({config,license,certificate});
  root.SweetReceiverDrm=api;
  if(typeof module==='object'&&module.exports)module.exports=api;
})(globalThis);
