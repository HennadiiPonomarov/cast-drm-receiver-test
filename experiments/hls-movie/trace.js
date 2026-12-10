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
