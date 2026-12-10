const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function harness() {
 const nodes=new Map();
 const node=s=>{if(!nodes.has(s))nodes.set(s,{content:'csrf',value:'',dataset:{},innerHTML:'',textContent:'',disabled:false,insertAdjacentHTML(_p,h){this.innerHTML+=h;}});return nodes.get(s);};
 const context=vm.createContext({document:{querySelector:node,querySelectorAll:()=>[],addEventListener(){}},fetch:()=>new Promise(()=>{}),setTimeout:()=>1,clearTimeout(){},window:{scrollTo(){}},navigator:{clipboard:{writeText:async()=>{}}}});
 const run=s=>vm.runInContext(s,context);
 const index=fs.readFileSync(path.join(__dirname,'../moteur/web/index.html'),'utf8');
 for(const m of index.matchAll(/<script src="\/([^"]+)"/g))run(fs.readFileSync(path.join(__dirname,'../moteur/web',m[1]),'utf8'));
 run(`state={dossier:{id:'demo',classe:'TEST',titre:'Test',revision:1},grille:[],versions:[],copies:[],brouillons:{},fichiers:[],rendus:[]};`);
 return {node,context,run};
}

test('active workflow selects newest valid PDF, never a stale SQLite false render',()=>{
 const h=harness();
 h.run('state.rendus=[{id:9,pdf:1,valide:0},{id:8,pdf:1,valide:1},{id:7,pdf:1,valide:1}]');
 assert.match(h.run('latestCalibrationRender()'),/id=8&/);
 assert.doesNotMatch(h.run('latestCalibrationRender()'),/id=9&|id=7&/);
});

test('active drafts restore, save before import, and survive rejected imports',async()=>{
 const h=harness(),calls=[];
 h.run(`state.brouillons.calibrage='saved';bindFastDraft('calibrage')`);
 assert.equal(h.node('#fast-response').value,'saved');
 h.run(`post=async data=>{calls.push(data);if(data.action==='echange'&&fail)throw Error('invalid');return {};}`.replace('calls.push(data)','record(data)'));
 h.context.record=x=>calls.push(JSON.parse(JSON.stringify(x)));h.context.fail=true;
 h.node('#fast-response').value='new';h.node('#fast-response').oninput();
 await assert.rejects(h.run("fastExchangeCommit('calibrage')"),/invalid/);
 assert.deepEqual(calls.map(c=>c.action),['brouillon','echange']);
 assert.equal(calls[0].texte,'new');
 assert.equal(h.run("drafts.get('demo:calibrage')"),'new');
 h.context.fail=false;
 await h.run("fastExchangeCommit('calibrage')");
 assert.equal(h.run("drafts.has('demo:calibrage')"),false);
});

test('active lot selection ignores excluded copies and includes previous copies to revisit',()=>{
 const h=harness();
 const result=h.run(`calibrationCandidates([{reference:'X',statut:'present',exclue_final:1},{reference:'R',statut:'present',correction_id:1,a_revoir:1},{reference:'N',statut:'present'},{reference:'A',statut:'absent'}])`);
 assert.deepEqual(Array.from(result),['N','R']);
 h.run(`state.copies=[{reference:'C001',statut:'present',pages:[1],exclue_final:0}];state.groupes={actif:true,membres:[],sans_groupe:[]}`);
 assert.match(h.run('copyControls()'),/data-final-copy="C001"/);
 assert.match(h.run('copyControls()'),/id="groups-active" checked/);
});

test('forward navigation validates calibration; refusal stays on the current screen',async()=>{
 for(const fail of [false,true]){
  const h=harness(), calls=[];
  h.context.record=x=>calls.push(x);h.context.fail=fail;
  h.run(`renderDossier=()=>{};state.grille=[{}];state.copies=[{reference:'C001',echantillon:1,statut:'present'}];
   get=async()=>state;post=async data=>{record(data);if(fail)throw Error('Copie à revoir');state.dossier.echantillon_valide=true};current=1;`);
  await h.run('goStep(2)');
  assert.equal(calls.length,1);assert.equal(calls[0].valider,true);
  assert.equal(h.run('current'),fail?1:2);
  if(fail)assert.match(h.node('#toast').textContent,/Copie à revoir/);
 }
 const h=harness();h.run('renderDossier=()=>{};get=async()=>state;post=async()=>{throw Error("Unexpected validation")};current=1');
 await h.run('goStep(0)');assert.equal(h.run('current'),0);
});

test('partial full import is successful and keeps remaining copies visible',async()=>{
 const h=harness();
 h.run(`bindFastPrompt=()=>{};bindCopyControls=()=>{};renderDossier=()=>{};
 state.copies=[{reference:'C001',statut:'present',pages:[1]}];get=async()=>state;
 fastExchangeCommit=async()=>({});current=2;renderFullCorrectionFast();`);
 await h.node('#fast-submit').onclick();
 assert.equal(h.run('current'),2);
 assert.match(h.node('#toast').textContent,/1 copie\(s\) restent/);
 assert.equal(h.node('#fast-error').innerHTML,'');
});

