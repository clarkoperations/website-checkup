const number=(v,scale=1,digits=2)=>typeof v==='number'&&Number.isFinite(v)&&v>=0?Number((v/scale).toFixed(digits)):null;
const labels={label:'Form fields without accessible names','button-name':'Buttons without accessible names','link-name':'Links without accessible names','image-alt':'Images without alternative text','color-contrast':'Text contrast needs review','html-has-lang':'Page language missing',viewport:'Mobile viewport needs review','content-width':'Content may extend past the viewport','target-size':'Some tap targets may be too small','document-title':'Lighthouse found no document title','meta-description':'Lighthouse found no meta description','is-crawlable':'Lighthouse found a search crawl restriction','canonical':'Lighthouse flagged the canonical URL'};
function asURL(s){try{const u=new URL(s);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u:null;}catch{return null;}}
const route=u=>u.origin+(u.pathname.replace(/\/+$/,'')||'/')+u.search;
const host=u=>u.hostname.replace(/^www\./,'');
export function readLighthouse(report,expected=null){
  const target=asURL(expected), result=report?.lighthouseResult||report;
  if(!result?.audits||!result?.configSettings)throw Error('Choose a Lighthouse or PageSpeed Insights JSON report.');
  if(result.runtimeError)throw Error('The imported report did not finish its browser test.');
  const device=result.configSettings.formFactor||result.configSettings.emulatedFormFactor;
  if(!['mobile','desktop'].includes(device))throw Error('Choose a Lighthouse report generated in Mobile or Desktop mode.');
  const urls=[result.requestedUrl,result.mainDocumentUrl,result.finalDisplayedUrl,result.finalUrl].map(asURL).filter(Boolean);
  if(!urls.length)throw Error('This Lighthouse report does not include a valid page URL.');
  if(expected&&(!target||!urls.some(u=>route(u)===route(target))))throw Error('This report is for a different page. Select that page or use a matching report.');
  const final=asURL(result.finalDisplayedUrl||result.finalUrl||result.mainDocumentUrl);
  if(target&&final&&host(final)!==host(target))throw Error('The browser report ended on a different site.');
  const scores=result.categories||{}, audits=result.audits;
  const performance=number(scores.performance?.score,0.01,0);
  const metrics=[
    ['Largest Contentful Paint',number(audits['largest-contentful-paint']?.numericValue,1000),'s'],
    ['Cumulative Layout Shift',number(audits['cumulative-layout-shift']?.numericValue,1,3),''],
    ['Total Blocking Time',number(audits['total-blocking-time']?.numericValue,1,0),'ms']
  ].filter(x=>x[1]!=null);
  const findings=Object.entries(labels).filter(([id])=>{
    const a=audits[id];return typeof a?.score==='number'&&a.score<1&&!['notApplicable','manual','informative','error'].includes(a.scoreDisplayMode);
  }).map(([,label])=>label);
  const experience=report?.loadingExperience, fieldPage=asURL(experience?.id);
  const checked=final||urls[0];
  const fm=fieldPage&&route(fieldPage)===route(checked)?experience.metrics:null;
  const field=fm?[
    ['Largest Contentful Paint',number(fm.LARGEST_CONTENTFUL_PAINT_MS?.percentile,1000),'s'],
    ['Interaction to Next Paint',number(fm.INTERACTION_TO_NEXT_PAINT?.percentile,1,0),'ms'],
    ['Cumulative Layout Shift',number(fm.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile,100,3),'']
  ].filter(x=>x[1]!=null):[];
  const raw=audits['final-screenshot']?.details?.data;
  const screenshot=typeof raw==='string'&&raw.length<=2400000&&/^data:image\/(?:jpeg|png|webp);base64,[a-z\d+/]+={0,2}$/i.test(raw)?raw:null;
  const timestamp=typeof result.fetchTime==='string'?Date.parse(result.fetchTime):NaN;
  const page=checked.origin+checked.pathname;
  return {page,device,performance,metrics,findings,field,screenshot,capturedAt:Number.isFinite(timestamp)?new Date(timestamp).toISOString():null};
}

export function lighthouseNote(data){
  const format=m=>m[0]+': '+m[1]+(m[2]?' '+m[2]:'');
  return [
    'Website review: '+data.page,
    'Source: imported Lighthouse '+data.device+' report'+(data.capturedAt?' captured '+data.capturedAt.slice(0,10):'')+'. No live verification performed in the checker.',
    ...(data.performance==null?[]:['Lab performance score: '+data.performance+'/100.']),
    ...(data.metrics.length?['Lab metrics: '+data.metrics.map(format).join('; ')+'.']:[]),
    ...(data.field.length?['Page-level visitor metrics (75th percentile): '+data.field.map(format).join('; ')+'.']:[]),
    ...(data.findings.length?['Review before suggesting a change:',...data.findings.slice(0,3).map(x=>'- '+x)]:['No priority issues in the imported checks summarized here.']),
    'Menu behavior, links, form delivery, and accessibility compliance were not verified here.'
  ].join('\n');
}

