// Magyar helyesírás-ellenőrző és -segítő (Hunspell + magyar szótár, teljesen offline)
const path = require('path');
const fs = require('fs');

let H = null;          // hunspell példány
let ready = null;      // betöltés promise
const sugCache = new Map();
const okCache = new Map();

// A te szakszavaid, amiket a szótár nem ismer (ragozott alakokkal)
const SEED_WORDS = `Short Shortok Shortot Shortba Shortban Shortra Shortnak Shortokat Shortokba
thumbnail thumbnailt thumbnailek thumbnailre thumbnailen thumbnailhez thumbnaileket
TikTok TikTokra TikTokon TikTokot TikTokos Premiere-ben Premiere-be
render renderelés renderelni renderelt renderel renderelést renderelése renderek rendert
hook hookot hookok hookkal hookokat reel reelek reelt reelbe unboxing unboxingot
stream streamelés streamelni streamel streamet streamen streamhez streamre
Metricool Bajdó BajdoTT Galaxy Zenbook RedMagic Rode PodMic Claude Claude-dal
gamer gamerek gamereknek gaming setup setupot story storyt storyba merch deadline deadline-ra brief briefet
B-roll B-rollt B-rollok B-rollnak vlog vlogot collab collabot sponsor szponzoráció szponzorált`.split(/\s+/).filter(Boolean);

// gyakori magyar hibák / tippek (egyszavas, kisbetűs egyezés)
const WORD_TIPS = {
  'egyenlőre': { fix: 'egyelőre', msg: 'Ha azt jelenti: „most még / átmenetileg” → egyelőre' },
  'mindenféleképpen': { fix: 'mindenképpen', msg: 'Helyesen: mindenképpen' },
  'mindenféleképp': { fix: 'mindenképp', msg: 'Helyesen: mindenképp' },
  'jobbanmondva': { fix: 'jobban mondva', msg: 'Külön írjuk' },
};
// kétszavas hibák (külön írt összetételek és társaik)
const PAIR_TIPS = [
  ['ugyan úgy', 'ugyanúgy'], ['ugyan akkor', 'ugyanakkor'], ['ugyan is', 'ugyanis'], ['ez által', 'ezáltal'],
  ['mind két', 'mindkét'], ['mind kettő', 'mindkettő'], ['minden esetre', 'mindenesetre'], ['hát ha', 'hátha'],
  ['nem rég', 'nemrég'], ['nem sokára', 'nemsokára'], ['más képp', 'másképp'], ['más képpen', 'másképpen'],
  ['akár hol', 'akárhol'], ['akár mikor', 'akármikor'], ['bár mikor', 'bármikor'], ['bár hol', 'bárhol'],
  ['egy két', 'egy-két'], ['egy szer', 'egyszer'], ['mai napig', 'a mai napig'], ['egész nap', null],
  ['úgy is', null], ['vissza jön', 'visszajön'], ['meg csinál', 'megcsinál'], ['meg csinálni', 'megcsinálni'],
  ['el küldeni', 'elküldeni'], ['fel tölteni', 'feltölteni'], ['meg nézni', 'megnézni'], ['át nézni', 'átnézni'],
];
// kötőszavak és vonatkozó névmások, amelyek elé vessző kell
const COMMA_WORDS = new Set(['hogy', 'mert', 'hanem', 'ami', 'amit', 'aki', 'akit', 'akinek', 'amely', 'amelyet', 'amelyik', 'amelyiket', 'ahol', 'ahova', 'ahová', 'amikor', 'amíg', 'ahogy', 'ahogyan', 'amiért', 'amivel', 'amiben', 'amiről', 'amire', 'aminek', 'amitől', 'hiszen', 'viszont', 'ugyanis', 'tehát', 'de', 'ha', 'mielőtt', 'miután', 'mintha', 'habár', 'bár', 'noha', 'pedig']);
// ezek után nem kell vessző a kötőszó elé
const NO_COMMA_AFTER = new Set(['és', 'vagy', 'is', 'csak', 'mint', 'sem', 'se', 'meg', 'de', 'hogy', 'ha', 'mert', 'még', 'már', 'éppen', 'épp', 'mindjárt', 'pont', 'főleg', 'különösen', 'kivéve', 'például', 'pl', 'hacsak', 'nem', 'mihelyt', 'mihelyst', 'igen']);
// a „tehát / viszont / pedig / ugyanis” csak tipp, ha mondat elején vannak, kihagyjuk; a „ha” és „de” mondat elején OK

