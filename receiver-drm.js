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
        const ctl=new AbortController(),cancel=()=>ctl.abort();
        let timedOut=false,delayHint=0,reason=failure('DRM_LICENSE_NETWORK');
        owner.signal.addEventListener('abort',cancel,{once:true});
        const timer=setTimeout(()=>{timedOut=true;ctl.abort();},Math.min(attemptMs,remaining));
        op.status=0;
        try {
          report('start',op);
          const res=await fetchFn(url,{...options(ctl.signal),method:'POST',body:challenge});
          op.status=res.status;
          if(res.status===200){
            const body=await res.arrayBuffer();
            if(owner.signal.aborted)throw cancelError();
            if(timedOut)throw failure('DRM_LICENSE_TIMEOUT');
            return body;
          }
          delayHint=retryAfterMs(res.headers?.get('Retry-After'),now());
          reason=failure('DRM_LICENSE_HTTP_'+res.status,res.status);
          // Do not download provider error pages or expose their diagnostic bodies.
          Promise.resolve(res.body?.cancel?.()).catch(()=>{});
        }catch{
          if(owner.signal.aborted)throw cancelError();
          reason=failure(timedOut?'DRM_LICENSE_TIMEOUT':'DRM_LICENSE_NETWORK');
        }finally{
          clearTimeout(timer);
          owner.signal.removeEventListener('abort',cancel);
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
    if(signal?.aborted)throw cancelError();
    const ctl=new AbortController(),abort=()=>ctl.abort(),limit=64*1024;
    signal?.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(abort,timeoutMs);
    let reader;
    try {
      const res=await fetchFn(url,options(ctl.signal));
      if(!res.ok||Number(res.headers?.get('Content-Length'))>limit)throw failure('DRM_CERTIFICATE_INVALID');
      reader=res.body?.getReader?.();
      if(!reader)throw failure('DRM_CERTIFICATE_STREAM_UNAVAILABLE');
      let total=0; const chunks=[];
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        if((total+=value.byteLength)>limit)throw failure('DRM_CERTIFICATE_TOO_LARGE');
        chunks.push(value);
      }
      if(!total)throw failure('DRM_CERTIFICATE_INVALID');
      const out=new Uint8Array(total);let n=0;
      for(const chunk of chunks){out.set(chunk,n);n+=chunk.byteLength;}
      return out;
    } finally {
      clearTimeout(timer);signal?.removeEventListener('abort',abort);ctl.abort();
      try{await reader?.cancel();}catch{}finally{reader?.releaseLock?.();}
    }
  }
  const api=Object.freeze({config,license,certificate});
  root.SweetReceiverDrm=api;
  if(typeof module==='object'&&module.exports)module.exports=api;
})(globalThis);
