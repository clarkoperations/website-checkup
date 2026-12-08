function tokens(s) {
  return String(s||'').toLowerCase().split(/[\s,;]+/).filter(Boolean);
}
export function robotsNoindex(meta=[], header='') {
  // Only page-wide or Googlebot-specific directives. Do not mistake a scoped
  // rule for another crawler, max-snippet values, or an unrelated word.
  if(meta.some(d=>['robots','googlebot'].includes(d.name)&&tokens(d.content).some(t=>t==='noindex'||t==='none')))return true;
  let applies=true;
  for (let clause of String(header).split(',')) {
    clause=clause.trim();
    const scoped=clause.match(/^([\w*-]+)\s*:\s*(.*)$/);
    if(scoped && !/^(?:max-snippet|max-image-preview|max-video-preview|unavailable_after)$/i.test(scoped[1])) {
      applies=/^(?:googlebot|\*)$/i.test(scoped[1]);clause=scoped[2];
    }
    if(applies&&tokens(clause).some(t=>t==='noindex'||t==='none'))return true;
  }
  return false;
}
export function pageEvidence(parsed,url,robotsHeader='') {
  const seo=parsed.seo;
  if(!seo)return {title:'',description:'',canonical:[],viewport:null,findings:[]};
  const title=seo.title.replace(/\s+/g,' ').trim().slice(0,180);
  const description=seo.description.trim().slice(0,180);
  const canonical=seo.canonical.slice(0,8).map(h=>{
    try{const u=new URL(h,url);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href.slice(0,420):null;}catch{return null;}
  }).filter(Boolean);
  const findings=[];
  const add=(state,title,evidence)=>findings.push({state,title,evidence});
  if(robotsNoindex(seo.robots,robotsHeader))add('verified','Page explicitly asks not to be indexed','A robots meta directive or response header says noindex or none. Confirm this is intended before changing it.');
  if(!title)add('verified','No page title in the HTML','The HTML head had no non-empty title. A browser script could add one later.');
  if(!description)add('manual','No meta description detected','The checked HTML did not include a populated meta description. Review this for pages intended to appear in search.');
  if(new Set(canonical).size>1)add('verified','Conflicting canonical links','The HTML lists more than one canonical URL: '+[...new Set(canonical)].slice(0,2).join(' and ')+'.');
  if(!seo.viewport)add('manual','No mobile viewport setting detected','The HTML did not declare a viewport. Confirm the page fits a phone screen before recommending a fix.');
  if(!seo.lang)add('manual','Page language not declared in HTML','The checked markup did not declare a language on the html element. Confirm in the browser before publishing a finding.');
  if(seo.imagesMissingAlt)add('manual','Images need an alternative-text review',seo.imagesMissingAlt+' image(s) in the HTML lack an alt attribute. Confirm which are informative; decorative images can use an empty alt.');
  return {title,description,canonical,viewport:seo.viewport||null,findings};
}
