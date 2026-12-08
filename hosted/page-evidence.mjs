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

const clean=s=>String(s||'').replace(/\s+/g,' ').trim();
const genericControl=/^(?:click here|learn more|read more|more|here|go|tap here)[.!›»→ ]*$/i;
const genericTitle=/^(?:home(?:page)?|welcome(?: to (?:our|the) (?:site|website))?|untitled(?: document)?|services|our services|about(?: us)?)[.! ]*$/i;
const fieldsOfInterest=new Set(['text','email','tel','textarea','select','number','url','date','search','checkbox','radio','password','file']);
const visible=e=>!e.hasAttribute('hidden')&&e.getAttribute('aria-hidden')?.toLowerCase()!=='true'&&
  !/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!important\s*)?(?:;|$)/i.test(e.getAttribute('style')||'');
function capture(target,t,limit=240){
  if(target.text.length<limit)target.text+=t.text.slice(0,limit-target.text.length);
}
export function collectScan(rewriter,html) {
  const fields=[],labels=[],headings=[],controls=[],refs=new Map(),schemas=[];
  let heading,control,label,ref,ld,hiddenDepth=0;
  rewriter.on('[hidden], [aria-hidden], [style]',{element(e){
    if(visible(e))return;
    try{e.onEndTag(()=>{hiddenDepth--;});hiddenDepth++;}catch{/* Void element; checked directly. */}
  }})
    .on('h1',{element(e){if(hiddenDepth||!visible(e)||headings.length>=12)return;const row={text:''};heading=row;headings.push(row);e.onEndTag(()=>{if(heading===row)heading=null;});},text(t){if(heading)capture(heading,t);}})
    .on('a[href],button',{element(e){
      if(controls.length>=350||hiddenDepth||!visible(e))return;
      const row={text:'',aria:e.getAttribute('aria-label')||'',title:e.getAttribute('title')||'',refs:clean(e.getAttribute('aria-labelledby')),kind:e.tagName==='button'?'Button':'Link',imageAlt:false};
      controls.push(row);control=row;e.onEndTag(()=>{if(control===row)control=null;});
    },text(t){if(control)capture(control,t);}})
    .on('a img[alt],button img[alt]',{element(e){if(control&&clean(e.getAttribute('alt')))control.imageAlt=true;}})
    .on('label',{element(e){
      if(labels.length>=350)return;
      const row={id:e.getAttribute('for')||'',text:'',aria:e.getAttribute('aria-label')||''};
      labels.push(row);label=row;e.onEndTag(()=>{if(label===row)label=null;});
    },text(t){if(label)capture(label,t);}})
    .on('form input, form textarea, form select',{element(e){
      const type=e.tagName==='input'?(e.getAttribute('type')||'text').toLowerCase():e.tagName;
      if(fields.length>=250||!fieldsOfInterest.has(type)||hiddenDepth||!visible(e))return;
      fields.push({type,id:e.getAttribute('id')||'',aria:e.getAttribute('aria-label')||'',refs:clean(e.getAttribute('aria-labelledby')),title:e.getAttribute('title')||'',wrap:label&&!label.id?label:null});
    }})
    .on('[id]',{
      element(e){
        const id=e.getAttribute('id');if(refs.size>=800||refs.has(id))return;
        const row={text:'',parent:ref};ref=row;refs.set(id,row);
        // Void and self-closing elements cannot provide referenced text.
        try{e.onEndTag(()=>{if(ref===row)ref=row.parent;});}catch{ref=row.parent;}
      },
      text(t){for(let row=ref,n=0;row&&n++<24;row=row.parent)capture(row,t);}
    })
    .on('script[type="application/ld+json"]',{
      element(e){
        if(schemas.length>=12)return;
        const row={text:''};schemas.push(row);ld=row;e.onEndTag(()=>{if(ld===row)ld=null;});
      },text(t){if(ld)capture(ld,t,24_000);}
    });
  return ()=>{
    let schemaAddress=false,schemaHours=false,budget=240;
    function visit(node,depth=0){
      if(depth>7||!node||typeof node!=='object'||budget--<=0)return;
      if(Array.isArray(node)){for(const child of node.slice(0,40))visit(child,depth+1);return;}
      const type=Array.isArray(node['@type'])?node['@type'].join(' '):String(node['@type']||'');
      const address=node.address;
      if((address&&typeof address==='object'&&clean(address.streetAddress))||
         (/PostalAddress\b/i.test(type)&&clean(node.streetAddress)))schemaAddress=true;
      if((typeof node.openingHours==='string'&&clean(node.openingHours))||
         (Array.isArray(node.openingHours)&&node.openingHours.some(x=>typeof x==='string'&&clean(x)))||
         [node.openingHoursSpecification].flat().some(x=>x&&typeof x==='object'&&clean(x.opens)&&clean(x.closes)))schemaHours=true;
      for(const k of ['@graph','mainEntity','location'])visit(node[k],depth+1);
    }
    for(const row of schemas){try{visit(JSON.parse(row.text));}catch{}}
    const source=html.replace(/<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ');
    const words=source.replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|ndash|mdash);|&#(?:160|8211|8212);/gi,' ');
    const street=/\b\d{1,6}\s+(?:[\w.'-]+\s+){1,7}(?:street|st|avenue|ave|road|rd|drive|dr|boulevard|blvd|lane|ln|way|court|ct|highway|hwy|place|pl|terrace|ter)\b/i;
    const times=/\b(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b[^.!?]{0,75}?\b(?:1[0-2]|0?[1-9])(?::[0-5]\d)?\s*(?:a\.?m\.?|p\.?m\.?)\b/i;
    const labelText=x=>!!(clean(x?.text)||clean(x?.aria));
    const explicit=new Set(labels.filter(x=>x.id&&labelText(x)).map(x=>x.id));
    const refText=x=>!!x&&x.split(/\s+/).some(id=>clean(refs.get(id)?.text));
    return {
      headings:headings.map(x=>clean(x.text)).filter(Boolean),
      vague:controls.flatMap(x=>{const title=(clean(x.aria)||clean(x.text)||clean(x.title));return !x.imageAlt&&!refText(x.refs)&&genericControl.test(title)?[{kind:x.kind,text:title}]:[];}),
      unlabeled:fields.filter(x=>!clean(x.aria)&&!refText(x.refs)&&!clean(x.title)&&!labelText(x.wrap)&&!explicit.has(x.id)).map(x=>x.type),
      location:street.test(words)?'page text':schemaAddress?'structured data':null,
      hours:times.test(words)?'page text':schemaHours?'structured data':null
    };
  };
}

const CONTACT_PATH=/(?:^contact[.! ]*$|\b(?:contact (?:us|me|our team|the team)|get in touch|book(?: now| online| a (?:call|consultation|visit|service|table|session|appointment))|request (?:a )?(?:(?:free|custom) )?(?:quote|consultation)|get (?:a )?(?:free )?(?:quote|estimate)|schedule (?:a )?(?:call|appointment))\b)/i;
export function scanEvidence(parsed,url,title) {
  const signals=parsed.scan;
  if(!signals)return null;
  const findings=[];
  const add=(state,title,evidence,rank)=>findings.push({state,title,evidence,rank});
  const phones=parsed.links.some(x=>/^tel:.+/i.test(x.href));
  const emails=parsed.links.some(x=>/^mailto:.+/i.test(x.href));
  const other=parsed.links.some(x=>{
    if(!CONTACT_PATH.test(clean(x.text))&&!/(?:^|\/)contact(?:[-/]|$)/i.test(x.href))return false;
    if(x.href.startsWith('#')){
      try{return parsed.ids?.has(decodeURIComponent(x.href.slice(1)));}catch{return false;}
    }
    try{const u=new URL(x.href,url);return /^https?:$/.test(u.protocol)&&u.href!==url;}catch{return false;}
  });
  const routes=[
    parsed.hasForm?'form in HTML or a form embed':null,
    phones?'clickable phone':parsed.markers?.phone?'phone in text':null,
    emails?'clickable email':parsed.markers?.email?'email in text':parsed.markers?.protectedEmail?'protected email marker':null,
    other?'contact or booking link (destination not checked)':null
  ].filter(Boolean);
  const observations=[
    {label:'Can customers reach you?',evidence:routes.length?'Found '+routes.join(', ')+'. No call, email, or form submission was tested.':'No contact route verified from this page’s HTML. Check the rendered page and mobile menu before recommending a change.'},
    {label:'Location',evidence:signals.location?'Street address detected in '+signals.location+'.':'Street address not verified here. Not every business should publish one.'},
    {label:'Hours',evidence:signals.hours?'Opening hours detected in '+signals.hours+'.':'Opening hours not verified here. They may be posted elsewhere or not apply.'}
  ];
  if(signals.unlabeled.length){
    const names={textarea:'message / long-answer field',tel:'phone field',select:'dropdown'};
    const fields=[...new Set(signals.unlabeled)].slice(0,5).map(x=>names[x]||x+' field');
    add('verified','Form fields have no label in the checked HTML',
      signals.unlabeled.length+(signals.unlabeled.length===1?' field without':' fields without')+' a label I could verify: '+fields.join(', ')+'. Check the rendered form, then give each affected field a descriptive label.',10);
  }
  if(signals.vague.length){
    const kinds=[...new Set(signals.vague.map(x=>x.kind.toLowerCase()))];
    const examples=[...new Set(signals.vague.map(x=>x.text))].slice(0,3);
    add('manual','Some '+kinds.join(' and ')+' text is vague on its own',
      signals.vague.length+(signals.vague.length===1?' occurrence':' occurrences')+', including '+examples.map(x=>'“'+x+'”').join(', ')+'. If surrounding context does not make the action clear, name the destination or action.',30);
  }
  const weakHeading=signals.headings.length>0&&signals.headings.every(x=>genericTitle.test(x));
  const weakTitle=!!title&&genericTitle.test(title);
  if(weakHeading||weakTitle){
    const parts=[weakTitle?'title “'+title+'”':null,weakHeading?'main heading “'+signals.headings[0]+'”':null].filter(Boolean);
    add('manual','Check whether the page says what the business offers',
      'Found '+parts.join(' and ')+'. If this is a landing or service page, use wording that explains the offer.',34);
  }
  observations.push({label:'Not tested',evidence:'Mobile layout, actual load speed, and how the page behaves after scripts run.'});
  return {findings,observations};
}
