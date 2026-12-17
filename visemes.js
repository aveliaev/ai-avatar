// Local, nondestructive analysis of decoded mono speech. All times are in seconds.
const clamp = x => Math.max(0, Math.min(1, x));
const rest = () => ({open: 0, round: 0, wide: 0, teeth: 0, energy: 0, jaw: 0});
const hz = 100; // frames per second

// A short Hann window at 10 kHz covers several glottal pulses. Measure the
// spectral envelope in broad bands, compensating for the natural spectral tilt.
const windowSize = 256;
const hann = Float32Array.from({ length: windowSize }, (_, i) =>
  .5 - .5 * Math.cos(2 * Math.PI * i / (windowSize - 1)));
const bins = Array.from({ length: 64 }, (_, i) => {
  const k = 2 * i + 1;
  const f = k * 10000 / windowSize;
  const band = f < 375 ? 0 : f < 570 ? 1 : f < 955 ? 2 : f < 1530 ? 3 : f < 2580 ? 4 : 5;
  return { coef: 2 * Math.cos(2 * Math.PI * k / windowSize), tilt: k ** 1.65, band };
});

function features(samples, rate) {
  const step = rate / 10000;
  const mono = new Float32Array(Math.ceil(samples.length / step) + windowSize);
  for (let j = 0, i = 0; j < mono.length - windowSize; j++) {
    const end = Math.min(samples.length, Math.round((j + 1) * step));
    if (end === i) { // A narrowband call can be sampled below 10 kHz.
      mono[j + windowSize / 2] = samples[Math.min(i, samples.length - 1)];
      continue;
    }
    let sum = 0;
    for (let s = i; s < end; s++) sum += samples[s];
    mono[j + windowSize / 2] = sum / (end - i);
    i = end;
  }

  const frames = [];
  const x = new Float32Array(windowSize), bands = new Float64Array(6);
  for (let start = 0; start < mono.length - windowSize; start += 100) {
    let power = 0;
    for (let i = 0; i < windowSize; i++) {
      x[i] = mono[start + i] * hann[i];
      power += x[i] * x[i];
    }
    bands.fill(0);
    if (power > 1e-10) {
      // Goertzel recurrence at every second Fourier bin.
      for (const {coef, tilt, band} of bins) {
        let v1 = 0, v2 = 0;
        for (let i = 0; i < windowSize; i++) {
          const v = x[i] + coef * v1 - v2;
          v2 = v1; v1 = v;
        }
        bands[band] += (v1 * v1 + v2 * v2 - coef * v1 * v2) * tilt;
      }
    }
    const [low, mid, back, central, front, high] = bands;
    const total = low + mid + back + central + front + high + 1e-12;
    const hiss = clamp((high / total - .22) / .56);
    const wide = clamp((front / total - .08) * 2.8);
    const open = clamp((back + .24 * central) / total * 2.25);
    const round = clamp(((back + mid + low) / total - .22) * 1.65) * (1 - wide);
    frames.push({power, hiss, wide, open, round, nasal: low / total});
  }

  const powers = frames.map(f => f.power).sort((a,b) => a - b);
  const ref = Math.max(1e-8, powers[Math.floor(.92 * powers.length)], powers.at(-1) / 30);
  for (const f of frames) {
    const db = 10 * Math.log10(f.power / ref + 1e-12);
    f.gate = clamp((db + 46) / 16);
    f.energy = clamp((db + 40) / 41);
    f.voice = clamp((db + 27) / 22) * (1 - .86 * f.hiss);
  }
  return frames;
}

