import {makeActor} from './actor.js';
import {clips} from './clips.js';

const $ = id => document.getElementById(id);
const audio = $('audio'), stage = $('stage'), scrub = $('scrub');
const title = $('headline').innerHTML, subtitle = $('subtitle').textContent;
const channels = ['open','round','wide','teeth','jaw','turn','nod'];
// Short, phrase-aligned captions stay below the lips on small screens.
const cues = {
  hello:[[0,'Привет! Я цифровой аватар Алексея.'],[2.8,'Ну, смотри.'],[3.85,'Это типа голосового чата.'],[6,'Ты задаёшь вопрос, я отвечаю.'],[8.4,'Короче, давай попробуем!']],
  who:[[0,'Я цифровой аватар Алексея.'],[2.55,'Отвечаю с помощью искусственного интеллекта,'],[5,'а мой голос создан по его записям.']],
  how:[[0,'Ну, смотри. Пока я говорю,'],[1.99,'прямо в твоём браузере'],[3.44,'губы на фото двигаются в такт моей речи.']],
  project:[[0,'Короче, сделай бота для холодильника.'],[2.5,'Пишешь ему, какие продукты остались,'],[4.72,'а он предлагает, что приготовить.']]
};
const settingsKey = 'alexey-avatar-display-v1';
let current, frames, bars, previousBar=-1, state='', toastTimer, seekTarget=null;
let motion='natural', captions=false;
try {
  const saved=JSON.parse(localStorage.getItem(settingsKey)||'{}');
  if(['natural','expressive','still'].includes(saved.motion)) motion=saved.motion;
  captions=saved.captions===true;
} catch {}
$('motion').value=motion;
$('captions').checked=captions;

function icon(button,name,label){
  button.querySelector('use').setAttribute('href','#'+name);
  button.setAttribute('aria-label',label);
  button.title=label;
}
function toast(text){
  clearTimeout(toastTimer);
  $('toast').textContent=text;
  $('toast').hidden=false;
  toastTimer=setTimeout(()=>$('toast').hidden=true,3300);
}