if(typeof document!=='undefined'){
  const el=id=>document.getElementById(id), select=el('deeper-page'), output=el('lighthouse-result'), file=el('lighthouse-file');
  const show=(parent,tag,text)=>{const child=document.createElement(tag);child.textContent=text;parent.append(child);return child;};
  const psi=el('open-psi'), visit=el('open-mobile'), copyPsi=el('copy-psi');
  const psiStatus=el('psi-link-status'), psiFallback=el('psi-link-text'), psiInput=el('psi-link-url');
  let psiURL='';
  copyPsi.addEventListener('click',async()=>{
    const requested=psiURL;
    if(!requested)return;
    psiStatus.hidden=false;
    try{
      await navigator.clipboard.writeText(requested);
      if(requested===psiURL)psiStatus.textContent='PageSpeed link copied.';
    }catch{
      if(requested!==psiURL)return;
      psiFallback.hidden=false;
      psiInput.focus();
      psiInput.select();
      psiStatus.textContent='Copy the selected link, then paste it into Safari or another tab.';
    }
  });
  let generation=0;
  function current(){

    const u=asURL(select.value);
    for(const item of [psi,visit,copyPsi])item.hidden=!u;
    psiURL='';
    if(u){
      visit.href=u.href;
      const target=new URL('https://pagespeed.web.dev/analysis');
      target.searchParams.set('url',u.href);
      psi.href=psiURL=target.href;
    } else {
      psi.removeAttribute('href');
      visit.removeAttribute('href');
    }
    psiInput.value=psiURL;
    psiFallback.hidden=psiStatus.hidden=true;
    psiStatus.textContent='';
    for(const b of el('mobile-review').querySelectorAll('input[type=checkbox]'))b.checked=false;
  }
  document.addEventListener('checkup-audit-pages',event=>{
    select.replaceChildren();
    for(const u of new Set(event.detail.pages.filter(p=>p.state==='HTML checked').map(p=>p.final||p.url))){
      const url=asURL(u);if(!url)continue;
      const option=show(select,'option',url.pathname==='/'?'Homepage · '+url.hostname:url.pathname);
      option.value=url.href;
    }
    el('deeper-audit').hidden=!select.options.length;current();
  });
  select.addEventListener('change',current);
  const note=el('offline-note'), noteSection=el('offline-note-section'), copied=el('offline-copied');
  el('offline-copy').addEventListener('click',async()=>{
    try{await navigator.clipboard.writeText(note.value);copied.textContent='Copied.';}
    catch{note.focus();note.select();copied.textContent='Note selected. Copy it manually.';}
  });
  file.addEventListener('change',async()=>{
    const selected=file.files[0], run=++generation;
    if(!selected)return;
    output.replaceChildren();noteSection.hidden=true;note.value='';copied.textContent='';
    try{
      if(selected.size>12*1024*1024)throw Error('Choose a JSON report under 12 MB.');
      const data=readLighthouse(JSON.parse(await selected.text()));
      if(run!==generation)return;
      show(output,'h3',data.device==='mobile'?'Imported mobile results':'Imported desktop results');
      show(output,'p',data.page);
      if(data.capturedAt)show(output,'p','Captured '+new Date(data.capturedAt).toLocaleString()+'.');
      if(data.performance!=null)show(output,'p','Lighthouse lab performance: '+data.performance+'/100.');
      function list(title,entries){
        if(!entries.length)return;
        show(output,'h4',title);const ul=show(output,'ul','');
        entries.forEach(x=>show(ul,'li',Array.isArray(x)?x[0]+': '+x[1]+(x[2]?' '+x[2]:''):x));
      }
      list('Simulated performance measurements',data.metrics);
      list('Measured visitor experience (75th percentile)',data.field);
      if(!data.field.length)show(output,'p','No page-level visitor data in this report.');
      list('Automated findings to verify',data.findings);
      if(data.screenshot){
        const img=document.createElement('img');img.alt='Screenshot from the imported report';img.src=data.screenshot;img.className='lab-shot';output.append(img);
      }
      show(output,'p','The browser report does not prove accessibility compliance or test menu and form interactions.');
      note.value=lighthouseNote(data);noteSection.hidden=false;
    }catch(e){if(run===generation)show(output,'p',e instanceof SyntaxError?'This file is not valid JSON.':e.message);}
  });
}