// Approximate timings in 10 ms frames and targets for jaw, rounding, lip
// spreading and visible teeth. The spelling is a prior, not a playback clock.
const shapes = {
  a: [9, .98, .04, .20, .43], o: [9, .76, .86, .02, .10],
  u: [8, .40, .98, .00, .03], i: [7, .31, .03, .95, .82],
  e: [8, .56, .04, .77, .70], y: [7, .38, .08, .55, .50],
  m: [7, .00, .00, .00, .00], b: [6, .00, .00, .00, .00],
  f: [6, .10, .02, .31, .97], s: [8, .15, .06, .60, .85],
  h: [8, .20, .58, .08, .43], t: [5, .15, .05, .28, .34],
  n: [5, .27, .08, .32, .36],
};
const groups = {
  a: 'аяa', o: 'оёo', u: 'уюu', i: 'иi', e: 'еэe', y: 'ы',
  m: 'мm', b: 'бпbp', f: 'фвfv', s: 'сзцsz', h: 'жшщч',
  t: 'дткгхdtkgcqx', n: 'йлнрlnryw',
};
const phones = new Map(Object.entries(groups).flatMap(([key, letters]) =>
  [...letters].map(c => [c, key])));
function tokenize(text) {
  const result = [];
  for (const c of text.toLowerCase()) {
    if (phones.has(c)) result.push(c);
    else if (c !== 'ь' && c !== 'ъ' && result.length) {
      if ('.!?…:;'.includes(c)) {
        if (result.at(-1) === ' ') result.pop();
        if (result.at(-1) !== '|') result.push('|');
      } else if (![' ', '|'].includes(result.at(-1))) result.push(' ');
    }
  }
  if ([' ', '|'].includes(result.at(-1))) result.pop();
  return result;
}

function match(k, f) {
  const {voice, gate, hiss, nasal, round, wide, open} = f;
  const vowel = 1.4 * voice - .68 - .36 * hiss - .88 * clamp((nasal - .47) / .45);
  switch (k) {
    case ' ': return .52 - 1.28 * gate;
    case 'a': return vowel + .35 * open;
    case 'o': case 'u': return vowel + .4 * round;
    case 'i': case 'e': case 'y': return vowel + .38 * wide;
    case 'm': return .14 + .75 * nasal - .28 * voice - .55 * hiss;
    case 'b': case 't': return .34 - .88 * voice - .30 * hiss + .28 * nasal;
    case 's': case 'h': return 1.1 * hiss - .65 * voice - .16;
    case 'f': return .11 + .55 * hiss - .5 * voice;
    default: return .36 - .65 * Math.abs(voice - .5) - .55 * hiss;
  }
}

