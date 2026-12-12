// Only structural metadata leaves this function. Do not retain input strings.
function moviePlaylistFacts(text) {
  const facts = new Set();
  for (const line of text.split(/\r?\n/)) {
    if (!/^#EXT-X-(?:SESSION-)?KEY:/.test(line)) continue;
    const attrs = Object.create(null);
    for (const [, k, v] of line.slice(line.indexOf(':') + 1).matchAll(/(?:^|,)([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) {
      attrs[k] = v.replace(/^"|"$/g, '');
    }
    const wv = /edef8ba9-79d6-4ace-a3c8-27dcd51d21ed/i.test(attrs.KEYFORMAT || '');
    facts.add((wv ? 'WV' : 'OTHER') + ':KEYID_' +
      (/^(0x)?[0-9a-f]{32}$/i.test(attrs.KEYID || '') ? 'YES' : 'NO'));
    if (!wv || !/^data:[^,]*;base64,/i.test(attrs.URI || '')) continue;
    try {
      const b = Uint8Array.from(atob(attrs.URI.split(',')[1]), c => c.charCodeAt(0));
      const v = new DataView(b.buffer);
      if (b.length < 32 || v.getUint32(4) !== 0x70737368 || v.getUint32(0) > b.length) continue;
      if (b[8] === 1) facts.add('PSSH1:KIDS_' + (v.getUint32(28) ? 'YES' : 'NO'));
      if (b[8] !== 0) continue;
      const end = 32 + v.getUint32(28);
      if (end > b.length) continue;
      let i = 32, hasId = false;
      const number = () => {
        let n = 0;
        for (let shift = 0; i < end && shift <= 49; shift += 7) {
          const x = b[i++]; n += (x & 127) * 2 ** shift;
          if (!(x & 128)) return n;
        }
        throw Error();
      };
      while (i < end) {
        const tag = number(), wire = tag % 8;
        if (wire === 0) number();
        else if (wire === 1) i += 8;
        else if (wire === 5) i += 4;
        else if (wire === 2) {
          const len = number();
          if (tag === 18 && len === 16 && i + len <= end) hasId = true;
          i += len;
        } else throw Error();
        if (i > end) throw Error();
      }
      facts.add('PSSH0:PROTO_KID_' + (hasId ? 'YES' : 'NO'));
    } catch (_) { facts.add('PSSH_UNREADABLE'); }
  }
  return [...facts].sort().join(',') || 'NO_KEY_TAG';
}

// Walk only encrypted sample descriptions. Never interpret media bytes as boxes.
function movieInitKid(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ids = new Set();
  function walk(start, end, parents) {
    for (let at = start; at < end;) {
      if (end - at < 8) throw Error();
      const size = view.getUint32(at), next = at + size, body = at + 8;
      if (size < 8 || next > end) throw Error();
      const type = String.fromCharCode(...bytes.subarray(at + 4, body));
      const path = parents + '/' + type;
      if (['/moov','/moov/trak','/moov/trak/mdia','/moov/trak/mdia/minf','/moov/trak/mdia/minf/stbl'].includes(path))
        walk(body, next, path);
      else if (path.endsWith('/stbl/stsd')) walk(body + 8, next, path);
      else if (path.endsWith('/stsd/encv')) walk(body + 78, next, path);
      else if (path.endsWith('/stsd/enca') && size >= 36 && view.getUint16(body + 8) === 0)
        walk(body + 28, next, path);
      else if (/\/enc[va]\/sinf$|\/sinf\/schi$/.test(path)) walk(body, next, path);
      else if (path.endsWith('/schi/tenc') && size >= 32 && bytes[body] <= 1 && bytes[body + 6] === 1)
        ids.add(Array.from(bytes.subarray(body + 8, body + 24), x => x.toString(16).padStart(2, '0')).join(''));
      at = next;
    }
  }
  try { walk(0, bytes.length, ''); } catch (_) { return null; }
  const [id] = ids;
  return ids.size === 1 && !/^0+$/.test(id) ? id : null;
}

function movieRetryAfterMs(header) {
  const value = String(header ?? '').trim();
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
}

// A transient throttle on the INITIAL HLS manifest has a single retry, using
// the loader's own abortable timer. Leave media, licence and other HTTP
// policies alone. A server asking for more than our budget is not retried.
function movieInitialManifestPolicy(loader, config) {
  const policy = config.loadPolicy, original = policy?.errorRetry;
  if (!original || original.maxNumRetry < 1) return config;
  const rule = {...original, shouldRetry(retry, count, timeout, response, normal) {
    if (response?.code !== 429 || timeout)
      return original.shouldRetry ? original.shouldRetry(retry,count,timeout,response,normal) : normal;
    if (count !== 0) return false;
    const net = loader.getNetworkDetails?.();
    let header;
    try { header = net?.headers?.get?.('Retry-After') ?? net?.getResponseHeader?.('Retry-After') ??
      loader.getResponseHeader?.('Retry-After'); } catch (_) { /* CORS may hide it */ }
    const delay = Math.max(1000, movieRetryAfterMs(header));
    if (delay > Math.min(8000, original.maxRetryDelayMs)) return false;
    retry.retryDelayMs = delay;
    return true;
  }};
  return {...config, loadPolicy:{...policy,errorRetry:rule}};
}

// Fast lookup on monotonic, non-overlapping timelines. A jump, overlap or
// malformed timestamp retains the original first-matching interval semantics.
function movieIntervalLookup(items, start, duration) {
  let end = -Infinity;
  const ordered = items.every(item => {
    const a=start(item), d=duration(item);
    if (!Number.isFinite(a) || !Number.isFinite(d) || d <= 0 || a < end) return false;
    end=a+d; return true;
  });
  return point => {
    if (!Number.isFinite(point)) return undefined;
    if (!ordered) return items.find(item=>point >= start(item) && point < start(item)+duration(item));
    let low=0, high=items.length;
    while(low < high) {
      const mid=(low+high)>>>1, a=start(items[mid]);
      if (point < a) high=mid;
      else if (point >= a+duration(items[mid])) low=mid+1;
      else return items[mid];
    }
  };
}
function movieImageLookup(frames) {
  const relative=movieIntervalLookup(frames,f=>f.start,f=>f.duration);
  if(frames.every(f=>!Number.isFinite(f.date))) return relative;
  if(frames.every(f=>Number.isFinite(f.date))) {
    const absolute=movieIntervalLookup(frames,f=>f.date,f=>f.duration*1000);
    return (position,date)=>Number.isFinite(date) ? absolute(date) : relative(position);
  }
  // Mixed timelines: keep the original first eligible item, not an arbitrary
  // preference for dated or undated thumbnails.
  const rows=frames.map((frame,index)=>({frame,index}));
  const absolute=movieIntervalLookup(rows.filter(r=>Number.isFinite(r.frame.date)),r=>r.frame.date,r=>r.frame.duration*1000);
  const fallback=movieIntervalLookup(rows.filter(r=>!Number.isFinite(r.frame.date)),r=>r.frame.start,r=>r.frame.duration);
  return (position,date)=>{
    if(!Number.isFinite(date)) return relative(position);
    const a=absolute(date), b=fallback(position);
    return (!a ? b : !b || a.index<b.index ? a : b)?.frame;
  };
}

// A separate bounded cache per LOAD: do not mix channels or retain inputs
// globally. Negative results live briefly, valid results expire too (some
// packaging systems rotate contents at a stable URL).
function movieInitProbeCache(now=Date.now) {
  const probes=new Map();
  return {
    clear:()=>probes.clear(),
    resolve(key,read) {
      const previous=probes.get(key);
      if(previous && (previous.pending || previous.until>now())) return previous.value;
      if(previous) probes.delete(key);
      if(probes.size>=8) {
        const victim=Array.from(probes).find(([,e])=>!e.pending);
        if(!victim) return null;
        probes.delete(victim[0]);
      }
      const entry={pending:true};
      entry.value=Promise.resolve().then(read).catch(()=>null).then(id=>{
        entry.pending=false; entry.until=now()+(id?30000:5000); return id;
      });
      probes.set(key,entry); return entry.value;
    },
  };
}

async function movieRepairPlaylist(source, base, note, signal, resolveInit) {
  const keys = new Set(source.match(/^#EXT-X-KEY:[^\r\n]*/gm));
  const maps = new Set(source.match(/^#EXT-X-MAP:[^\r\n]*/gm));
  if (keys.size !== 1 || maps.size !== 1) return source;
  const [key] = keys, [map] = maps;
  if (!moviePlaylistFacts(key).includes('WV:KEYID_NO') || /,KEYID=/i.test(key)) return source;
  const location = /[:,]URI="([^"]+)"/.exec(map);
  if (!location) return source;
  const url = new URL(location[1], base);
  if (!/^https?:$/.test(url.protocol)) return source;
  const range = /[:,]BYTERANGE="(\d+)@(\d+)"/.exec(map);
  if (map.includes('BYTERANGE=') && !range) return source;
  const max = 256 * 1024, n = range ? Number(range[1]) : max, offset = range ? Number(range[2]) : 0;
  if (!Number.isSafeInteger(offset + n) || n < 1 || n > max) return source;
  const read = async () => {
    const response = await fetch(url, {headers:{Range:'bytes=' + offset + '-' + (offset + n - 1)}, signal});
    if (!response.ok || (offset && response.status !== 206) || Number(response.headers.get('content-length')) > max || !response.body) return null;
    const reader = response.body.getReader(), data = new Uint8Array(n);
    let len = 0;
    try {
      while (len < n) {
        const {done, value} = await reader.read();
        if (done) break;
        const count = Math.min(value.length, n - len);
        data.set(value.subarray(0,count),len); len += count;
      }
    } finally { await reader.cancel(); }
    return movieInitKid(data.subarray(0,len));
  };
  const discontinuity=source.match(/^#EXT-X-DISCONTINUITY-SEQUENCE:([^\r\n]+)/m)?.[1] || '';
  const kid = resolveInit ? await resolveInit(JSON.stringify([url.href,offset,n,key,discontinuity]),read) : await read();
  note(kid ? 'INIT_KID_FOUND' : 'INIT_KID_MISSING');
  return kid ? source.replace(/^#EXT-X-KEY:[^\r\n]*/gm, line => line + ',KEYID=0x' + kid) : source;
}
