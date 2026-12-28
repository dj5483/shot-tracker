// How well can the player's height and the ball size replace the goal size and the distance?
const E=require('../engine.js'),{trial}=require('./montecarlo.js');const F=3.28084,G=[[24,8],[21,7],[18.5,6.5],[12,6]].map(([w,h])=>({w:w/F,h:h/F}));
const n=+process.argv[2]||12,base={back:5.5,h:1.6,fps:60,noise:.7,tap:2,dErr:.2,player:true,raw:true};let s=(+process.argv[3]||1)*7919;const rnd=()=>(s=(s*16807)%2147483647)/2147483647;for(let i=0;i<20*(+process.argv[3]||1);i++){rnd()}
for(let i=0;i<(+process.argv[3]||1)*37;i++)trial({...base,D:12});
for(let i=0;i<n;i++){const g=G[Math.floor(rnd()*3.3)%4],o={...base,goal:g,f:.77*(1+(rnd()+rnd()-1)*.16),D:7+rnd()*13},t=trial(o),L=E.chooseGoal(t.inp,G),own=L.find(c=>c.goal===g),b=L[0],full={...t.inp,dist:t.D+(rnd()-.5)*.5,_cam:undefined},m=E.measure(full);
const e=c=>c.res.error?null:c.res.val.slice(0,5).map((v,j)=>v-t.tr[j]);console.log(JSON.stringify({g:G.indexOf(g),pick:G.indexOf(b.goal),p:b.p,own:e(own),ownSd:own.res.error?null:own.res.sd,best:e(b),sp:t.tr[0],D:t.D,Dm:own.res.val?.[8],Dsd:own.res.sd?.[8],full:m.error?null:m.val.slice(0,5).map((v,j)=>v-t.tr[j])}))}
