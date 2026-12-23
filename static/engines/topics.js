'use strict';

// Deterministic matching. A category link is weaker than a word in a title.
const TopicEngine = (() => {
  const {normalize} = typeof module==='undefined'?KeywordEngine:require('./keywords.js');
  const skip=new Set('the for with how why what who and new today news live telugu hindi tamil english facts video videos shorts viral latest update trending full short vs official channel'.split(' '));
  const words=text=>new Set(normalize(text).split(' ').filter(w=>w.length>=3 && !skip.has(w) && !/^\d+$/.test(w)));
  const themes=[
    ['precious metals','gold silver bullion బంగారం బంగారు వెండి सोना सोने चांदी ಚಿನ್ನ தங்கம்'],
    ['markets and trade','gold finance financial trading stocks stock investments nifty inflation market imports import exports economy tax banking bank బంగారం దిగుమతి మార్కెట్ బ్యాంకు స్టాక్ स्टॉक शेयर வங்கி'],
    ['wildlife','animal animals ant ants wildlife jungle forest tiger gecko lion snake insect insects పులి చీమ జంతువులు సింహం'],
    ['cricket','cricket cricketer ipl bcci wicket bowler batting cricketing క్రికెట్ బౌలర్ क्रिकेट'],
    ['football','football fifa soccer arsenal madrid barcelona premier ఫుట్బాల్ फुटबॉल'],
    ['technology','tech technology smartphone mobile software android iphone samsung coloros oneplus oppo gadgets టెక్నాలజీ'],
    ['entertainment','film cinema movie trailer teaser movies actor actress bollywood tollywood సినిమా చిత్రం'],
    ['food','cooking recipe recipes food kitchen biryani curry వంట వంటలు'],
    ['space','space nasa isro rocket moon astronomy satellite చంద్రుడు అంతరిక్షం']
  ].map(([label,text])=>[label,words(text)]);
  const overlap=(a,b)=>[...a].find(w=>b.has(w));
  function rank(items, uploads=[], niches=[]) {
    const profiles=[...uploads.filter(v=>v.title && !['upcoming','live'].includes(v.broadcast)),
      ...niches.map(title=>({title,niche:true}))].map(v=>({...v,terms:words(v.title+' '+(v.tags||''))}));
    const telugu=/[ఀ-౿]|\btelugu\b/i;
    const preferTelugu=uploads.length>0 && uploads.filter(v=>telugu.test(v.title)).length>uploads.length/2;
    const seen=new Set();
    const ranked=[];
    for(const t of items){
      const key=normalize(t.term);
      if(!key || seen.has(key))continue;
      seen.add(key);
      const tokens=words(key);
      let fit=0,reason='',ref=null;
      for(const v of profiles){
        const exact=overlap(tokens,v.terms);
        const theme=themes.find(([,set])=>overlap(tokens,set)&&overlap(v.terms,set));
        const points=exact?3:theme?2:0;
        if(points>fit || (points && points===fit && (v.vph||0)>(ref?.vph||0))){
          fit=points;reason=exact?'Shared keyword “'+exact+'”':'Shared topic · '+theme[0];ref=v;
        }
      }
      const recent=uploads.some(v=>normalize(v.title)===key);
      const languageMatch=preferTelugu && telugu.test(t.term);
      const priority=(t.score||0)+fit*24+(languageMatch?18:0)-(recent?50:0);
      ranked.push({...t,fit,reason,ref,priority,recent,languageMatch});
    }
    return ranked.sort((a,b)=>b.priority-a.priority || b.started-a.started);
  }
  return {rank};
})();
if(typeof module!=='undefined')module.exports=TopicEngine;

// Keep measured changes separate from the average since publication.
function topicVideos(rows,ownId){
  const groups={video:[],short:[]};
  const seen=new Set();
  for(const v of rows){
    if(!v.video_id || seen.has(v.video_id) || (ownId && v.channel_id===ownId) ||
       ['live','upcoming'].includes(v.broadcast))continue;
    seen.add(v.video_id);
    const seconds=String(v.duration||'').split(':').reduce((n,x)=>n*60+Number(x),0);
    const known=v.media_type==='short'||v.media_type==='video'||seconds>180;
    const short=v.media_type==='short'||(!known && /#shorts?\b/i.test(v.title+' '+(v.tags||'')));
    groups[short?'short':'video'].push({...v,estimated:!known,pace:v.recent_vph??v.vph});
  }
  for(const group of Object.values(groups))group.sort((a,b)=>(b.pace??-1)-(a.pace??-1));
  return groups;
}
if(typeof module!=='undefined')module.exports.topicVideos=topicVideos;
