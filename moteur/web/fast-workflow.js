'use strict';

// Active four-screen workflow. Legacy screens are compatibility helpers only.
stages.splice(0,stages.length,'Barème','Calibrage','Correction complète','Résultats');

let fastDraftPending=null,fastDraftTimer=null,fastDraftWrites=Promise.resolve();
function queueFastDraft(entry){
 const write=fastDraftWrites.catch(()=>{}).then(()=>post({action:'brouillon',...entry}));
 fastDraftWrites=write;
 return write;
}
async function flushFastDraft(){
 clearTimeout(fastDraftTimer);
 if(fastDraftPending){const entry=fastDraftPending;fastDraftPending=null;await queueFastDraft(entry);}
 else await fastDraftWrites;
}
function bindFastDraft(stage){
 const area=$('#fast-response'),key=state.dossier.id+':'+stage;
 area.value=drafts.has(key)?drafts.get(key):(state.brouillons?.[stage]??'');
 area.oninput=()=>{
  drafts.set(key,area.value);$('#save-status').textContent='Brouillon…';
  fastDraftPending={dossier:state.dossier.id,etape:stage,texte:area.value};
  clearTimeout(fastDraftTimer);
  fastDraftTimer=setTimeout(()=>flushFastDraft().then(()=>$('#save-status').textContent='Brouillon enregistré').catch(e=>toast('Brouillon non enregistré : '+e.message,true)),500);
 };
}
function bindCopyControls(){
 document.querySelectorAll('[data-final-copy]').forEach(box=>box.onchange=()=>toggleFinalCopy(box));
 document.querySelectorAll('[data-review]').forEach(b=>b.onclick=()=>task(async()=>{
  await post({action:'revue',dossier:state.dossier.id,reference:b.dataset.review});
  state=await get('/api/dossier?id='+state.dossier.id);renderDossier();
 }));
 bindGroups();
}
function copyControls(){
 return `<details class="card"><summary>Copies incluses et points à revoir</summary><p class="help">Décochez pour exclure une copie des documents finaux, sans supprimer sa correction.</p>${copyTable(state.copies,false,true)}</details>`+groupsPanel();
}
function calibrationCandidates(copies){
 const eligible=copies.filter(c=>c.statut==='present'&&!c.exclue_final&&(!c.correction_id||c.a_revoir));
 return [...eligible.filter(c=>!c.correction_id),...eligible.filter(c=>c.correction_id)].slice(0,5).map(c=>c.reference);
}
function fastHeader(title,lede){
 return `<div class="page-head"><div><div class="eyebrow">${esc(state.dossier.classe)}</div><h1>${esc(title)}</h1><p class="lede">${esc(lede)}</p></div><span class="badge">${esc(state.dossier.titre)}</span></div>`;
}
function fastExchange(stage,buttonLabel){
 return `<div class="split exchange"><section class="pane"><div class="pane-head"><h2 class="exchange-title">1. Consigne à copier dans l’IA</h2><p>${stage==='bareme'?'Démarrez une conversation avec votre IA, puis joignez vos documents.':'Continuez dans la même conversation avec votre IA.'}</p><div class="actions"><button class="primary" id="fast-copy" disabled>Copier la consigne</button></div></div><div class="pane-body"><details id="fast-prompt-details"><summary>Voir la consigne complète</summary><textarea id="fast-prompt" aria-label="Consigne à copier dans l’IA" readonly placeholder="Chargement…"></textarea><button type="button" id="fast-download">Télécharger la consigne (.txt)</button></details>${exchangeDocuments()}</div></section><section class="pane"><div class="pane-head"><h2 class="exchange-title">2. Résultat de l’IA</h2><p>Copiez sa réponse finale, puis collez-la ici.</p></div><div class="pane-body">${responseTransferControls('fast-response')}<textarea id="fast-response" aria-label="Résultat de l’IA" data-stage="${stage}" placeholder="Collez la réponse ici, ou déposez son fichier .json ou .txt."></textarea></div><div class="pane-foot"><div class="actions"><button class="primary" id="fast-submit">${buttonLabel}</button></div><div id="fast-error" role="alert"></div></div></section></div>`;
}
let fastPromptRequest=0;
async function bindFastPrompt(stage,mode='echantillon'){
 bindFastDraft(stage);bindResponseTransfer('#fast-response');
 const area=$('#fast-prompt'),button=$('#fast-copy'),download=$('#fast-download'),request=++fastPromptRequest;
 area.value='';area.placeholder='Chargement…';button.disabled=true;
 download.onclick=()=>downloadPrompt(area.value,stage);
 try{
  const r=await get('/api/prompt?id='+encodeURIComponent(state.dossier.id)+'&etape='+encodeURIComponent(stage)+'&mode='+encodeURIComponent(mode));
  if(request!==fastPromptRequest||$('#fast-prompt')!==area)return;
  if(typeof r.texte!=='string'||!r.texte.trim())throw new Error('Consigne vide.');
  area.value=r.texte;button.textContent='Copier la consigne';
  button.onclick=async()=>{
   try{await navigator.clipboard.writeText(area.value);toast('Consigne copiée. Collez-la dans votre conversation avec l’IA.');}
   catch{$('#fast-prompt-details').open=true;area.focus();area.select();toast('Utilisez Ctrl+C (ou ⌘C), puis collez dans l’IA.');}
  };
 }catch(e){
  if(request!==fastPromptRequest||$('#fast-prompt')!==area)return;
  area.placeholder='Consigne indisponible : '+e.message;button.textContent='Réessayer le chargement';button.onclick=()=>bindFastPrompt(stage,mode);
 }
 if(button.dataset.wasDisabled!==undefined)button.dataset.wasDisabled='0';else button.disabled=false;
}
async function fastExchangeCommit(stage){
 const text=$('#fast-response').value.trim();
 if(!text)throw new Error('Collez le JSON de l’IA.');
 await flushFastDraft();
 const r=await post({action:'echange',dossier:state.dossier.id,etape:stage,texte:text,valider:true});
 drafts.delete(state.dossier.id+':'+stage);return r;
}
function latestCalibrationRender(){
 const renders=(state.rendus||[]).filter(r=>!r.final&&r.pdf&&Boolean(r.valide));
 if(!renders.length)return '';
 const r=renders[0],name=r.intercale?'copies-et-corrections.pdf':'corrections.pdf';
 return `<div class="card"><h2>${r.intercale?'Copies et corrections intercalées':'Corrections seules'}</h2>${r.intercale?'':'<p class="notice warning">Ce rendu ne contient pas les copies originales. Vérifiez le PDF du paquet puis régénérez le rendu.</p>'}<object class="pdf-preview" type="application/pdf" data="/file?kind=rendu&id=${r.id}&name=${name}"></object><div class="actions"><a target="_blank" rel="noopener" href="/file?kind=rendu&id=${r.id}&name=${name}">Ouvrir le PDF ↗</a></div></div>`;
}
function packetPanel(){
 const packet=(state.fichiers||[]).find(f=>f.role==='paquet');
 return packet?`<div class="card"><h2>PDF des copies</h2><p>${esc(packet.nom)} · ${packet.pages} pages</p><a target="_blank" rel="noopener" href="/file?kind=source&id=${packet.id}">Ouvrir le paquet ↗</a></div>`:
 `<div class="card"><h2>PDF des copies</h2><p class="help">Importez le paquet pour afficher les pages des élèves avec leurs fiches. Joignez-le aussi séparément dans l’IA.</p><input type="file" id="packet-file" accept="application/pdf,.pdf"><button id="upload-packet">Importer le PDF des copies</button></div>`;
}
function referenceDocumentPanel(){
 const documents=(state.fichiers||[]).filter(f=>f.role==='corrige');
 return `<details class="card"><summary>Corrigé de référence (facultatif)</summary><p class="help">Ajoutez le PDF du corrigé et joignez-le aussi dans l’IA. Le JSON du barème contient aussi le corrigé LaTeX. Il restera modifiable pendant le calibrage.</p>${documents.map(f=>`<p><a target="_blank" rel="noopener" href="/file?kind=source&id=${f.id}">${esc(f.nom)}</a></p>`).join('')}<input type="file" id="reference-file" accept="application/pdf,.pdf"><button id="upload-reference">Importer le corrigé PDF</button></details>`;
}
function bindReferenceDocument(){
 $('#upload-reference').onclick=()=>task(async()=>{
  const file=$('#reference-file').files[0];if(!file)throw Error('Choisir le PDF du corrigé.');
  await post({action:'upload',dossier:state.dossier.id,role:'corrige',nom:file.name,contenu:await fileBase64(file)});
  state=await get('/api/dossier?id='+state.dossier.id);renderDossier();toast('Corrigé PDF importé.');
 });
}
function bindPacket(){
 const button=$('#upload-packet');if(!button)return;
 button.onclick=()=>task(async()=>{
  const file=$('#packet-file').files[0];if(!file)throw Error('Choisir le PDF des copies.');
  await post({action:'upload',dossier:state.dossier.id,role:'paquet',nom:file.name,contenu:await fileBase64(file)});
  state=await get('/api/dossier?id='+state.dossier.id);renderDossier();toast('PDF des copies importé.');
 });
}
function renderBaremeFast(){
 $('#main').innerHTML=fastHeader('1. Barème','Discutez du barème et du corrigé avec l’IA, puis collez sa réponse finale ici.')+
 `<details class="card"><summary>Type d’épreuve : ${esc(state.dossier.type_epreuve||'non précisé')}</summary>${typeInput('dossier-type',state.dossier.type_epreuve||'')}<button id="save-type">Enregistrer le type</button></details>`+layoutCard('setup')+packetPanel()+referenceDocumentPanel()+
 `<div class="card"><h2>Documents côté IA</h2><p>Joignez directement dans la conversation IA : copies, sujet, corrigé éventuel et documents de cours. SmartCorrection ne les renvoie pas à l’IA.</p>${anonymityControl()}</div>`+
 fastExchange('bareme','Valider et voir le barème')+
 (state.grille.length?`<div class="notice success">Barème validé — révision ${state.dossier.revision}.</div>`:'');
 $('#save-type').onclick=()=>task(async()=>{await post({action:'type_epreuve',dossier:state.dossier.id,type_epreuve:$('#dossier-type').value});state=await get('/api/dossier?id='+state.dossier.id);renderDossier();toast('Type enregistré. La consigne est à jour.');});bindLayout('setup');bindPacket();bindReferenceDocument();bindAnonymity();bindFastPrompt('bareme');
 $('#fast-submit').onclick=()=>task(async()=>{try{
   await fastExchangeCommit('bareme');state=await get('/api/dossier?id='+state.dossier.id);renderDossier();showGridPreviewV2();toast('Barème validé. Vérifiez le PDF, puis passez au calibrage.');
 }catch(e){$('#fast-error').innerHTML=`<div class="error">${esc(e.message)}</div>`;throw e;}});
}
function renderCalibrationFast(){
 const cal=state.calibrage||{}, selected=state.copies.filter(c=>c.echantillon).map(c=>c.reference);
 const pending=state.copies.filter(c=>c.statut==='present'&&!c.exclue_final&&(!c.correction_id||c.a_revoir));
 const mean=cal.moyenne_estimee==null?'—':cal.moyenne_estimee+'/20';
 $('#main').innerHTML=fastHeader('2. Calibrage','Faites corriger quelques copies, relisez le PDF et ajustez avec l’IA.')+
 `<div class="card"><div class="row"><div><strong>Lot</strong><br>${esc(selected.join(', ')||'Premier lot : 5 premières copies')}</div><div><strong>Moyenne estimée</strong><br>${esc(mean)}</div><div><strong>Copies restant à calibrer/corriger</strong><br>${pending.length}</div></div></div>`+
 fastExchange('calibrage','Appliquer et voir les corrections')+
 packetPanel()+latestCalibrationRender()+
 `<div class="actions"><button id="regenerate-calibration">Régénérer le rendu</button><button id="next-batch">Lot suivant</button></div><div id="calibration-error"></div>`+
 (state.pretraitement?assignmentPanel(state.pretraitement):'')+copyControls();
 bindFastPrompt('calibrage');bindAssignments();bindCopyControls();if(!state.fichiers.some(f=>f.role==='paquet'))bindPacket();
 $('#regenerate-calibration').onclick=()=>task(async()=>{try{
   await post({action:'generer',dossier:state.dossier.id,final:false,pdf:true});
   state=await get('/api/dossier?id='+state.dossier.id);renderDossier();toast('Rendu régénéré.');
 }catch(e){$('#calibration-error').innerHTML=`<div class="error">${esc(e.message)}</div>`;throw e;}});
 $('#fast-submit').onclick=()=>task(async()=>{let imported=false;try{
   await fastExchangeCommit('calibrage');imported=true;
   state=await get('/api/dossier?id='+state.dossier.id);
   await post({action:'generer',dossier:state.dossier.id,final:false,pdf:true});
   state=await get('/api/dossier?id='+state.dossier.id);renderDossier();toast('Lot importé et rendu généré.');
 }catch(e){if(imported){
   renderDossier();
   $('#calibration-error').innerHTML=`<div class="error"><strong>Réponse enregistrée.</strong> Le PDF n’a pas pu être affiché. Utilisez « Régénérer le rendu », sans recoller la réponse.<br>${esc(e.message)}</div>`;
   throw new Error('Réponse enregistrée ; PDF à régénérer.');
  }$('#fast-error').innerHTML=`<div class="error">${esc(e.message)}</div>`;throw e;}});
 $('#next-batch').onclick=()=>task(async()=>{try{
   state=await get('/api/dossier?id='+state.dossier.id);
   const next=calibrationCandidates(state.copies);
   if(!next.length)throw new Error('Aucune copie non corrigée restante. Passez à l’étape suivante.');
   await post({action:'echantillon',dossier:state.dossier.id,references:next,valider:false});
   state=await get('/api/dossier?id='+state.dossier.id);renderDossier();toast('Lot suivant prêt.');
 }catch(e){$('#calibration-error').innerHTML=`<div class="error">${esc(e.message)}</div>`;throw e;}});

}
function renderFullCorrectionFast(){
 const remaining=state.copies.filter(c=>c.statut==='present'&&!c.exclue_final&&(!c.correction_id||c.a_revoir));
 const editable=state.copies.filter(c=>c.statut==='present'&&c.correction_id);
 $('#main').innerHTML=fastHeader('3. Correction complète','L’IA applique maintenant le barème et toutes les décisions figées pendant le calibrage à toutes les copies restantes.')+
 `<div class="card"><strong>${remaining.length}</strong> copie(s) restante(s).</div>`+
 `<div class="field"><label for="correction-target">Copies à corriger ou modifier</label><select id="correction-target">${remaining.length?'<option value="reste">Copies restantes</option>':''}${editable.map(c=>`<option value="copie:${esc(c.reference)}">${esc(c.reference)} — modifier la correction</option>`).join('')}</select></div>`+
 ((remaining.length||editable.length)?fastExchange('correction','Enregistrer les corrections'):'<p>Aucune copie disponible.</p>')+copyControls();
 bindCopyControls();
 if(!remaining.length&&!editable.length)return;
 const mode=remaining.length?'reste':'copie:'+editable[0].reference;
 bindFastPrompt('correction',mode);
 $('#correction-target').onchange=()=>bindFastPrompt('correction',$('#correction-target').value);
 $('#fast-submit').onclick=()=>task(async()=>{try{
   await fastExchangeCommit('correction');state=await get('/api/dossier?id='+state.dossier.id);
   const left=state.copies.filter(c=>c.statut==='present'&&!c.exclue_final&&(!c.correction_id||c.a_revoir));
   if(left.length){renderDossier();toast(`${left.length} copie(s) restent à corriger ou à revoir. La consigne est actualisée.`);return;}
   renderDossier();toast('Corrections enregistrées. Passez aux résultats pour régénérer le PDF.');
 }catch(e){$('#fast-error').innerHTML=`<div class="error">${esc(e.message)}</div>`;throw e;}});
}
function resumeStep(){
 if(state.dossier.termine)return 3;
 if(!state.grille.length)return 0;
 if(!state.dossier.echantillon_valide)return 1;
 const left=state.copies.filter(c=>c.statut==='present'&&!c.exclue_final&&(!c.correction_id||c.a_revoir));
 return left.length?2:3;
}
renderDossier=function(){
 lastPreview=null;previewText='';$('#breadcrumb').textContent=state.dossier.classe+' / '+state.dossier.titre;
 const left=state.copies.filter(c=>c.statut==='present'&&!c.exclue_final&&(!c.correction_id||c.a_revoir));
 const done=[!!state.grille.length,!!state.dossier.echantillon_valide,state.dossier.echantillon_valide&&!left.length,!!state.dossier.termine];
 $('#dossier-nav').innerHTML=`<div class="nav-caption">Parcours de correction</div><nav class="steps" aria-label="Étapes">${stages.map((s,i)=>`<button class="step ${i===current?'active':''} ${done[i]?'done':''}" data-step="${i}"><span class="num">${done[i]?'✓':i+1}</span>${s}</button>`).join('')}</nav>`;
 document.querySelectorAll('[data-step]').forEach(b=>b.onclick=()=>goStep(Number(b.dataset.step)));
 if(current===0)renderBaremeFast();
 else if(current===1)renderCalibrationFast();
 else if(current===2)renderFullCorrectionFast();
 else {renderFinalV2();$('#main').insertAdjacentHTML('beforeend','<button id="edit-finished-correction">Modifier une correction</button>'+copyControls());bindCopyControls();$('#edit-finished-correction').onclick=()=>goStep(2);}
 if(current>=2&&state.pretraitement){$('#main').insertAdjacentHTML('beforeend',`<details><summary>Modifier ou retirer le nom d’une copie</summary>${assignmentPanel(state.pretraitement)}</details>`);bindAssignments();}
 $('#main').insertAdjacentHTML('beforeend',`<div class="footer-nav"><button id="previous" ${current===0?'disabled':''}>← Étape précédente</button>${current<3?'<button id="next">Étape suivante →</button>':'<button id="finish-home">Revenir à mes évaluations</button>'}</div>`);
 $('#previous').onclick=()=>goStep(current-1);if($('#next'))$('#next').onclick=()=>goStep(current+1);if($('#finish-home'))$('#finish-home').onclick=()=>loadHome();
 bindCommon();
};
goStep=async function(i){
 const next=Math.max(0,Math.min(3,i));
 await task(async()=>{
   await flushFastDraft();
   let latest=await get('/api/dossier?id='+state.dossier.id);
   if(next>current){
    if(next>0&&!latest.grille.length)throw new Error('Validez d’abord le barème.');
    if(next>1&&!latest.dossier.echantillon_valide){
     const selected=latest.copies.filter(c=>c.echantillon);
     const refs=selected.filter(c=>!c.exclue_final).map(c=>c.reference);
     if(!refs.length)throw new Error('Importez au moins un lot avant de passer à la suite.');
     if(refs.length!==selected.length)await post({action:'echantillon',dossier:latest.dossier.id,references:refs,valider:false});
     await post({action:'echantillon',dossier:latest.dossier.id,references:refs,valider:true});
     latest=await get('/api/dossier?id='+latest.dossier.id);
    }
    if(next>2){
     const left=latest.copies.filter(c=>c.statut==='present'&&!c.exclue_final&&(!c.correction_id||c.a_revoir));
     if(left.length)throw new Error(`${left.length} copie(s) restent à corriger ou à revoir.`);
    }
   }
   state=latest;current=next;renderDossier();window.scrollTo(0,0);
 });
};
