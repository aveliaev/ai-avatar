import {makeActor} from './actor.js';
import {clips} from './clips.js';

const endpoint='https://d5dnsvl123g0k39e9bfb.c9rejyzt.apigw.yandexcloud.net/ask';

// Confirm a live connection with a static gateway response. A slow TLS handshake
// can be retried here. Never retry a question, even if the response was lost.
async function connectToGateway(signal) {
  const url = new URL("/ready", endpoint);
  for (let attempt = 0; attempt < 8; attempt++) {
    if (signal.aborted) throw signal.reason;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(cancel, 1800 + 100 * attempt);
    try {
      const probe = await fetch(url, {
        credentials: "omit", cache: "no-store", redirect: "error", signal: controller.signal,
      });
      if (!probe.ok) throw new Error("Gateway unavailable");
      await probe.text();
      return;
    } catch (error) {
      if (signal.aborted || attempt === 7 || !controller.signal.aborted) throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    }
  }
}

const $ = id => document.getElementById(id);
const audio = $('audio'), stage = $('stage'), scrub = $('scrub');
const question=$('question'), sendQuestion=$('sendQuestion');
const title = $('headline').cloneNode(true), subtitle = $('subtitle').textContent;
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
let motion='natural', captions=false, request=null;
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
// Both built-in clips and synthesized replies share the same rig.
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
  if(!current?.duration)return;
  const t=seekTarget??audio.currentTime;
  if(captions) {
    const lines=current.cues??cues[current.id];
    const line=(lines.findLast(cue=>cue[0]<=t)??lines[0])[1];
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
  $('state').textContent=request?'Готовлю ответ…':
    ({playing:'Говорю',loading:'Загружаю запись…',paused:'Пауза'})[next]||'Готов к разговору';
  $('words').hidden=!(captions&&speaking);
  icon($('toggle'),active?'pause':'play',label);
  $('playText').textContent=label;
  progress();
}
function select(clip){
  cancelRequest();
  message('');
  audio.pause();
  const previous=current;
  current=clip;
  frames=Uint8Array.from(atob(clip.movement||''),c=>c.charCodeAt(0));
  const welcome=clip===clips[0];
  const custom=clip.id==='custom';
  const file=custom?clip.src:clip.id+'.wav';
  $('player').hidden=!file;
  if(!file){
    audio.removeAttribute('src');
    audio.load();
  } else if(audio.getAttribute('src')!==file||audio.error) audio.src=file;
  else if(audio.readyState)audio.currentTime=0;
  if(previous?.src&&previous.src!==file)URL.revokeObjectURL(previous.src);
  seekTarget=null;
  document.body.classList.toggle('answer',!welcome);
  document.body.classList.toggle('custom',custom);
  if(welcome) $('headline').replaceChildren(...title.cloneNode(true).childNodes);
  else $('headline').textContent=clip.question;
  $('subtitle').textContent=welcome?subtitle:clip.text;
  $('words').textContent=(clip.cues??cues[clip.id])?.[0]?.[1]||'';
  $('home').hidden=welcome;
  for(const button of $('questions').children){
    const chosen=button.dataset.clip===clip.id;
    button.setAttribute('aria-pressed',String(chosen));
    button.querySelector('use').setAttribute('href',chosen?'#speaker':'#chevron');
  }
  scrub.max=clip.duration||1;
  bars=(clip.waveform||[]).map(height=>{
    const bar=document.createElement('i');
    bar.style.height=(height/35*100)+'%';
    return bar;
  });
  $('wave').replaceChildren(...bars);
  previousBar=-1;
  setState('idle');
}
function play(){
  if(!current.duration)return;
  const selected=current;
  if(audio.error)select(current);
  if(audio.ended)audio.currentTime=0;
  setState('loading');
  audio.play().catch(e=>{
    if(selected!==current||e.name==='AbortError')return;
    setState('idle');
    toast(e.name==='NotAllowedError'?'Нажми кнопку воспроизведения, чтобы услышать ответ.':'Не удалось включить звук. Попробуй ещё раз.');
  });
}
function toggle(){
  if(!current.duration)return;
  cancelRequest();
  if(audio.paused)play();
  else {audio.pause();setState('paused')}
}
function message(text){
  $('askError').textContent=text;
  $('askError').hidden=!text;
}
function refreshForm(){
  const busy=!!request;
  $('pending').hidden=!busy;
  question.hidden=busy;
  sendQuestion.disabled=!busy&&!question.value.trim();
  icon(sendQuestion,busy?'close':'send',busy?'Отменить запрос':'Отправить вопрос');
  $('charCount').hidden=busy||question.value.length<255;
  $('charCount').textContent=question.value.length+'/300';
  $('askForm').classList.toggle('busy',busy);
  $('zoom').disabled=busy;
  if(!busy){
    question.style.height='auto';
    question.style.height=Math.min(84,question.scrollHeight)+'px';
  }
}
function cancelRequest(){
  if(!request)return;
  request.abort();
  request=null;
  refreshForm();
  setState(state);
}
function explain(status,data){
  const reason=typeof data?.error==='string'?data.error.trim():'';
  if([400,429,503].includes(status)&&reason.length<=160&&/[а-яё]/iu.test(reason)&&!/[<>\n]|https?:/i.test(reason))return reason;
  if(status===429)return 'Лимит вопросов исчерпан. Готовые ответы по-прежнему доступны.';
  if(status===400)return 'Напиши вопрос длиной от 1 до 300 символов.';
  return 'Сейчас не получается ответить. Попробуй позже или выбери готовый ответ.';
}
question.oninput=()=>{message('');refreshForm()};
question.onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){
    e.preventDefault();
    if(!sendQuestion.disabled)$('askForm').requestSubmit();
  }
};
$('askForm').onsubmit=async e=>{
  e.preventDefault();
  if(request){cancelRequest();return}
  const prompt=question.value.trim();
  if(!prompt||prompt.length>300){message(explain(400));return}
  const controller=request=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),55000);
  audio.pause();
  message('');
  question.blur();
  refreshForm();
  setState(state==='playing'||state==='loading'?'paused':state);
  try{
    await connectToGateway(controller.signal);
    const response=await fetch(endpoint,{
      method:'POST',signal:controller.signal,credentials:'omit',redirect:'error',cache:'no-store',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({question:prompt})
    });
    const data=await response.json().catch(()=>null);
    if(controller!==request)return;
    if(!response.ok||typeof data?.text!=='string'||!data.text.trim()||data.text.length>2000){
      message(explain(response.status,data));
      return;
    }
    let reply={id:'custom',text:data.text.trim()};
    if(data.audio){
      try{
        const {prepareReply}=await import('./cloud-player.js?v=cloud1');
        if(controller!==request)return;
        reply=await prepareReply(data);
      }catch{/* Text remains readable if audio decoding fails. */}
    }
    if(controller!==request){
      if(reply.src)URL.revokeObjectURL(reply.src);
      return;
    }
    request=null;
    question.value='';
    refreshForm();
    select({...reply,question:prompt});
    if(stage.getBoundingClientRect().top<-10)stage.scrollIntoView({block:'start'});
    if(reply.src)play();
    else message('Озвучка временно недоступна. Ответ можно прочитать выше.');
  }catch{
    if(controller===request)message(controller.signal.aborted?'Ответ задержался. Попробуй позже.':'Нет связи с Yandex Cloud. Проверь интернет или выбери готовый ответ.');
  }finally{
    clearTimeout(timeout);
    if(controller===request){
      request=null;
      refreshForm();
      setState(state);
    }
  }
};
refreshForm();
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
  for(const item of document.querySelectorAll('.copy,.choices,.ask'))item.inert=expanded;
}
$('zoom').onclick=()=>zoom(!document.body.classList.contains('focus'));
document.addEventListener('keydown',e=>{
  if($('settings').open)return;
  if(e.key==='Escape'){cancelRequest();zoom(false)}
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
window.addEventListener('pagehide',e=>{
  cancelRequest();
  audio.pause();
  if(!e.persisted&&current?.src)URL.revokeObjectURL(current.src);
});
makeActor($('portrait'),readPose).then(()=>{
  requestAnimationFrame(()=>$('fallback').hidden=true);
}).catch(()=>{
  $('portrait').hidden=true;
  toast('Анимация недоступна. Записи можно послушать.');
});
