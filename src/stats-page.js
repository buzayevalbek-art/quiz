// Закрытая страница статистики (/stats). Данные приходят с /stats/data только с паролем STATS_KEY.
// Внутри страницы нет обратных кавычек и ${}: она хранится как строка.
export const STATS_PAGE = String.raw`<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#0b1020">
<title>Статистика — Buzayev</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600;700&family=Unbounded:wght@600;700&display=swap" rel="stylesheet">
<style>
:root{color-scheme:dark;--bg:#0b1020;--card:#ffffff0d;--line:#ffffff1a;--ink:#eef0ff;--mute:#9aa1cc;--vio:#8b6cff;--cyan:#3ee0d0;--good:#4ade80;--bad:#ff8a9a;--head:Unbounded,Onest,system-ui,sans-serif}
*{box-sizing:border-box;min-width:0}
html{background:radial-gradient(900px 520px at 85% -120px,#2b2370 0%,#0b102000 70%) fixed,var(--bg)}
body{margin:0;color:var(--ink);font:15px/1.5 Onest,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
.wrap{max-width:980px;margin:0 auto;padding:18px max(3vw,12px) 48px}
.top{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px}
.logo{display:flex;gap:9px;align-items:center;font:700 17px/1 var(--head)}
.logo i{width:15px;height:15px;border-radius:50%;background:linear-gradient(135deg,var(--vio),var(--cyan))}
h1{font:700 clamp(22px,5vw,32px)/1.15 var(--head);letter-spacing:-.02em;margin:6px 0 4px}
h2{font:600 17px/1.3 var(--head);margin:0 0 12px}
.sub{color:var(--mute);margin:0 0 16px}
.card{background:var(--card);border:1px solid #ffffff1f;border-radius:20px;padding:clamp(16px,3vw,26px);margin-bottom:14px}
.periods{display:flex;gap:6px;flex-wrap:wrap}
.periods button,.btn{font:inherit;font-size:14px;color:var(--ink);background:#ffffff0d;border:1.5px solid var(--line);border-radius:999px;padding:8px 14px;cursor:pointer;min-height:40px}
.periods button[aria-pressed=true]{background:var(--vio);border-color:var(--vio);color:#fff}
.btn.main{background:linear-gradient(90deg,#7c5cff,#3ec6d6);border:0;color:#fff;font-weight:600;border-radius:14px;padding:12px 18px}
input{font:inherit;font-size:16px;color:var(--ink);background:#ffffff0d;border:1.5px solid var(--line);border-radius:14px;padding:12px 14px;width:100%;outline:none}
input:focus{border-color:var(--vio)}
button:focus-visible,input:focus-visible{outline:3px solid var(--cyan);outline-offset:2px}
.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:14px}
.kpi{background:var(--card);border:1px solid #ffffff1f;border-radius:18px;padding:14px 16px}
.kpi small{display:block;color:var(--mute);font-size:13px}
.kpi b{display:block;font:700 clamp(24px,4.4vw,34px)/1.15 var(--head);letter-spacing:-.02em;margin-top:4px;font-variant-numeric:tabular-nums}
.kpi.hero{background:linear-gradient(135deg,#6d4dff40,#2bb8c933);border-color:#8b6cff66}
.funnel{display:grid;gap:10px}
.row{display:grid;grid-template-columns:minmax(0,13em) minmax(0,1fr);gap:12px;align-items:center}
.row .name{font-size:14px}
.row .name small{display:block;color:var(--mute);font-size:12px}
.track{position:relative;height:34px;border-radius:4px;background:#ffffff08}
.bar{position:absolute;left:0;top:0;bottom:0;border-radius:4px;background:var(--vio);min-width:2px;transition:width .5s cubic-bezier(.2,.8,.2,1)}
.row.lead .bar{background:linear-gradient(90deg,#7c5cff,#3ec6d6)}
.val{position:absolute;left:10px;top:0;bottom:0;display:flex;align-items:center;gap:8px;font-weight:600;font-variant-numeric:tabular-nums;font-size:14px;white-space:nowrap}
.val span{color:#d6daf5;font-weight:400}
.drop{color:var(--bad);font-size:12px;font-weight:500}
.row:hover .track{background:#ffffff12}
.tip{position:fixed;pointer-events:none;background:#161a30;border:1px solid #ffffff2a;border-radius:10px;padding:8px 10px;font-size:13px;line-height:1.45;box-shadow:0 10px 30px #0008;opacity:0;transition:opacity .12s;z-index:9;max-width:260px}
table{width:100%;min-width:560px;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}
th{text-align:right;color:var(--mute);font-weight:500;font-size:12px;padding:8px 8px;border-bottom:1px solid var(--line);white-space:nowrap}
td{text-align:right;padding:9px 8px;border-bottom:1px solid #ffffff0f;white-space:nowrap}
th:first-child,td:first-child{text-align:left;white-space:normal;word-break:break-word;min-width:10em}
tr:hover td{background:#ffffff06}
.scroll{overflow-x:auto;margin:0 -4px}
.conv{font-weight:600}
.note{color:var(--mute);font-size:13px;margin:10px 0 0}
.err{color:var(--bad);min-height:20px;margin:8px 0 0;font-size:14px}
.hide{display:none}
.login{max-width:420px;margin:12vh auto 0}
.login form{display:grid;gap:10px}
@media(max-width:640px){table{min-width:0}th:nth-child(3),td:nth-child(3),th:nth-child(4),td:nth-child(4){display:none}th:first-child,td:first-child{min-width:0}.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.row{grid-template-columns:minmax(0,1fr)}.row .name{display:flex;justify-content:space-between;gap:8px}.row .name small{display:inline}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
</style>
</head>
<body>
<div class="wrap">
  <div class="login card hide" id="login">
    <div class="logo"><i></i>Buzayev</div>
    <h1>Статистика</h1>
    <p class="sub">Введите пароль, который вы задали для статистики.</p>
    <form id="lf"><input id="key" type="password" autocomplete="current-password" placeholder="Пароль" aria-label="Пароль"><button class="btn main" type="submit">Войти</button></form>
    <p class="err" id="lerr"></p>
  </div>

  <div id="app" class="hide">
    <div class="top">
      <div class="logo"><i></i>Buzayev · статистика</div>
      <button class="btn" id="out" type="button">Выйти</button>
    </div>
    <div class="periods" role="group" aria-label="Период" id="periods">
      <button type="button" data-p="today" aria-pressed="true">Сегодня</button>
      <button type="button" data-p="yesterday" aria-pressed="false">Вчера</button>
      <button type="button" data-p="7" aria-pressed="false">7 дней</button>
      <button type="button" data-p="30" aria-pressed="false">30 дней</button>
      <button type="button" data-p="all" aria-pressed="false">Всё время</button>
    </div>
    <h1 id="title">Сегодня</h1>
    <p class="sub" id="range"></p>
    <p class="err" id="err"></p>

    <div class="kpis">
      <div class="kpi"><small>Зашли на сайт</small><b id="k-visit">—</b></div>
      <div class="kpi"><small>Начали опрос</small><b id="k-start">—</b></div>
      <div class="kpi"><small>Оставили заявку</small><b id="k-lead">—</b></div>
      <div class="kpi hero"><small>Конверсия сайта</small><b id="k-conv">—</b></div>
    </div>

    <section class="card">
      <h2>Воронка</h2>
      <div class="funnel" id="funnel"></div>
      <p class="note">Каждый человек считается один раз в день. Процент рядом с числом — от тех, кто зашёл на сайт; красным — сколько ушло на этом шаге. Переходы в Ads Manager обычно больше, чем «Зашли на сайт»: часть людей закрывает рекламу, не дождавшись загрузки страницы.</p>
    </section>

    <section class="card">
      <h2>По роликам</h2>
      <div class="scroll"><table id="t-content"></table></div>
      <p class="note">Название ролика — из метки utm_content в ссылке объявления.</p>
    </section>

    <section class="card">
      <h2>По городам</h2>
      <div class="scroll"><table id="t-city"></table></div>
      <p class="note">Город — примерный, по интернет-подключению. С мобильного интернета вместо города человека иногда виден город оператора, чаще всего Алматы или Астана.</p>
    </section>

    <section class="card">
      <h2>По площадкам</h2>
      <div class="scroll"><table id="t-src"></table></div>
    </section>

    <section class="card">
      <h2>По дням</h2>
      <div class="scroll"><table id="t-day"></table></div>
    </section>
  </div>
</div>
<div class="tip" id="tip" role="tooltip"></div>

<script>
(function(){
var EV=['visit','start','q2','q3','q4','q5','lead'];
var LAB={visit:'Зашли на сайт',start:'Начали опрос',q2:'Шаг 2 · бизнес',q3:'Шаг 3 · автоматизация',q4:'Шаг 4 · бюджет',q5:'Шаг 5 · контакты',lead:'Оставили заявку'};
var SRC={ig:'Instagram',fb:'Facebook',msg:'Messenger',an:'Audience Network',instagram:'Instagram',facebook:'Facebook'};
var $=function(id){return document.getElementById(id)};
var esc=function(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')};
var nf=new Intl.NumberFormat('ru-RU');
var pct=function(a,b){return String(b?Math.round(a/b*1000)/10:0).replace('.',',')};
var key='';try{key=localStorage.getItem('statsKey')||''}catch(e){}
var period='today';

function day(d){return d.toLocaleDateString('en-CA',{timeZone:'Asia/Almaty'})}
function range(p){var now=new Date(),to=day(now),from=to;
 if(p==='yesterday'){from=to=day(new Date(now-864e5))}
 else if(p==='7'){from=day(new Date(now-6*864e5))}
 else if(p==='30'){from=day(new Date(now-29*864e5))}
 else if(p==='all'){from='2026-01-01'}
 return {from:from,to:to}}
function ru(d){var a=d.split('-');return a[2]+'.'+a[1]+'.'+a[0]}

function show(logged){$('login').classList.toggle('hide',logged);$('app').classList.toggle('hide',!logged);if(!logged)$('key').focus()}

function load(){
 var r=range(period);$('err').textContent='';
 fetch('/stats/data?from='+r.from+'&to='+r.to,{headers:{'x-stats-key':key},cache:'no-store'}).then(function(res){
  return res.json().then(function(d){
   if(res.status===401||res.status===429){try{localStorage.removeItem('statsKey')}catch(e){}key='';show(false);$('lerr').textContent=d.error||'Неверный пароль';return}
   if(!res.ok){$('err').textContent=d.error||'Не удалось загрузить';return}
   show(true);try{localStorage.setItem('statsKey',key)}catch(e){}draw(d)})
 }).catch(function(){$('err').textContent='Нет связи с сервером. Обновите страницу.'})}

function draw(d){
 var f=d.funnel;
 $('range').textContent=d.from===d.to?ru(d.from):ru(d.from)+' — '+ru(d.to);
 $('k-visit').textContent=nf.format(f.visit);$('k-start').textContent=nf.format(f.start);
 $('k-lead').textContent=nf.format(f.lead);$('k-conv').textContent=String(d.conv).replace('.',',')+'%';
 var max=Math.max(f.visit,1),html='';
 EV.forEach(function(e,i){var n=f[e],prev=i?f[EV[i-1]]:0,lost=i&&prev?Math.max(prev-n,0):0;
  var tip='<b>'+LAB[e]+'</b><br>'+nf.format(n)+' чел. · '+pct(n,f.visit)+'% от зашедших'+(i?'<br>От предыдущего шага: '+pct(n,prev)+'%'+(lost?' (ушли '+nf.format(lost)+')':''):'');
  html+='<div class="row'+(e==='lead'?' lead':'')+'" data-tip="'+esc(tip)+'"><div class="name">'+LAB[e]+(i&&prev?'<small>'+pct(n,prev)+'% от предыдущего</small>':'')+'</div>'+
   '<div class="track"><div class="bar" style="width:'+(n/max*100)+'%"></div><div class="val">'+nf.format(n)+(i?' <span>'+pct(n,f.visit)+'%</span>':'')+(lost?' <em class="drop">−'+nf.format(lost)+'</em>':'')+'</div></div></div>'});
 $('funnel').innerHTML=html;
 table('t-content',d.byContent,'Ролик',function(k){return k||'без метки'});
 table('t-src',d.bySrc,'Площадка',function(k){return SRC[k]||k||'без метки'});
 table('t-city',d.byCity||[],'Город',function(k){return k||'не определён'});
 table('t-day',d.byDay.slice().reverse(),'День',ru);
}

function table(id,rows,first,name){
 var h='<thead><tr><th>'+first+'</th><th>Зашли</th><th>Начали</th><th>Контакты</th><th>Заявки</th><th>Конверсия</th></tr></thead><tbody>';
 if(!rows.length)h+='<tr><td colspan="6" style="text-align:left;color:var(--mute)">Пока нет данных за этот период</td></tr>';
 rows.forEach(function(r){h+='<tr><td>'+esc(name(r.k))+'</td><td>'+nf.format(r.visit)+'</td><td>'+nf.format(r.start)+'</td><td>'+nf.format(r.q5)+'</td><td>'+nf.format(r.lead)+'</td><td class="conv">'+String(r.conv).replace('.',',')+'%</td></tr>'});
 $(id).innerHTML=h+'</tbody>';
}

var tipEl=$('tip');
$('funnel').addEventListener('pointermove',function(e){var row=e.target.closest('.row');if(!row){tipEl.style.opacity=0;return}
 tipEl.innerHTML=row.dataset.tip;tipEl.style.opacity=1;
 var x=Math.min(e.clientX+14,innerWidth-tipEl.offsetWidth-8),y=e.clientY+16;if(y+tipEl.offsetHeight>innerHeight)y=e.clientY-tipEl.offsetHeight-12;
 tipEl.style.left=x+'px';tipEl.style.top=y+'px'});
$('funnel').addEventListener('pointerleave',function(){tipEl.style.opacity=0});

$('periods').addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;period=b.dataset.p;
 [].forEach.call($('periods').children,function(x){x.setAttribute('aria-pressed',x===b)});$('title').textContent=b.textContent;load()});
$('lf').addEventListener('submit',function(e){e.preventDefault();key=$('key').value.trim();$('lerr').textContent='';if(key)load()});
$('out').addEventListener('click',function(){try{localStorage.removeItem('statsKey')}catch(e){}key='';$('key').value='';show(false)});
if(key)load();else show(false);
setInterval(function(){if(key&&!document.hidden)load()},60000);
})();
</script>
</body>
</html>`;