// Duration-constrained Viterbi alignment. Optional spaces can absorb arbitrarily
// long silences. If text and sound disagree substantially, follow sound alone.
function align(frames, text) {
  const letters = tokenize(text);
  const keys = letters.map(c => phones.get(c) || ' ');
  let start = 0, end = frames.length;
  while (start < end && frames[start].gate < .15) start++;
  while (end > start && frames[end - 1].gate < .15) end--;
  const count = end - start;
  const nominal = keys.reduce((n, k) => n + (shapes[k]?.[0] || 0), 0);
  const active = frames.reduce((n, f) => n + (f.gate > .3 ? 1 : 0), 0);
  const rate = Math.min(count, active * 1.09) / nominal;
  if (!nominal || rate < .33 || rate > 3.9 || keys.length * count > 16e6) return;
  let prev = new Float64Array(count + 1).fill(-Infinity);
  let curr = new Float64Array(count + 1);
  const path = [], sum = new Float64Array(count + 1);
  const band = Math.max(90, Math.round(.14 * count));
  let elapsed = 0;
  prev[0] = 0;
  for (const [index,k] of keys.entries()) {
    const duration = shapes[k]?.[0] || 0;
    elapsed += duration;
    const center = Math.round(elapsed / nominal * count);
    const lo = Math.max(0, center - band), hi = Math.min(count, center + band);
    const trace = new Uint32Array(hi - lo + 1);
    path.push({lo, trace});
    curr.fill(-Infinity);
    // Let sentence breaks consume actual pauses. Otherwise a quiet plosive
    // or a breath can pull several syllables across the end of a sentence.
    const boundary = letters[index] === '|';
    for (let i = 0; i < hi; i++) {
      const f = frames[start+i];
      const quiet = clamp((.34-f.energy)/.29);
      const bonus = k === ' ' ? (boundary ? .94 : .22) : -.28;
      sum[i+1] = sum[i] + match(k, f) + bonus*quiet;
    }
    if (k === ' ') {
      let best = -Infinity, from = 0;
      for (let j = 0; j <= hi; j++) {
        const score = prev[j] - sum[j];
        if (score > best) { best = score; from = j; }
        if (j >= lo) { curr[j] = best + sum[j]; trace[j-lo] = j - from; }
      }
    } else {
      const expected = duration * rate;
      const min = Math.max(expected > 3 ? 2 : 1, Math.floor(expected * .35)), max = Math.ceil(3 * expected + 3);
      for (let j = Math.max(lo, min); j <= hi; j++) {
        for (let d = min; d <= max && d <= j; d++) {
          const score = prev[j-d] + sum[j] - sum[j-d] - .36 * (d - expected) ** 2 / expected;
          if (score > curr[j]) { curr[j] = score; trace[j-lo] = d; }
        }
      }
    }
    [prev, curr] = [curr, prev];
  }
  if (!Number.isFinite(prev[count])) return;
  let j = count;
  // An unstressed Russian о often sounds closer to а. Estimate relative
  // prominence within a word to avoid holding one pursed shape across syllables.
  const vowels = [];
  function reduceVowels() {
    if (vowels.length > 1) {
      const total = vowels.reduce((sum, v) => sum + v.power ** 2, 0);
      for (const {from, to, power, letter} of vowels) {
        if (letter !== 'о') continue;
        const reduction = 1 - power ** 2 / (total + 1e-12);
        for (let t = from; t < to; t++) frames[start + t].reduction = reduction;
      }
    }
    vowels.length = 0;
  }
  for (let i = keys.length - 1; i >= 0; i--) {
    const {lo, trace} = path[i];
    const from = j - trace[j-lo];
    if (keys[i] === ' ') reduceVowels();
    if ('aouiey'.includes(keys[i])) {
      let power = 0;
      for (let t = from; t < j; t++) power += frames[start + t].power;
      // Compensate for the lower acoustic energy of closed vowels.
      if ('iyu'.includes(keys[i])) power *= 4;
      if (keys[i] === 'e') power *= 1.8;
      vowels.push({from, to: j, power, letter: letters[i]});
    }
    while (j > from) frames[start + --j].phone = keys[i];
  }
  reduceVowels();
}

function pose(f) {
  const {gate, voice, energy, hiss, open, wide, round, phone} = f;
  if (!gate || phone === ' ') return rest();
  const target = shapes[phone];
  if (!target) return {
    open: gate * (.10 + voice * (.39 + .41 * open)),
    round: gate * round * voice, wide: gate * wide, teeth: gate * Math.max(hiss, .65 * wide), energy,
  };
  if (phone === 'm' || phone === 'b') return {...rest(), energy};
  const vowel = 'aouiey'.includes(phone);
  const weight = vowel ? .22 : .09;
  const reduction = f.reduction || 0;
  const rounding = 1 - .72 * reduction;
  const intensity = 1 - .18 * reduction;
  return {
    open: intensity * gate * (target[1] * (.50 + .45 * voice) + weight * open * voice * .45),
    round: rounding * gate * ((1 - weight) * target[2] + weight * round),
    wide: gate * ((1 - weight) * target[3] + weight * wide),
    teeth: gate * (.90 * target[4] + .10 * hiss), energy,
  };
}

// SpeechKit's general voices can also supply word boundaries. Ignore a partial
// timeline or one that resets partway through a multi-chunk utterance.
function alignWords(frames, words) {
  if (!Array.isArray(words) || !words.length) return false;
  const spans = [];
  let prev = 0, covered = 0;
  for (const {word, startMs, lengthMs} of words) {
    const start = Math.round(startMs * hz / 1000);
    const end = Math.round((startMs + lengthMs) * hz / 1000);
    if (!word || !(start >= prev && end > start && end <= frames.length + 2)) return false;
    for (let i = start; i < Math.min(end, frames.length); i++) covered += frames[i].gate;
    spans.push({word, start, end});
    prev = end;
  }
  if (covered < .8 * frames.reduce((sum, f) => sum + f.gate, 0)) return false;
  // Keep the true gaps quiet. A breath in a measured pause is not a vowel.
  let cursor = 0;
  for (const {word, start, end} of spans) {
    while (cursor < Math.min(start,frames.length)) frames[cursor++].phone = ' ';
    align(frames.slice(start, end), word);
    cursor = end;
  }
  while (cursor < frames.length) frames[cursor++].phone = ' ';
  return true;
}

