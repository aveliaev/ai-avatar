import {analyzeSpeech} from './visemes.js';

const channels=['open','round','wide','teeth','jaw','turn','nod'];
const sampleRate=16000;
const fail=()=>{throw new Error('Не удалось прочитать озвучку ответа.')};

// The function returns mono 16 kHz, signed 16-bit little-endian PCM in a WAV.
// Decode it once at the original rate, independently of the output device.
function unpack(audio) {
  if(typeof audio!=='string'||audio.length>2600000)fail();
  let raw;
  try {raw=atob(audio)} catch {fail()}
  const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
  const view=new DataView(bytes.buffer);
  const u32=i=>view.getUint32(i,true), u16=i=>view.getUint16(i,true);
  if(raw.slice(0,4)!=='RIFF'||raw.slice(8,12)!=='WAVE'||u32(4)+8!==bytes.length)fail();
  let format=false;
  for(let i=12;i+8<=bytes.length;){
    const tag=raw.slice(i,i+4), size=u32(i+4), start=i+8;
    if(start+size>bytes.length)fail();
    if(tag==='fmt ') {
      if(size<16||u16(start)!==1||u16(start+2)!==1||u32(start+4)!==sampleRate||
         u16(start+12)!==2||u16(start+14)!==16)fail();
      format=true;
    }
    if(tag==='data'){
      if(!format||size<320||size%2||size>sampleRate*2*59)fail();
      const pcm=new Float32Array(size/2);
      for(let j=0;j<pcm.length;j++)pcm[j]=view.getInt16(start+j*2,true)/32768;
      return {bytes,pcm};
    }
    i=start+size+(size%2);
  }
  fail();
}

function waveform(pcm) {
  const size=62;
  const levels=Array.from({length:size},(_,i)=>{
    const part=pcm.subarray(i*pcm.length/size,(i+1)*pcm.length/size);
    return Math.sqrt(part.reduce((s,n)=>s+n*n,0)/part.length);
  });
  const peak=Math.max(1e-8,...levels);
  return levels.map(n=>Math.round(4+31*(n/peak)**.63));
}

function timings(words,duration) {
  if(!Array.isArray(words)||words.length>512)return [];
  const spans=[];
  let end=0;
  for(const item of words){
    const word=item?.word, startMs=Number(item?.startMs), lengthMs=Number(item?.lengthMs);
    if(typeof word!=='string'||!word||word.length>256||!(startMs>=end&&lengthMs>0)||
       startMs+lengthMs>duration*1000+20)return [];
    spans.push({word,startMs,lengthMs});
    end=startMs+lengthMs;
  }
  return spans;
}

function encode(track,duration){
  let bytes='';
  for(let i=0;i<Math.floor(duration*100);i++){
    const pose=track(i/100);
    for(const key of channels){
      const n=key==='turn'||key==='nod'?pose[key]*100+128:pose[key]*255;
      bytes+=String.fromCharCode(Math.max(0,Math.min(255,Math.round(n))));
    }
  }
  return btoa(bytes);
}

// Keep the original text for subtitles, including names, digits and punctuation.
// For voices without word boundaries, use the speech envelope to skip pauses.
function captions(text,words,pcm) {
  const normalize=s=>s.toLowerCase().replace(/ё/g,'е').replace(/[^\p{L}\p{N}]/gu,'');
  const offsets=new Map();
  let transcript='';
  for(const {word,startMs} of words){
    offsets.set(transcript.length,startMs/1000);
    transcript+=normalize(word);
  }
  if(normalize(text)!==transcript)offsets.clear();
  const active=[];
  for(let start=0;start<pcm.length;start+=160){
    const part=pcm.subarray(start,start+160);
    if(part.some(x=>Math.abs(x)>.012))active.push(start/sampleRate);
  }
  const lines=[];
  for(const token of text.split(/\s+/u)){
    const last=lines.at(-1);
    if(!last||last.length+1+token.length>42||(/[.!?…]$/u.test(last)&&last.length>=14)||
       (/[,;:]$/u.test(last)&&last.length>=27))lines.push(token);
    else lines[lines.length-1]+=' '+token;
  }
  const cues=[];
  let index=0,letters=0;
  for(const line of lines){
    const fraction=Math.min(.999,index/text.length);
    const approx=active[Math.floor(fraction*active.length)]??fraction*pcm.length/sampleRate;
    const time=index===0?0:offsets.get(letters)??approx;
    if(cues.length&&time<=cues.at(-1)[0])cues.at(-1)[1]+=' '+line;
    else cues.push([time,line]);
    index+=line.length+1;
    letters+=normalize(line).length;
  }
  return cues;
}

// The caller owns src. Revoke its URL when the response is replaced or discarded.
export async function prepareReply({text,audio,words}){
  if(typeof text!=='string'||!text.trim()||text.length>2000)fail();
  text=text.trim().replace(/\s+/gu,' ');
  const {bytes,pcm}=unpack(audio);
  const duration=pcm.length/sampleRate;
  const spans=timings(words,duration);
  const track=analyzeSpeech({sampleRate,getChannelData:()=>pcm},text,spans);
  const clip={id:'custom',text,duration,waveform:waveform(pcm),
    movement:encode(track,duration),cues:captions(text,spans,pcm)};
  clip.src=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));
  return clip;
}