const WORD_RE = /[A-Za-zÁÉÍÓÖŐÚÜŰáéíóöőúüűäÄ]+(?:[-'][A-Za-zÁÉÍÓÖŐÚÜŰáéíóöőúüűäÄ]+)*/g;

function init(userWords = []) {
  if (ready) return ready;
  ready = (async () => {
    const { loadModule } = require('hunspell-asm');
    const f = await loadModule();
    const dir = path.join(__dirname, 'assets', 'dict');
    const aff = f.mountBuffer(fs.readFileSync(path.join(dir, 'hu_HU.aff')), 'hu_HU.aff');
    const dic = f.mountBuffer(fs.readFileSync(path.join(dir, 'hu_HU.dic')), 'hu_HU.dic');
    H = f.create(aff, dic);
    [...SEED_WORDS, ...userWords].forEach(w => H.addWord(w));
    return true;
  })().catch(e => { console.error('Szótár hiba', e); ready = null; return false; });
  return ready;
}

function addWord(w) {
  if (!H || !w) return;
  H.addWord(w);
  const low = w.toLowerCase();
  for (const k of [...okCache.keys()]) if (k === w || k.toLowerCase() === low) okCache.delete(k);
}

function isOk(w) {
  if (okCache.has(w)) return okCache.get(w);
  let ok = H.spell(w);
  if (!ok && w.includes('-')) ok = w.split('-').every(p => p.length < 2 || H.spell(p) || H.spell(p.toLowerCase()));
  if (!ok && w[0] === w[0].toUpperCase()) ok = H.spell(w[0].toLowerCase() + w.slice(1));
  okCache.set(w, ok);
  if (okCache.size > 5000) okCache.clear();
  return ok;
}

function suggest(w) {
  if (sugCache.has(w)) return sugCache.get(w);
  let s = H.suggest(w).filter(x => x !== w);
  // ékezet nélküli hibánál a pótolt ékezetes alak legyen elöl
  const strip = x => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const plain = strip(w);
  s.sort((a, b) => (strip(b) === plain) - (strip(a) === plain));
  s = s.slice(0, 4);
  sugCache.set(w, s);
  if (sugCache.size > 3000) sugCache.clear();
  return s;
}

function skipToken(tok, text, start, end) {
  if (tok.length < 2) return true;
  if (/^[A-ZÁÉÍÓÖŐÚÜŰ]{2,6}$/.test(tok)) return true;                  // rövidítés: CTA, SFX, PC
  if (/[A-Za-z]/.test(tok) && /[a-z][A-Z]/.test(tok.slice(1)) && !/-/.test(tok)) return true; // camelCase: iPhone, YouTube
  let a = start, b = end;
  while (a > 0 && !/\s/.test(text[a - 1])) a--;
  while (b < text.length && !/\s/.test(text[b])) b++;
  const seg = text.slice(a, b);
  if (/^(https?:|www\.)|:\/\/|@|#|\/|\.(hu|com|net|org|io|eu|de|app)\b/i.test(seg)) return true;  // url, e-mail, @név, #tag, domain
  const before = text[start - 1] || '', after = text[end] || '';
  if (/[\d@#/\\._]/.test(before) || /[\d@/\\_]/.test(after) || (after === '.' && /\w/.test(text[end + 1] || ''))) return true; // url, fájlnév, @név, #tag
  return false;
}

function check(text, opts = {}) {
  if (!H || !text) return [];
  const issues = [];
  const tokens = [];
  let m;
  WORD_RE.lastIndex = 0;
  while ((m = WORD_RE.exec(text))) tokens.push({ w: m[0], start: m.index, end: m.index + m[0].length });

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    // kétszavas tipp
    if (opts.tips !== false && i + 1 < tokens.length) {
      const n = tokens[i + 1];
      const gap = text.slice(t.end, n.start);
      if (/^\s+$/.test(gap)) {
        const pair = (t.w + ' ' + n.w).toLowerCase();
        const hit = PAIR_TIPS.find(([a, b]) => a === pair && b);
        if (hit) {
          let fix = hit[1]; if (t.w[0] === t.w[0].toUpperCase() && t.w[0] !== t.w[0].toLowerCase()) fix = fix[0].toUpperCase() + fix.slice(1);
          issues.push({ type: 'tip', start: t.start, end: n.end, word: text.slice(t.start, n.end), sugg: [fix], msg: 'Egybe vagy kötőjellel írjuk' });
          i++; continue;
        }
      }
    }
    if (skipToken(t.w, text, t.start, t.end)) continue;
    const low = t.w.toLowerCase();
    if (opts.tips !== false && WORD_TIPS[low]) {
      const tip = WORD_TIPS[low];
      if (tip.fix !== low) {
        let fix = tip.fix; if (t.w[0] !== low[0]) fix = fix[0].toUpperCase() + fix.slice(1);
        issues.push({ type: 'tip', start: t.start, end: t.end, word: t.w, sugg: [fix], msg: tip.msg });
      }
      continue;
    }
    if (!isOk(t.w)) issues.push({ type: 'spell', start: t.start, end: t.end, word: t.w, sugg: suggest(t.w) });
  }

  // vessző a kötőszavak elé
  if (opts.tips !== false) {
    for (let i = 1; i < tokens.length; i++) {
      const t = tokens[i], p = tokens[i - 1];
      const low = t.w.toLowerCase();
      if (!COMMA_WORDS.has(low)) continue;
      const gap = text.slice(p.end, t.start);
      if (/[,;:.!?–—(\-"„”]/.test(gap) || !/^\s+$/.test(gap)) continue;
      if (NO_COMMA_AFTER.has(p.w.toLowerCase())) continue;
      if (['ha', 'de', 'bár', 'pedig', 'tehát', 'viszont', 'ugyanis', 'hiszen'].includes(low) && i < 2) continue;
      if (issues.some(x => x.start <= p.end && x.end >= p.end)) continue;
      issues.push({ type: 'comma', start: p.end, end: p.end, word: '', sugg: [','], msg: `Vessző a „${t.w}” elé?`, before: p.w, after: t.w });
    }
  }

  // dupla szóköz
  const ds = /\S( {2,})\S/g; let d;
  while ((d = ds.exec(text))) { const s = d.index + 1; issues.push({ type: 'tip', start: s, end: s + d[1].length, word: d[1], sugg: [' '], msg: 'Dupla szóköz', label: '␣␣' }); ds.lastIndex = s + d[1].length; }

  return issues.sort((a, b) => a.start - b.start);
}

module.exports = { init, check, addWord, isReady: () => !!H };
