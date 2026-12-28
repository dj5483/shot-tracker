// samples/<id>.json: the setup, tracked points and known values the page opens with
const fs=require('fs'),{execFileSync:x}=require('child_process');const N={curl:'Curling free kick, right foot',low:'Low shot, left foot, size 4 ball',side:'Side view, right foot'};
for(const id of Object.keys(N)){x('node',['tools/setup-from-truth.js',`samples/${id}.truth.json`,`/tmp/${id}.setup.json`]);console.log(id,x('node',['tools/measure-clip.js',`samples/${id}.mp4`,`/tmp/${id}.setup.json`,'--out-points',`/tmp/${id}.pts.json`]).toString().replace(/\s/g,''));
const s=JSON.parse(fs.readFileSync(`/tmp/${id}.setup.json`)),t=JSON.parse(fs.readFileSync(`samples/${id}.truth.json`));
fs.writeFileSync(`samples/${id}.json`,JSON.stringify({id,name:N[id],setup:s,points:JSON.parse(fs.readFileSync(`/tmp/${id}.pts.json`)),known:{foot:t.foot,speed:t.mph,lift:t.lift,curve:t.curveFt,across:t.acrossFt-t.goal.w*3.28084/2,height:t.heightFt,goal:[t.goal.w*3.28084,t.goal.h*3.28084],dist:t.dist/.9144}}))}
