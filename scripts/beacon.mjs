// The first-party page-view beacon for a page that is built outside this site and
// served by it: the sidedock landing page (scripts/sync-sidedock.mjs). Sadak's
// repository has a copy in tools/deploy/beacon.mjs. Everything from rnd() to view()
// is the portfolio's script in app/layout.tsx, unchanged except that more than one
// host is allowed; change them together. Only the click handler differs: it picks
// elements by selector instead of by data-event, and sends the same fields (e, and
// x_* for the details).
export const BEACON_PATH = "/n.txt";

// hosts    host names the beacon runs on; anywhere else it does nothing
// clicks   source of an array of [selector, function(el) returning
//          [event name, { detail: value }]]. First match wins.
// helpers  source of functions the click entries use
// script   the script that added it, named in the page's comment
export const beaconTag = ({ hosts, clicks, helpers = "", script }) => `<script>
/* First-party page-view beacon, added by vootlachaitanya.com (${script}). No cookies, no third party. */
(function(){try{
var HS=${JSON.stringify(hosts)},P=${JSON.stringify(BEACON_PATH)},K="vc-notrack",h=location.hostname;
if(HS.indexOf(h)<0)return;
var nt=new URLSearchParams(location.search).get("notrack");
try{if(nt==="1")localStorage.setItem(K,"1");if(nt==="0")localStorage.removeItem(K);if(localStorage.getItem(K)==="1")return}catch(e){}
function rnd(){return Math.random().toString(36).slice(2,10)}
function send(o){o.z=rnd().slice(0,6);var u=P+"?"+new URLSearchParams(o);
try{fetch(u,{keepalive:true,credentials:"omit",cache:"no-store"})}catch(e){new Image().src=u}}
var tz="",lang="";
try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone||""}catch(e){}
try{lang=navigator.language||""}catch(e){}
var last=null,ref=document.referrer,vid="",vis=0,acc=0,deep=0;
function depth(){var d=document.documentElement,b=document.body;
var t=Math.max(d.scrollHeight,b?b.scrollHeight:0,1);return Math.min(100,Math.round((scrollY+innerHeight)/t*100))}
function leave(){if(!vid)return;var now=Date.now();
if(vis){acc+=now-vis;vis=document.visibilityState==="visible"?now:0}
deep=Math.max(deep,depth());
send({t:"l",p:last,i:vid,s:String(Math.round(acc/1000)),d:String(deep)})}
function view(){var p=location.pathname;if(p===last)return;if(vid)leave();
last=p;vid=rnd();acc=0;deep=0;vis=document.visibilityState==="visible"?Date.now():0;
var o={t:"v",p:p,i:vid,w:String(innerWidth)};if(tz)o.tz=tz;if(lang)o.l=lang;
if(ref){try{var r=new URL(ref);if(r.hostname!==h)o.r=r.hostname+r.pathname}catch(e){}ref=""}
var s=new URLSearchParams(location.search);
["source","medium","campaign"].forEach(function(k){var v=s.get("utm_"+k);if(v)o[k]=v});
send(o)}
addEventListener("scroll",function(){var x=depth();if(x>deep)deep=x},{passive:true});
document.addEventListener("visibilitychange",function(){
if(document.visibilityState==="hidden")leave();else if(!vis)vis=Date.now()});
function wrap(n){var f=history[n];history[n]=function(){var x=f.apply(this,arguments);setTimeout(view,0);return x}}
wrap("pushState");wrap("replaceState");
addEventListener("popstate",function(){setTimeout(view,0)});
${helpers}var CL=${clicks};
document.addEventListener("click",function(ev){var t=ev.target;if(!t||!t.closest)return;
for(var i=0;i<CL.length;i++){var el=t.closest(CL[i][0]);if(!el)continue;
var m=CL[i][1](el),o={t:"e",p:location.pathname,e:m[0]};
for(var k in m[1])if(m[1][k])o["x_"+k]=m[1][k];
send(o);return}},true);
view()}catch(e){}})();
</script>`;