test('barème opens its PDF only after successful validation and stays on screen one',async()=>{
 for(const fail of [false,true]){
  const h=harness(),calls=[];
  h.context.record=x=>calls.push(x);h.context.fail=fail;
  h.run(`bindLayout=()=>{};bindAnonymity=()=>{};bindFastPrompt=()=>{};renderDossier=()=>{};
   showGridPreviewV2=()=>record('pdf');get=async()=>{record('refresh');return state};
   fastExchangeCommit=async()=>{record('validate');if(fail)throw Error('JSON invalide')};current=0;renderBaremeFast()`);
  assert.match(h.node('#main').innerHTML,/Valider et voir le barème/);
  await h.node('#fast-submit').onclick();
  assert.deepEqual(calls,fail?['validate']:['validate','refresh','pdf']);
  assert.equal(h.run('current'),0);
 }
});

test('assignment suggestions exclude assigned IDs and release them after unassignment',()=>{
 const h=harness();
 h.run(`state.eleves=[{id:1,numero:1,prenom:'Alice',nom:'A'},{id:2,numero:2,prenom:'Alice',nom:'B'},{id:3,numero:3,prenom:'Bob',nom:'C'}];
 state.pretraitement={copies:[{reference:'C001',eleve_id:'1'},{reference:'C002',eleve_id:null}]}`);
 assert.deepEqual(Array.from(h.run('availableAssignmentStudents().map(s=>s.id)')),[2,3]);
 const input={value:'Ali'},suggestions={innerHTML:'',querySelectorAll:()=>[]};
 const box={dataset:{reference:'C002'},querySelector:s=>s==='.copy-student-search'?input:s==='.student-suggestions'?suggestions:null};
 h.context.document.querySelectorAll=s=>s==='.student-search'?[box]:[];
 h.run('bindAssignments()');input.onfocus();
 assert.match(suggestions.innerHTML,/data-id="2"/);
 assert.doesNotMatch(suggestions.innerHTML,/data-id="1"|data-id="3"/);
 h.run('state.pretraitement.copies[0].eleve_id=null');input.oninput();
 assert.match(suggestions.innerHTML,/data-id="1"/);
 h.run('state.pretraitement.copies[1].eleve_id=2');input.oninput();
 assert.doesNotMatch(suggestions.innerHTML,/data-id="2"/);
});

test('layout offers explicit question and detailed grid modes and saves the choice',()=>{
 const h=harness();
 h.run("state.layout=currentLayout();state.layout.correction.grid_mode='detaillee'");
 const html=h.run('layoutCard()');
 assert.match(html,/value="detaillee" selected>Grille détaillée/);
 assert.match(html,/Grille par question/);
 h.node('#l-grid-mode').value='detaillee';
 assert.equal(h.run('layoutPayload().correction.grid_mode'),'detaillee');
});

test('copy grades distinguish zero, missing, absence, pending groups and review',()=>{
 const h=harness();
 assert.equal(h.run("copyGrade({statut:'present',correction_id:1,note_finale:0,note_max:20})"),'0/20');
 assert.equal(h.run("copyGrade({statut:'present'})"),'—');
 assert.equal(h.run("copyGrade({statut:'absent'})"),'ABS');
 assert.match(h.run("copyGrade({statut:'present',correction_id:1,etat_groupe:'En attente des camarades'})"),/En attente/);
 assert.match(h.run("copyGrade({statut:'present',correction_id:1,note_finale:12.5,a_revoir:'Revoir'})"),/12,5\/20.*Provisoire/);
});

test('packet upload and interleaved downloads appear on active screens',()=>{
 const h=harness();
 assert.match(h.run('packetPanel()'),/Importer le PDF des copies/);
 h.run("state.fichiers=[{id:'packet',role:'paquet',nom:'Copies.pdf',pages:8}]");
 assert.doesNotMatch(h.run('packetPanel()'),/upload-packet/);
 h.run("state.rendus=[{id:'render',pdf:true,valide:1,intercale:true,final:false}]");
 assert.match(h.run('latestCalibrationRender()'),/name=copies-et-corrections.pdf/);
 h.run("state.rendus[0].final=true;loadFinalNotes=()=>{};renderFinalV2()");
 assert.match(h.node('#main').innerHTML,/Corrections seules/);
 assert.match(h.node('#main').innerHTML,/Copies et corrections intercalées/);
});

test('assessment actions confirm deletion and keep archives separate and reversible',async()=>{
 const h=harness(),calls=[];
 h.context.record=x=>calls.push(JSON.parse(JSON.stringify(x)));
 h.run(`homeData={classes:[],latex:true,dossiers:[{id:'one',titre:'Actuelle',classe:'TEST'},{id:'two',titre:'Ancienne',classe:'TEST',archive:1}]};renderHome();showModal=html=>{document.querySelector('#modal-content').innerHTML=html};`);
 assert.match(h.node('#main').innerHTML,/Archives \(1\)/);
 assert.match(h.node('#main').innerHTML,/Désarchiver/);
 h.node('#modal').close=()=>calls.push('closed');
 h.run("post=async data=>{record(data);return {avertissements:[]}};loadHome=async()=>record('home');deleteDossierModal('one')");
 assert.equal(calls.length,0);
 assert.match(h.node('#modal-content').innerHTML,/Supprimer définitivement/);
 await h.node('#confirm-delete').onclick();
 assert.deepEqual(calls,[{action:'supprimer',dossier:'one',confirmer:true},'closed','home']);
});