// The lip edges anticipate speech. The mandible has more inertia, and can
// keep moving through a lip seal without snapping back to its rest position.
function kernel(key, lead, sigma, contrast = 1) {
  const radius = Math.ceil(3 * sigma);
  const weights = Array.from({length: 2 * radius + 1}, (_, i) =>
    Math.exp(-.5 * ((i - radius) / sigma) ** 2));
  const sum = weights.reduce((s, w) => s + w, 0);
  return {key, offset: lead - radius, weights: weights.map(w => contrast * w / sum)};
}
const filters = [
  kernel('open', 2, 3.95), kernel('round', 4, 4.65, 1.06),
  kernel('wide', 2, 4.45, 1.05), kernel('teeth', 2, 4.10), kernel('energy', 0, 2),
  kernel('jaw', 1, 5.85),
];

// Broad smoothing alone would leave the lips ajar on a brief М, Б or П.
// Anchor each complete lip seal, then ease into and out of it symmetrically.
function lipSeals(frames) {
  const seal = new Float32Array(frames.length);
  const closed = i => frames[i]?.phone === 'm' || frames[i]?.phone === 'b';
  for (let i = 0; i < frames.length;) {
    if (!closed(i)) { i++; continue; }
    const start = i;
    while (closed(i)) i++;
    const inset = Math.min(2.5, (i - 1 - start) / 2);
    const left = start + inset, right = i - 1 - inset;
    for (let t = Math.max(0, start - 11); t < Math.min(frames.length, i + 11); t++) {
      const dt = Math.max(0, left - t, t - right);
      seal[t] = Math.max(seal[t], Math.exp(-.5 * (dt / 3.5) ** 2));
    }
  }
  return seal;
}

// Choose a few phrase accents on the same 10 ms grid as the lips. Planning
// ahead lets the head lift just before a stressed vowel. Never nod per syllable.
function speechGestures(frames) {
  const count=frames.length;
  const turn=new Float32Array(count), nod=new Float32Array(count);
  const ease=x=>{x=clamp(x);return x*x*x*(10+x*(6*x-15))};
  function gesture(channel,start,peak,hold,end,amplitude){
    for(let i=Math.max(0,start);i<Math.min(end,count);i++){
      const gain=i<peak?ease((i-start)/(peak-start)):ease((end-i)/(end-hold));
      channel[i]+=amplitude*gain;
    }
  }
  const strength=frames.map(f=>f.voice*f.energy);
  const accents=[];
  let first=-1,last=-1;
  function phrase(from,to){
    if(to-from<9)return;
    // Break long stretches of uninterrupted sound at a weak syllable.
    while(to-from>205){
      let cut=from+150;
      for(let j=from+105;j<=Math.min(from+182,to-62);j++)
        if(strength[j]+.005*Math.abs(j-from-150)<strength[cut]+.005*Math.abs(cut-from-150))cut=j;
      phrase(from,cut);
      from=cut+1;
    }
    let accent=from,best=0;
    for(let j=from;j<=to;j++){
      let power=0;
      for(let k=Math.max(from,j-6);k<=Math.min(to,j+6);k++)power+=strength[k];
      const score=power*(1-.32*Math.abs((j-from)/(to-from)-.46));
      if(score>best){best=score;accent=j}
    }
    if(best>1.3)accents.push({from,to,accent,power:clamp(best/11)});
  }
  for(let i=0;i<=count;i++){
    if(i<count&&strength[i]>.14){
      if(first<0)first=i;
      last=i;
    }else if(first>=0&&(i-last>=19||i===count)){
      phrase(first,last);first=-1;
    }
  }
  const turns=[.44,1,-.82,-.26,.62,-.94,.18];
  const beats=[1,.52,-.57,.79,.43,-.48,.78];
  let lastBeat=-90;
  for(let k=0;k<accents.length;k++){
    const {from,to,accent,power}=accents[k];
    const span=to-from, size=(.6+.4*power)*Math.min(1,span/64);
    const peak=Math.max(from+22,Math.min(from+55,accent+9));
    const hold=Math.max(peak,to-29);
    gesture(turn,from-20,peak,hold,hold+69,turns[k%turns.length]*size);
    if(accent-lastBeat<85)continue;
    lastBeat=accent;
    const amount=(.6+.4*power)*beats[k%beats.length];
    gesture(nod,accent-39,accent-18,accent-18,accent+4,-.31*amount);
    gesture(nod,accent-19,accent+7,accent+8,accent+45,amount);
  }
  // Arrive at neutral before the sound ends, even for a clipped recording.
  for(let i=0;i<count;i++){
    const envelope=ease(i/28)*ease((count-1-i)/36);
    frames[i].turn=envelope*Math.max(-1,Math.min(1,turn[i]));
    frames[i].nod=envelope*nod[i];
  }
}

