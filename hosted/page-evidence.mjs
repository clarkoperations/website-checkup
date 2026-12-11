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
// Report explicit source settings, not the effective behavior of a browser.
// https://www.w3.org/WAI/standards-guidelines/act/rules/b4f0c3/
export function viewportZoomEvidence(viewports=[]){
  const evidence=new Set();
  for(const viewport of viewports.slice(0,12)){
    const directives=new Map();
    for(const [,property,value] of viewport.matchAll(/(?:^|[,;\s])(user-scalable|maximum-scale)\s*=\s*([^,;\s=]+)/gi)){
      directives.set(property.toLowerCase(),value.toLowerCase());
    }
    const scalable=directives.get('user-scalable');
    if(scalable==='no'||scalable==='0')evidence.add('user-scalable='+scalable);
    const cap=directives.get('maximum-scale')||'';
    const scale=cap==='yes'?1:/^[+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(cap)?Number(cap):NaN;
    if(scale>0&&scale<2)evidence.add('maximum-scale='+cap);
  }
  return [...evidence];
}

export function pageEvidence(parsed,url,robotsHeader='') {
  const seo=parsed.seo;
  if(!seo)return {title:'',description:'',canonical:[],viewport:null,findings:[]};
  const normalizedTitle=seo.title.replace(/\s+/g,' ').trim();
  const title=normalizedTitle.slice(0,180);
  // The reader bounds raw titles at 400 characters. Don't group truncated
  // titles or compare the shorter display strings.
  const titleKey=seo.title.length<400?normalizedTitle.toLowerCase():'';
  const description=seo.description.trim().slice(0,180);
  let base=url;
  if(parsed.baseHref)try{
    const b=new URL(parsed.baseHref,url);
    if(['https:','http:'].includes(b.protocol)&&!b.username&&!b.password)base=b.href;
  }catch{}
  const canonical=[...new Set(seo.canonical.slice(0,8).map(h=>{
    try{const u=new URL(h,base);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password&&u.href.length<=420?u.href:null;}catch{return null;}
  }).filter(Boolean))];
  const noindex=robotsNoindex(seo.robots,robotsHeader);
  const findings=[];
  const add=(state,title,evidence,focus)=>findings.push({state,title,evidence,...(focus?{focus}:{})});
  if(noindex)add('verified','Page explicitly asks not to be indexed','A robots meta directive or response header says noindex or none. Confirm this is intended before changing it.',{rank:20,action:'Check whether this page is meant to appear in search.'});
  if(!title)add('verified','No page title in the HTML','The HTML head had no non-empty title. A browser script could add one later.',{rank:30,action:'Check the title in the browser tab before editing it.'});
  if(!description)add('manual','No meta description detected','The checked HTML did not include a populated meta description. Review this for pages intended to appear in search.');
  if(canonical.length>1)add('verified','Conflicting canonical links','The HTML lists more than one canonical URL: '+canonical.slice(0,2).join(' and ')+'.',{rank:25,action:'Confirm which page address search engines should use.'});
  if(!seo.viewport)add('manual','No mobile viewport setting detected','The HTML did not declare a viewport. Confirm the page fits a phone screen before recommending a fix.',{rank:40,action:'Open this page on a phone and check whether it fits.'});
  const zoom=viewportZoomEvidence(seo.viewports??[seo.viewport||'']);
  if(zoom.length)add('verified','Page HTML contains settings that can restrict mobile zoom',
    'Found '+zoom.slice(0,3).join(' and ')+'. Some browsers override these settings. Remove the restriction where possible and verify people can enlarge text without losing content or controls.',
    {rank:26,action:'Remove the mobile zoom restriction, then test zoom on a phone.'});
  if(!seo.lang)add('manual','Page language not declared in HTML','The checked markup did not declare a language on the html element. Confirm in the browser before publishing a finding.');
  if(seo.imagesMissingAlt)add('manual','Images need an alternative-text review',seo.imagesMissingAlt+' image(s) in the HTML lack an alt attribute. Confirm which are informative; decorative images can use an empty alt.');
  const keyboard=parsed.inquiryKeyboard||[];
  if(keyboard.length)add('manual','Check mobile keyboards on inquiry forms',
    'The checked HTML uses plain text fields for '+keyboard.join(' and ')+' without a keyboard hint. Verify on a phone. If confirmed, use '+keyboard.map(kind=>kind==='email'?'inputmode=email':'inputmode=tel').join(' and ')+' to hint the keyboard without changing validation.',
    {rank:18,action:'Tap the flagged inquiry fields on a phone and check whether the keyboard makes them easy to fill in.'});
  return {title,titleKey,description,canonical,noindex,viewport:seo.viewport||null,findings};
}

const clean=s=>String(s||'').replace(/\s+/g,' ').trim();
const genericControl=/^(?:click here|learn more|read more|more|here|go|tap here)[.!›»→ ]*$/i;
const genericTitle=/^(?:home(?:page)?|welcome(?: to (?:our|the) (?:site|website))?|untitled(?: document)?|services|our services|about(?: us)?)[.! ]*$/i;
const fieldsOfInterest=new Set(['text','email','tel','textarea','select','number','url','date','search','checkbox','radio','password','file']);
const visible=e=>!e.hasAttribute('hidden')&&e.getAttribute('aria-hidden')?.toLowerCase()!=='true'&&
  !/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!important\s*)?(?:;|$)/i.test(e.getAttribute('style')||'');