// Interpolate the prepared 100 Hz performance on the playback clock.
// No microphone, user audio, network inference or external scripts.
function poseAt(t){
  const frame=t*100, base=Math.floor(frame)*channels.length;
  if (base+channels.length>frames.length) return null;
  const frac=frame-Math.floor(frame), pose={};
  channels.forEach((key,i)=>{
    const a=frames[base+i], b=frames[base+i+channels.length]??a;
    const value=a+(b-a)*frac;
    pose[key]=i<5?value/255:(value-128)/100;
  });
  return pose;
}
function readPose(){
  const speaking=state==='playing'&&!audio.paused&&!audio.seeking;
  if(speaking) progress();
  return {mode:speaking?'speaking':'idle',headMotion:motion,pose:speaking?poseAt(audio.currentTime):null};
}
function stamp(t){
  return '0:'+String(Math.max(0,Math.round(t))).padStart(2,'0');
}
function progress(){
  const t=seekTarget??audio.currentTime;
  if(captions) {
    const line=cues[current.id].findLast(cue=>cue[0]<=t)[1];
    if($('words').textContent!==line)$('words').textContent=line;
  }
  const pos=Math.min(1,t/current.duration);
  if(seekTarget===null) scrub.value=t;
  const bar=Math.floor(pos*bars.length);
  if(bar!==previousBar){
    bars.forEach((b,i)=>b.classList.toggle('played',i<bar));
    previousBar=bar;
  }
  const time=state==='idle'||state==='ended'?stamp(current.duration):stamp(current.duration-t);
  if($('time').textContent!==time) $('time').textContent=time;
}
function setState(next){
  state=next;
  const speaking=next==='playing',active=speaking||next==='loading';
  const label=active?'Пауза':next==='paused'?'Продолжить':next==='ended'?'Ещё раз':
    current===clips[0]?'Послушать приветствие':'Послушать ответ';
  stage.classList.toggle('speaking',speaking);
  $('state').textContent=({playing:'Говорю',loading:'Загружаю запись…',paused:'Пауза',ended:'Выбери вопрос'})[next]||'Готов к разговору';
  $('words').hidden=!(captions&&speaking);
  icon($('toggle'),active?'pause':'play',label);
  $('playText').textContent=label;
  progress();
}
function select(clip){
  audio.pause();
  current=clip;
  frames=Uint8Array.from(atob(clip.movement),c=>c.charCodeAt(0));
  const welcome=clip===clips[0];
  const file=clip.id+'.wav';
  if(audio.getAttribute('src')!==file||audio.error) audio.src=file;
  else if(audio.readyState)audio.currentTime=0;
  seekTarget=null;
  document.body.classList.toggle('answer',!welcome);
  if(welcome) $('headline').innerHTML=title;
  else $('headline').textContent=clip.question;
  $('subtitle').textContent=welcome?subtitle:clip.text;
  $('words').textContent=cues[clip.id][0][1];
  $('home').hidden=welcome;
  for(const button of $('questions').children){
    const chosen=button.dataset.clip===clip.id;
    button.setAttribute('aria-pressed',String(chosen));
    button.querySelector('use').setAttribute('href',chosen?'#speaker':'#chevron');
  }
  scrub.max=clip.duration;
  bars=clip.waveform.map(height=>{
    const bar=document.createElement('i');
    bar.style.height=(height/35*100)+'%';
    return bar;
  });
  $('wave').replaceChildren(...bars);
  previousBar=-1;
  setState('idle');
}
function play(){
  const selected=current;
  if(audio.error)select(current);
  if(audio.ended)audio.currentTime=0;
  setState('loading');
  audio.play().catch(e=>{
    if(selected!==current||e.name==='AbortError')return;
    setState('idle');
    toast('Не удалось включить звук. Попробуй ещё раз.');
  });
}
function toggle(){
  if(audio.paused)play();
  else {audio.pause();setState('paused')}
}
for(const clip of clips.slice(1)){
  const button=document.createElement('button');
  button.dataset.clip=clip.id;
  button.textContent=clip.question;
  button.insertAdjacentHTML('beforeend','<svg aria-hidden="true"><use href="#chevron"/></svg>');
  button.onclick=()=>{
    if(current===clip)toggle();
    else {select(clip);play()}
    if(stage.getBoundingClientRect().top<-10)stage.scrollIntoView({block:'start'});
  };
  $('questions').append(button);
}
select(clips[0]);
$('toggle').onclick=toggle;
$('playText').onclick=toggle;
$('home').onclick=()=>{select(clips[0]);$('toggle').focus({preventScroll:true})};
audio.onplaying=()=>{if(!audio.paused)setState('playing')};
audio.onwaiting=()=>{if(!audio.paused)setState('loading')};
audio.onpause=()=>{if(audio.paused&&!audio.ended&&state!=='idle')setState('paused')};
audio.onended=()=>setState('ended');
audio.ontimeupdate=progress;
audio.onloadedmetadata=()=>{
  if(seekTarget!==null){audio.currentTime=seekTarget;seekTarget=null}
  progress();
};
scrub.oninput=()=>{
  const position=Number(scrub.value);
  if(audio.readyState)audio.currentTime=position;
  else seekTarget=position;
  if(audio.paused)setState('paused');
  progress();
};
$('sound').onclick=()=>{
  audio.muted=!audio.muted;
  icon($('sound'),audio.muted?'muted':'speaker',audio.muted?'Включить звук':'Выключить звук');
};
function zoom(expanded){
  document.body.classList.toggle('focus',expanded);
  icon($('zoom'),expanded?'shrink':'expand',expanded?'Свернуть портрет':'Увеличить портрет');
  document.querySelector('header').inert=expanded;
  for(const item of document.querySelectorAll('.copy,.choices,.note'))item.inert=expanded;
}
$('zoom').onclick=()=>zoom(!document.body.classList.contains('focus'));
document.addEventListener('keydown',e=>{
  if($('settings').open)return;
  if(e.key==='Escape')zoom(false);
  if(e.code==='Space'&&e.target===document.body){e.preventDefault();toggle()}
});
$('configure').onclick=()=>$('settings').showModal();
$('closeSettings').onclick=$('done').onclick=()=>$('settings').close();
$('motion').onchange=$('captions').onchange=()=>{
  motion=$('motion').value;
  captions=$('captions').checked;
  $('words').hidden=!(captions&&state==='playing');
  try{localStorage.setItem(settingsKey,JSON.stringify({motion,captions}))}catch{}
};
$('shareLink').onclick=async()=>{
  const url=location.origin+location.pathname;
  try{
    if(navigator.share){await navigator.share({title:document.title,url});return}
    await navigator.clipboard.writeText(url);
    toast('Ссылка скопирована');
  }catch(e){
    if(e.name!=='AbortError')window.prompt('Ссылка на аватара',url);
  }
};
window.addEventListener('pagehide',()=>audio.pause());
makeActor($('portrait'),readPose).then(()=>{
  requestAnimationFrame(()=>$('fallback').hidden=true);
}).catch(()=>{
  $('portrait').hidden=true;
  toast('Анимация недоступна. Записи можно послушать.');
});