test('instruction editor sends the loaded revision and selected class/type on replacement',async()=>{
 const h=harness(),calls=[];
 h.context.record=x=>calls.push(JSON.parse(JSON.stringify(x)));
 h.run(`state=null;showModal=html=>{$('#modal').innerHTML=html;};task=async fn=>fn();toast=()=>{};
 get=async url=>url==='/api/home'?{classes:[{classe:'TMEX'}]}:url.startsWith('/api/history')?[]:{generales:{id:null,texte:''},classe:{id:2,texte:'Classe'},type:{id:7,texte:'Ancien DST'},historique_type:[]};
 post=async data=>{record(data);return {revision:8};};`);
 h.node('#policy-class').value='TMEX';h.node('#policy-type').value='DST';h.node('#policy-scope').value='type';
 await h.run('policiesModal()');
 assert.match(h.node('#policy-editor').innerHTML,/Ancien DST/);
 h.node('#policy-text').value='Nouvelle consigne';
 await h.node('#save-policy').onclick();
 assert.deepEqual(calls,[{action:'consigne',portee:'type',classe:'TMEX',type_epreuve:'DST',base:7,texte:'Nouvelle consigne'}]);
 h.node('#policy-type').value='DM';h.node('#policy-type').oninput();
 assert.doesNotMatch(h.node('#policy-editor').innerHTML,/save-policy/);
});


test('finished assessments keep a targeted correction editor accessible',()=>{
 const h=harness();
 h.run(`state.copies=[{reference:'C001',statut:'present',correction_id:1,exclue_final:false}];state.dossier.termine=true;bindFastPrompt=(stage,mode)=>{window.requestedMode=mode;};bindCopyControls=()=>{};copyControls=()=>'';renderFullCorrectionFast();`);
 assert.match(h.node('#main').innerHTML,/correction-target/);
 assert.match(h.node('#main').innerHTML,/fast-response/);
 assert.equal(h.context.window.requestedMode,'copie:C001');
 h.node('#correction-target').value='copie:C002';h.node('#correction-target').onchange();
 assert.equal(h.context.window.requestedMode,'copie:C002');
 h.run(`current=3;renderFinalV2=()=>{};bindCommon=()=>{};renderDossier();`);
 assert.match(h.node('#main').innerHTML,/Modifier une correction/);
});


test('calibration regenerates without importing JSON and identifies interleaved preview',async()=>{
 const h=harness(),calls=[];h.context.record=x=>calls.push(JSON.parse(JSON.stringify(x)));
 h.run(`state.calibrage={};state.fichiers=[{role:'paquet',nom:'copies.pdf',pages:1}];state.copies=[{reference:'C001',echantillon:1,statut:'present',correction_id:1}];state.rendus=[{id:1,pdf:true,valide:1,intercale:true}];bindFastPrompt=()=>{};bindAssignments=()=>{};bindCopyControls=()=>{};copyControls=()=>'';task=async f=>f();post=async data=>{record(data);return {};};get=async()=>state;renderDossier=()=>{};toast=()=>{};renderCalibrationFast();`);
 assert.match(h.node('#main').innerHTML,/Copies et corrections intercalées/);
 assert.match(h.node('#main').innerHTML,/copies-et-corrections.pdf/);
 await h.node('#regenerate-calibration').onclick();
 assert.deepEqual(calls,[{action:'generer',dossier:'demo',final:false,pdf:true}]);
 h.run('state.rendus[0].intercale=false');
 assert.match(h.run('latestCalibrationRender()'),/ne contient pas les copies originales/);
});


test('response files and clipboard fill a draft without applying it',async()=>{
 const h=harness();h.run("bindFastDraft('calibrage');bindResponseTransfer('#fast-response')");
 h.node('#fast-response').dataset.stage='calibrage';
 const file={name:'reponse.json',size:20,text:async()=> '\uFEFF{"corrections":[]}'};
 await h.node('#fast-response').ondrop({preventDefault(){},dataTransfer:{files:[file]}});
 assert.equal(h.node('#fast-response').value,'{"corrections":[]}');
 assert.equal(h.run("drafts.get('demo:calibrage')"),'{"corrections":[]}');
 await h.node('#fast-response').ondrop({preventDefault(){},dataTransfer:{files:[{...file,name:'copies.pdf'}]}});
 assert.equal(h.node('#fast-response').value,'{"corrections":[]}');
 assert.match(h.node('#fast-response-transfer-status').textContent,/json/);
 await h.node('#fast-response-paste').onclick();
 assert.match(h.node('#fast-response-transfer-status').textContent,/Ctrl\+V/);
});