const inquiryHint=/\b(?:contact|inquir(?:y|ies)|enquir(?:y|ies)|quote|consultation|get in touch|book(?:ing)?|appointment|message)\b/i;
const nonInquiry=/\b(?:newsletter|subscribe|subscription|sign up|signup|sign in|login|search|survey|feedback|review|upload|application)\b/i;
const hintWords=value=>clean(value).replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_-]+/g,' ');
export function classifyInquiry({hint='',reply=false,message=false,submit=false,password=false}={}){
  const name=hintWords(hint);
  if(password||nonInquiry.test(name))return 'other';
  if(submit&&reply&&(message||inquiryHint.test(name)))return 'inquiry';
  return 'unverified';
}
// Report only explicit field identifiers; do not guess from general form copy.
function inquiryKeyboardField(e,type){
  if(e.tagName!=='input'||type!=='text'||e.hasAttribute('readonly')||e.hasAttribute('form')||
    e.hasAttribute('inputmode')||e.hasAttribute('role')||e.hasAttribute('list'))return null;
  const attrs=['name','id','aria-label','placeholder'].map(k=>hintWords(e.getAttribute(k)).toLowerCase());
  const auto=tokens(e.getAttribute('autocomplete')).at(-1);
  const email=auto==='email'||attrs.some(s=>/^(?:(?:your|contact|reply) )?e ?mail(?: address)?$/.test(s));
  const phone=auto==='tel'||attrs.some(s=>/^(?:(?:your|contact|mobile|cell) )?(?:phone|telephone|tel)(?: number)?$/.test(s));
  return email===phone?null:email?'email':'phone numbers';
}
export function collectInquiry(rewriter){
  let current=null, embed=false, found=false, uncertain=false, hiddenDepth=0, disabledDepth=0;
  const keyboard=new Set();
  rewriter.on('template, noscript, [hidden], [aria-hidden], [style]',{element(e){
    if(!['template','noscript'].includes(e.tagName)&&visible(e))return;
    try{if(e.canHaveContent===false)return;e.onEndTag(()=>{hiddenDepth--;});hiddenDepth++;}catch{}
  }})
    .on('fieldset[disabled]',{element(e){e.onEndTag(()=>{disabledDepth--;});disabledDepth++;}})
    .on('form',{element(e){
      if(hiddenDepth||!visible(e))return;
      const form={keyboard:new Set(),hint:['id','name','aria-label','title','action'].map(k=>e.getAttribute(k)||'').join(' ').slice(0,700)};
      current=form;e.onEndTag(()=>{
        if(current===form)current=null;
        const type=classifyInquiry(form);
        if(type==='inquiry')for(const kind of form.keyboard)keyboard.add(kind);
        found||=type==='inquiry';uncertain||=type==='unverified';
      });
    }})
    .on('form input, form textarea, form button',{element(e){
      if(!current||hiddenDepth||disabledDepth||!visible(e)||e.hasAttribute('disabled'))return;
      const type=(e.getAttribute('type')||(e.tagName==='button'?'submit':'text')).toLowerCase();
      if(type==='hidden')return;
      const name=hintWords(['name','id','autocomplete','aria-label','placeholder'].map(k=>e.getAttribute(k)||'').join(' '));
      current.reply||=type==='email'||type==='tel'||(type==='text'&&/\b(?:email|e mail|phone|telephone|tel)\b/i.test(name));
      current.message||=e.tagName==='textarea';
      current.submit||=type==='submit'||type==='image';
      current.password||=type==='password';
      const keyboardKind=inquiryKeyboardField(e,type);
      if(keyboardKind)current.keyboard.add(keyboardKind);
    }})
    .on('[data-hs-forms-root], .hbspt-form, .wpforms-container, .wpcf7, .gform_wrapper, iframe[src]',{element(e){
      if(hiddenDepth||!visible(e))return;
      if(e.tagName!=='iframe'){embed=true;return;}
      const src=e.getAttribute('src')||'';
      try{const url=new URL(src,'https://invalid.example/');if(/(?:^|\.)hsforms\.(?:com|net)$/i.test(url.hostname)||url.hostname==='docs.google.com'&&url.pathname.startsWith('/forms/'))embed=true;}catch{}
    }});
  return ()=>({hasForm:found,unverifiedForm:!found&&(embed||uncertain),...(keyboard.size?{inquiryKeyboard:['email','phone numbers'].filter(kind=>keyboard.has(kind))}:{})});
}
function capture(target,t,limit=240){
  if(target.text.length<limit)target.text+=t.text.slice(0,limit-target.text.length);
}
export function collectScan(rewriter,html) {
  const fields=[],labels=[],headings=[],controls=[],refs=new Map(),schemas=[],frames=[];
  let heading,control,label,ref,ld,hiddenDepth=0;
  const preview={title:false,image:false,description:false};
  let images=0,imagesWithoutDimensions=0;
  rewriter.on('head meta[property], head meta[name]',{element(e){
    const key=(e.getAttribute('property')||e.getAttribute('name')||'').toLowerCase().trim();
    if(!clean(e.getAttribute('content')))return;
    if(/^(?:og|twitter):title$/.test(key))preview.title=true;
    if(/^(?:og|twitter):description$/.test(key))preview.description=true;
    if(/^(?:og|twitter):image(?::url)?$/.test(key))preview.image=true;
  }}).on('img',{element(e){
    if(hiddenDepth||!visible(e))return;
    images++;
    if(control){
      control.hasImage=true;
      if(clean(e.getAttribute('alt')))control.imageAlt=true;
    }
    if(!/^[1-9]\d*$/.test(e.getAttribute('width')||'')||!/^[1-9]\d*$/.test(e.getAttribute('height')||''))imagesWithoutDimensions++;
  }});
  rewriter.on('template, noscript, [hidden], [aria-hidden], [style]',{element(e){
    if(!['template','noscript'].includes(e.tagName)&&visible(e))return;
    try{if(e.canHaveContent===false)return;e.onEndTag(()=>{hiddenDepth--;});hiddenDepth++;}catch{/* Void element; checked directly. */}
  }})
    .on('h1',{element(e){if(hiddenDepth||!visible(e)||headings.length>=12)return;const row={text:''};heading=row;headings.push(row);e.onEndTag(()=>{if(heading===row)heading=null;});},text(t){if(heading)capture(heading,t);}})
    .on('a[href],button',{element(e){
      if(controls.length>=350||hiddenDepth||!visible(e))return;
      const row={text:'',aria:e.getAttribute('aria-label')||'',title:e.getAttribute('title')||'',refs:clean(e.getAttribute('aria-labelledby')),kind:e.tagName==='button'?'Button':'Link',
        id:e.getAttribute('id')||'',href:(e.getAttribute('href')||'').slice(0,2048),wrap:label&&!label.id?label:null,
        nonNative:!!clean(e.getAttribute('role')),disabled:e.hasAttribute('disabled'),imageAlt:false,hasImage:false,alternative:false};
      controls.push(row);control=row;e.onEndTag(()=>{if(control===row)control=null;});
    },text(t){if(control)capture(control,t);}})
    .on('svg, object, [aria-label], [aria-labelledby], [title]',{element(e){
      // A descendant may supply a name that requires a live accessibility tree
      // to resolve. Treat it as a reason not to make an automated suggestion.
      if(control&&!hiddenDepth&&visible(e))control.alternative=true;
    }})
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
    .on('iframe',{element(e){
      if(hiddenDepth||!visible(e)||e.hasAttribute('srcdoc')||frames.length>=40)return;
      const raw=clean(e.getAttribute('src'));
      const source=raw&&!/^about:blank(?:#.*)?$/i.test(raw)?raw:clean(e.getAttribute('data-src'));
      if(!source||source.length>2048)return;
      frames.push({source,deferred:source!==raw,named:['title','aria-label','aria-labelledby'].some(attr=>!!clean(e.getAttribute(attr)))});
    }})
    .on('script[type="application/ld+json"]',{
      element(e){
        if(schemas.length>=12)return;
        const row={text:''};schemas.push(row);ld=row;e.onEndTag(()=>{if(ld===row)ld=null;});
      },text(t){if(ld)capture(ld,t,24_000);}
    });
  return ()=>{
    const schema=structuredBusinessEvidence(schemas.map(row=>row.text));
    const source=html.replace(/<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ');
    const words=source.replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|ndash|mdash);|&#(?:160|8211|8212);/gi,' ');
    const street=/\b\d{1,6}\s+(?:[\w.'-]+\s+){1,7}(?:street|st|avenue|ave|road|rd|drive|dr|boulevard|blvd|lane|ln|way|court|ct|highway|hwy|place|pl|terrace|ter)\b/i;
    const times=/\b(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b[^.!?]{0,75}?\b(?:1[0-2]|0?[1-9])(?::[0-5]\d)?\s*(?:a\.?m\.?|p\.?m\.?)\b/i;
    const labelText=x=>!!(clean(x?.text)||clean(x?.aria));
    const explicit=new Set(labels.filter(x=>x.id&&labelText(x)).map(x=>x.id));
    const refText=x=>!!x&&x.split(/\s+/).some(id=>clean(refs.get(id)?.text));
    return {
      preview,images,imagesWithoutDimensions,frames,businessContact:schema.contact,
      headings:headings.map(x=>clean(x.text)).filter(Boolean),
      vague:controls.flatMap(x=>{const title=(clean(x.aria)||clean(x.text)||clean(x.title));return !x.imageAlt&&!refText(x.refs)&&genericControl.test(title)?[{kind:x.kind,text:title}]:[];}),
      imageControlsWithoutName:controls.filter(x=>x.hasImage&&!x.imageAlt&&!x.alternative&&!x.disabled&&!x.nonNative&&
        !clean(x.text)&&!clean(x.aria)&&!clean(x.title)&&!x.refs&&!explicit.has(x.id)&&!labelText(x.wrap))
        .map(x=>({kind:x.kind,href:x.href})),
      unlabeled:fields.filter(x=>!clean(x.aria)&&!refText(x.refs)&&!clean(x.title)&&!labelText(x.wrap)&&!explicit.has(x.id)).map(x=>x.type),
      location:street.test(words)?'page text':schema.address?'structured data':null,
      hours:times.test(words)?'page text':schema.hours?'structured data':null
    };
  };
}

// Treat business contact metadata as search-engine evidence, never as a visible customer route.
const businessTypes=new Set(['Organization','Corporation','LocalBusiness','ProfessionalService','HomeAndConstructionBusiness','GeneralContractor','Electrician','Plumber','RoofingContractor','HVACBusiness','FoodEstablishment','Restaurant','CafeOrCoffeeShop','Bakery','Store','Florist','HealthAndBeautyBusiness','HairSalon','MedicalBusiness','Dentist','Physician','LodgingBusiness','Hotel','AutomotiveBusiness','AutoRepair','RealEstateAgent','FinancialService','LegalService','InternetCafe','TravelAgency','SportsActivityLocation']);
export function structuredBusinessEvidence(scripts=[]){
  let address=false,hours=false,budget=240;
  const contact={phone:false,email:false};
  const names=node=>[node['@type']].flat().filter(x=>typeof x==='string').map(x=>x.split(/[\/#]/).at(-1));
  const strings=value=>[value].flat().slice(0,12).filter(x=>typeof x==='string').map(clean);
  function contactValues(node){
    contact.email||=strings(node.email).some(x=>/^(?:mailto:)?[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(x));
    contact.phone||=strings(node.telephone).some(x=>{
      const bare=x.replace(/^tel:/i,'').split(/(?:;ext=|\s+(?:ext\.?|x)\s*\d)/i)[0];
      return /^[+\d(][0-9() .+-]+$/.test(bare)&&bare.replace(/\D/g,'').length>=7&&bare.replace(/\D/g,'').length<=15;
    });
  }
  function visit(node,depth=0){
    if(depth>7||!node||typeof node!=='object'||budget--<=0)return;
    if(Array.isArray(node)){for(const child of node.slice(0,40))visit(child,depth+1);return;}
    const types=names(node),postal=node.address;
    if((postal&&typeof postal==='object'&&clean(postal.streetAddress))||
      (types.includes('PostalAddress')&&clean(node.streetAddress)))address=true;
    if(strings(node.openingHours).some(Boolean)||
      [node.openingHoursSpecification].flat().slice(0,12).some(x=>x&&typeof x==='object'&&clean(x.opens)&&clean(x.closes)))hours=true;
    if(types.some(type=>businessTypes.has(type))){
      contactValues(node);
      for(const point of [node.contactPoint].flat().slice(0,12))
        if(point&&typeof point==='object'&&!Array.isArray(point))contactValues(point);
    }
    // No dereferencing @id or remote contexts, and no harvesting author/person contacts.
    for(const key of ['@graph','mainEntity','location'])visit(node[key],depth+1);
  }
  for(const source of scripts.slice(0,12)){
    if(typeof source!=='string'||source.length>24000)continue;
    try{visit(JSON.parse(source));}catch{}
  }
  return {address,hours,contact};
}

const CONTACT_PATH=/(?:^contact[.! ]*$|\b(?:contact (?:us|me|our team|the team)|get in touch|book(?: now| online| a (?:call|consultation|visit|service|table|session|appointment))|request (?:a )?(?:(?:free|custom) )?(?:quote|consultation)|get (?:a )?(?:free )?(?:quote|estimate)|schedule (?:a )?(?:call|appointment))\b)/i;
export function isInquiryLink(label,pathname){
  return CONTACT_PATH.test(clean(label))||
    /(?:^|\/)(?:contact(?:-[\w-]+)?|booking|book-now|appointments|request-a-quote)(?:\/|$)/i.test(pathname);
}
export function contactLinkDestination(href=''){
  const matched=String(href).trim().match(/^(tel|mailto):(.*)$/is);
  if(!matched)return null;
  const kind=matched[1].toLowerCase()==='tel'?'phone':'email';
  const [payload,params='']=matched[2].split(/\?(.*)/s,2);
  let destination;
  try{destination=decodeURIComponent(payload).trim();}catch{return {kind,state:'unverified'};}
  const result=(state,key)=>({kind,state,...(key?{key}:{})});
  if(kind==='phone'){
    const number=destination.split(';')[0];
    if(!number||/^[+()#.*\s-]+$/.test(number))return result('missing');
    // A plausible dial string is not evidence the number connects.
    return /\d/.test(number)&&/^[+\d(][a-z0-9()+.\s*#-]*$/i.test(number)?result('present',destination):result('unverified');
  }
  const recipients=[destination,...[...new URLSearchParams(params)].filter(([name])=>/^(?:to|cc|bcc)$/i.test(name)).map(([,value])=>value)]
    .flatMap(value=>value.split(',')).map(value=>value.trim()).filter(Boolean);
  if(!recipients.length||recipients.every(x=>/^#+$/.test(x)))return result('missing');
  // Don't validate deliverability, DNS, or stricter address syntax.
  const plausible=recipients.filter(x=>/^[^\s@]+@[^\s@]+$/.test(x));
  return plausible.length?result('present',[...new Set(plausible)].sort().join(',')):result('unverified');
}

// Compare only simple, unambiguous labels. No addresses are returned in the
// report, and no call or email is sent. See RFC 3966 and RFC 6068.
function contactLabelMismatch(link,result){
  if(!result||result.state!=='present'||!link.labelText)return false;
  const label=clean(link.labelText.replace(/&(?:nbsp|commat|period);|&#(?:64|160);/gi,entity=>
    /commat|64/i.test(entity)?'@':/period/i.test(entity)?'.':' '));
  if(result.kind==='email'){
    const plain=/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
    const query=new URLSearchParams(link.href.split('?').slice(1).join('?'));
    if([...query.keys()].some(k=>/^(?:to|cc|bcc)$/i.test(k)))return false;
    return plain.test(label)&&plain.test(result.key)&&label.toLowerCase()!==result.key.toLowerCase();
  }
  const number=value=>{
    if(!/^(?:\+?\d|\()[0-9() .-]+$/.test(value))return '';
    const digits=value.replace(/\D/g,'');
    if(value.startsWith('+'))return /^[1-9]\d{7,14}$/.test(digits)?'+'+digits:'';
    if(/^(?:1)?[2-9]\d{2}[2-9]\d{6}$/.test(digits))return '+1'+digits.slice(-10);
    return '';
  };
  const shown=number(label),destination=number(result.key);
  if(!shown||!destination||shown===destination)return false;
  if(label.startsWith('+')!==result.key.startsWith('+')&&(!shown.startsWith('+1')||!destination.startsWith('+1')))return false;
  return true;
}

export function contactLabelMismatchText(counts){
  const parts=[counts.phone&&counts.phone+' phone link'+(counts.phone===1?'':'s'),counts.email&&counts.email+' email link'+(counts.email===1?'':'s')].filter(Boolean);
  return parts.length?'For '+parts.join(' and ')+', the text and destination differ in the checked HTML. Confirm whether the difference is intentional before editing; no call or email was made.':'';
}

export function contactLinkEvidence(links=[]){
  const found={phone:new Set(),email:new Set(),missing:{phone:0,email:0},mismatch:{phone:0,email:0},unverified:0,inactive:0};
  for(const link of links){
    const result=contactLinkDestination(link.href);
    if(link.inactive){if(result?.state==='present')found.inactive++;continue;}
    if(result?.state==='present'){
      found[result.kind].add(result.key);
      if(contactLabelMismatch(link,result))found.mismatch[result.kind]++;
    }
    else if(result?.state==='missing')found.missing[result.kind]++;
    else if(result?.state==='unverified')found.unverified++;
  }
  return found;
}

export function missingContactDestinationText(missing){
  const details=[missing.phone?missing.phone+' phone link(s) without a number':null,missing.email?missing.email+' email link(s) without a recipient':null].filter(Boolean);
  return details.length?details.join(' and ')+' in the checked HTML. Scripts may set the destination later; verify in the browser without calling or sending.':'';
}

function recognizedFrame(host,path){
  if(/^(?:www\.)?google\.com$/.test(host)&&/^\/maps\/embed(?:\/|$)/.test(path))return 'map';
  if((/^(?:www\.)?youtube(?:-nocookie)?\.com$/.test(host)&&/^\/embed\//.test(path))||
    (host==='player.vimeo.com'&&/^\/video\//.test(path)))return 'video';
  if(/^(?:www\.)?calendly\.com$/.test(host)||host==='meetings.hubspot.com')return 'scheduling';
  if((host==='docs.google.com'&&/^\/forms\//.test(path))||/(?:^|\.)hsforms\.(?:com|net)$/.test(host))return 'form';
  return null;
}

export function frameEvidence(frames,base,page){
  const counts=new Map(),unnamed=new Map();
  const origin=new URL(page).origin;
  let unnamedCount=0;
  for(const frame of frames||[]){
    let target;
    try{target=new URL(frame.source,base);}catch{continue;}
    if(!['http:','https:'].includes(target.protocol)||target.username||target.password||target.origin===origin)continue;
    const type=recognizedFrame(target.hostname,target.pathname);
    if(!type)continue; // Ignore tracking, consent, and unrecognized widgets.
    const label=type+(frame.deferred?' (deferred)':'');
    counts.set(label,(counts.get(label)||0)+1);
    if(!frame.named){
      unnamedCount++;
      unnamed.set(type,(unnamed.get(type)||0)+1);
    }
  }
  return {counts,unnamed,unnamedCount};
}

export function scanEvidence(parsed,url,title,{partial=false}={}) {
  const signals=parsed.scan;
  if(!signals)return null;
  const findings=[];
  const add=(state,title,evidence,rank,action)=>findings.push({state,title,evidence,rank,...(action?{focus:{rank,action}}:{})});
  const links=contactLinkEvidence(parsed.links);
  const phones=links.phone.size>0,emails=links.email.size>0;
  const keyPage=value=>{const page=new URL(value);page.hash='';return page.href;};
  const page=keyPage(url);
  let base=page;
  if(parsed.baseHref)try{base=new URL(parsed.baseHref,page).href;}catch{}
  let other=false, samePageContact=false, inactiveRoutes=links.inactive;
  const missingTargets=new Map(), contactExamples=new Set();
  for(const link of parsed.links){
    let target;
    try{target=new URL(link.href,base);}catch{continue;}
    if(!/^https?:$/.test(target.protocol))continue;
    const label=clean(link.text);
    if(!CONTACT_PATH.test(label)&&!/(?:^|\/)contact(?:[-/]|$)/i.test(target.pathname))continue;
    if(link.inactive){inactiveRoutes++;continue;}
    if(keyPage(target.href)!==page){
      other=true;
      if(target.origin===new URL(page).origin&&!target.search&&!target.username&&!target.password&&contactExamples.size<3)contactExamples.add(target.pathname);
      continue;
    }
    if(!target.hash)continue;
    let targetId;
    try{targetId=decodeURIComponent(target.hash.slice(1));}catch{continue;}
    // Browser text fragments and common client-side router hashes aren't scroll targets.
    if(!targetId||/^[!/]/.test(targetId)||targetId.includes(':~:')||targetId.toLowerCase()==='top')continue;
    if(parsed.ids?.has(targetId))samePageContact=true;
    else if(parsed.ids&&targetId.length<=140&&missingTargets.size<5)missingTargets.set(target.hash,label.slice(0,100)||'Contact link');
  }
  if(missingTargets.size){
    const examples=[...missingTargets].slice(0,3).map(([hash,label])=>'“'+label+'” points to '+hash).join('; ');
    add('manual','Check where the contact button goes',
      examples+'. No matching target was found in this page’s HTML. Tap it in a browser: JavaScript may open a form or add the destination.',8,'Tap the flagged contact or booking button on a phone.');
  }
  const routes=[
    parsed.hasForm?'form in HTML or a form embed':null,
    phones?'clickable phone':parsed.markers?.phone?'phone in text':null,
    emails?'clickable email':parsed.markers?.email?'email in text':parsed.markers?.protectedEmail?'protected email marker':null,
    samePageContact?'contact or booking jump link with a matching target in HTML':null,
    other?'contact or booking link (destination not checked)':null
  ].filter(Boolean);
  if(partial)return {findings:[],observations:[
    {label:'Contact evidence in the first part',evidence:routes.length
      ?'Found '+routes.join(', ')+'.'+(contactExamples.size?' Example paths: '+[...contactExamples].join(', ')+'.':'')+' No contact action was tested.'
      :'No contact route was confirmed in the first part. Other parts of the page may contain one.'}
  ]};
  const missingContact=missingContactDestinationText(links.missing);
  if(missingContact)add('manual','A phone or email link has no destination in the HTML',
    missingContact,7,routes.length?null:'Check the flagged phone or email link before relying on it as a contact path.');
  const mismatch=contactLabelMismatchText(links.mismatch);
  if(mismatch)add('manual','Contact link text differs from the destination',mismatch,9,
    'Confirm the intended phone number or email address for the flagged links.');
  const observations=[
    {label:'Can customers reach you?',evidence:routes.length?'Found '+routes.join(', ')+'. No call, email, or form submission was tested.':'No contact route verified from this page’s HTML. Check the rendered page and mobile menu before recommending a change.'},
    {label:'Location',evidence:signals.location?'Street address detected in '+signals.location+'.':'Street address not verified here. Not every business should publish one.'},
    {label:'Hours',evidence:signals.hours?'Opening hours detected in '+signals.hours+'.':'Opening hours not verified here. They may be posted elsewhere or not apply.'}
  ];
  if(inactiveRoutes)observations.push({label:'Contact links in hidden markup',
    evidence:'Found '+inactiveRoutes+' contact link'+(inactiveRoutes===1?'':'s')+' in templates, fallback content, or markup hidden by default. These were not counted as customer routes; a menu or script may reveal them.'});
  if(links.unverified)observations.push({label:'Other phone or email links',evidence:links.unverified+' link(s) use a destination format this check could not read. They were not counted as phone or email destinations.'});
  if(signals.businessContact?.phone||signals.businessContact?.email){
    const kinds=[signals.businessContact.phone?'phone':null,signals.businessContact.email?'email':null].filter(Boolean).join(' and ');
    observations.push({label:'Business contact metadata',
      evidence:'Business '+kinds+' found in structured data. This does not show that visitors can see or use those details.'});
  }
  if(parsed.unverifiedForm&&!parsed.hasForm)observations.push({label:'Forms to review',evidence:'A form or embed was detected, but its purpose could not be confirmed. Check the rendered page before counting it as a way to contact the business.'});
  const embeds=frameEvidence(signals.frames,base,page);
  if(embeds.counts.size){
    const summary=[...embeds.counts].map(([kind,n])=>n+' '+kind).join(', ');
    observations.push({label:'Embedded content',evidence:'Recognized embeds declared in HTML: '+summary+'. Their content and load behavior were not checked.'});
  }
  if(embeds.unnamedCount){
    const kinds=[...embeds.unnamed.keys()].join(', ');
    add('manual','Check labels on embedded content',
      embeds.unnamedCount+' detected frame'+(embeds.unnamedCount===1?' has':'s have')+' no title or ARIA label in the checked HTML ('+kinds+'). Verify in the rendered page. If unnamed, give the frame a title that describes its purpose.',23,
      'Check that the flagged embeds have descriptive names.');
  }
  if(signals.preview){
    const present=Object.entries(signals.preview).filter(([,value])=>value).map(([key])=>key);
    observations.push({label:'Social link preview',evidence:present.length?'Preview tags found for '+present.join(', ')+'. How the link actually looks when shared was not checked.':'No social preview title, description, or image tags found in the checked HTML. Platforms may still generate a preview.'});
  }
  if(signals.images)observations.push({label:'Image layout',evidence:signals.imagesWithoutDimensions?signals.imagesWithoutDimensions+' of '+signals.images+' image(s) lack explicit width or height attributes. CSS may reserve space; layout shift was not tested.':'All '+signals.images+' detected image(s) have width and height attributes. Layout shift was not tested.'});
  if(signals.unlabeled.length){
    const names={textarea:'message / long-answer field',tel:'phone field',select:'dropdown'};
    const fields=[...new Set(signals.unlabeled)].slice(0,5).map(x=>names[x]||x+' field');
    add('verified','Form fields have no label in the checked HTML',
      signals.unlabeled.length+(signals.unlabeled.length===1?' field without':' fields without')+' a label I could verify: '+fields.join(', ')+'. Check the rendered form, then give each affected field a descriptive label.',10,'Check whether the flagged form fields have clear labels in the browser.');
  }
  const imageControls=signals.imageControlsWithoutName||[];
  if(imageControls.length){
    const linkCount=imageControls.filter(x=>x.kind==='Link').length,buttonCount=imageControls.length-linkCount;
    const counts=[linkCount&&linkCount+' image link'+(linkCount===1?'':'s'),buttonCount&&buttonCount+' image button'+(buttonCount===1?'':'s')].filter(Boolean).join(' and ');
    const paths=new Set();
    for(const item of imageControls)if(item.href&&paths.size<3)try{
      const dest=new URL(item.href,base);
      if(dest.origin===new URL(page).origin)paths.add(dest.pathname.slice(0,110));
    }catch{}
    add('manual','Check labels on image-only links and buttons',
      'No text label or image alt text was found for '+counts+' in the checked HTML.'+
      (paths.size?' Same-site destinations include '+[...paths].join(', ')+'.':'')+
      ' Verify in the rendered page. If unnamed, label the action or destination, not the image’s appearance.',17,
      'Check whether the flagged image links or buttons have a label that explains what they do.');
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