// Sample a cubic B-spline at the audio clock time. Velocity and acceleration
// stay continuous even at display rates above the 100 Hz analysis grid.
export function analyzeSpeech(buffer, text = '', wordTimings = []) {
  const samples = buffer.getChannelData(0);
  const duration = samples.length / buffer.sampleRate;
  if (!samples.length) return rest;
  const frames = features(samples, buffer.sampleRate);
  if (!alignWords(frames, wordTimings)) align(frames, String(text));
  const poses = frames.map(f => {
    const p = pose(f);
    p.jaw = p.open;
    return p;
  });
  const seals = lipSeals(frames);
  // Filter through short stops instead of gating the entire mouth on each
  // 10 ms silence. The finite windows restore the photo in real pauses.
  const smooth = poses.map((_, i) => {
    const out = rest();
    for (const {key, offset, weights} of filters) {
      let value = 0;
      for (let j = 0; j < weights.length; j++)
        value += weights[j] * (poses[i + offset + j]?.[key] || 0);
      out[key] = clamp(value);
    }
    const pressure = seals[i + 1] || 0;
    out.open *= 1 - pressure;
    out.teeth *= 1 - pressure;
    return out;
  });
  // Limit travel on both sides of fast plosives. Work on the audio grid
  // rather than the display clock, preserving contact at any refresh rate.
  const travel = 8.3 / hz;
  for (let i=1;i<smooth.length;i++)
    smooth[i].open = Math.min(smooth[i].open, smooth[i-1].open + travel);
  for (let i=smooth.length-2;i>=0;i--)
    smooth[i].open = Math.min(smooth[i].open, smooth[i+1].open + travel);
  speechGestures(frames);
  const zero = rest();
  return seconds => {
    if (!(seconds >= 0 && seconds < duration)) return rest();
    const pos = seconds * hz, i = Math.floor(pos), t = pos - i, u = 1 - t;
    const a = smooth[i-1] || zero, b = smooth[i] || zero;
    const c = smooth[i+1] || zero, d = smooth[i+2] || zero;
    const wa = u ** 3 / 6, wb = (4 - 6*t*t + 3*t*t*t) / 6;
    const wc = (4 - 6*u*u + 3*u*u*u) / 6, wd = t ** 3 / 6;
    const result = rest();
    for (const {key} of filters)
      result[key] = clamp(a[key] * wa + b[key] * wb + c[key] * wc + d[key] * wd);
    for(const key of ['turn','nod'])
      result[key]=(frames[i-1]?.[key]||0)*wa+frames[i][key]*wb+
        (frames[i+1]?.[key]||0)*wc+(frames[i+2]?.[key]||0)*wd;
    return result;
  };
}
