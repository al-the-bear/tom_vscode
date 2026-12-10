// The dry walk of tom_specs' paths (tom_specs 05b_rcy2): every path of _ai/processes/tom_specs walked over the
// process engine's own transition model (availableMoves of src/utils/processDefinition.ts, compiled to out/),
// printed as the tables of _ai/quests/tom_specs/designs/tom_specs/dry_walk.md.
// Run after npm run compile: node scripts/process-dry-walk-tom-specs.cjs [out.md]
// (TOM_AI_ROOT overrides the _ai folder; default the workspace's _ai mount beside tom_ai/). Exit 1 on a mismatch.
const path=require('path'),fs=require('fs');
const ext=path.resolve(__dirname,'..');
const aiRoot=process.env.TOM_AI_ROOT||path.resolve(ext,'..','..','..','_ai');
const {parse}=require(path.join(ext,'node_modules','yaml'));
const pd=require(path.join(ext,'out','utils','processDefinition.js'));
const load=(id)=>parse(fs.readFileSync(path.join(aiRoot,'processes',id,id+'.process.yaml'),'utf8'));
const mainDef=load('tom_specs'), takeInDef=load('tom_specs_take_in');
const pos=s=>s.completed?'(finished)':`${s.phase}/${s.step}${s.substep?'/'+s.substep:''}`;
let fails=0;
function walk(title,vars,rows,def=mainDef){
  let s=pd.selectProcess(def); const out=[];
  const moves=()=>pd.availableMoves(def,s,{lookup:pd.conditionLookup(vars,s)});
  const pick=(act)=>{const ms=moves();
    if(act==='proceed'){ const m=ms.find(x=>x.kind==='proceed'); if(!m) return m;
      // a Proceed that ends a level lands on its decision: take "Go on" / "Finish the process" (gates and decision steps stay explicit)
      const t=m.target; if(t.decision){ const tm=pd.availableMoves(def,t,{lookup:pd.conditionLookup(vars,t)});
        if(!tm.some(x=>x.kind==='gate-passed'||x.kind==='jump')){ const f=tm.find(x=>x.kind==='finish-process')||tm.find(x=>x.branchOption&&x.kind==='finish'); if(f) return f; } }
      return m; }
    if(act==='go on') return s.decision? ms.find(m=>m.branchOption&&m.kind==='finish') : {target:s};
    if(act.startsWith('decide ')&&!s.decision){ const d=ms.find(m=>m.kind==='proceed'); if(d&&d.target.decision){ s=d.target; return pick(act);} }
    if(act==='gate passed') return ms.find(m=>m.kind==='gate-passed');
    if(act==='gate failed') return ms.find(m=>m.kind==='gate-failed');
    if(act.startsWith('leaveOut ')) return ms.find(m=>m.kind==='leave-out'&&m.level===act.slice(9));
    if(act.startsWith('decide ')) return ms.find(m=>m.kind==='jump'&&m.label.startsWith(act.slice(7)));
  };
  // run to a position: proceed / go on / gate passed, never a leave-out
  const runTo=(target)=>{for(let i=0;i<400;i++){ if(pos(s)===target) return true;
      const ms=moves(); let m;
      if(s.decision){ m=ms.find(x=>x.kind==='gate-passed')||ms.find(x=>x.branchOption&&x.kind==='finish')||ms.find(x=>x.kind==='jump'); }
      else m=ms.find(x=>x.kind==='proceed');
      if(!m) return false; s=m.target; }
    return false;};
  for(const r of rows){
    if(r.set){Object.assign(vars,r.set);continue;}
    if(!runTo(r.at)){out.push(`| \`${r.at}\` | ${r.what} | \`${r.expect}\` | NOT REACHED (at \`${pos(s)}\`) | ✗ |`);fails++;continue;}
    let ok=true;
    for(const a of r.acts){ if(a.startsWith('set ')){const [k,v]=a.slice(4).split('=');vars[k]=v;continue;}
      const m=pick(a); if(!m){ok=false;break;} s=m.target; }
    const actual=ok?pos(s):`no move «${r.acts.join(', ')}»`;
    const match=actual===r.expect; if(!match) fails++;
    out.push(`| \`${r.at}\` | ${r.what} | \`${r.expect}\` | \`${actual}\` | ${match?'✓':'✗'+(r.engine?' — '+r.engine:'')} |`);
  }
  return `### ${title}\n\nRun variables: ${Object.keys(vars).length===0?'none':Object.entries(vars).map(([k,v])=>'`'+k+'` = `'+v+'`').join(', ')} (as they stand at the end of the walk).\n\n| Position | Event and move | Expected next | Actual next | Match |\n| --- | --- | --- | --- | --- |\n${out.join('\n')}\n`;
}
const R=(at,what,acts,expect,engine)=>({at,what,acts,expect,engine});
const P=(x)=>['proceed','proceed'].slice(0,x);
const sections=[];
// A initial development
sections.push(walk('Initial development',{'release-kind':'initial','release-path':'initial'},[
 R('phase0/start','00 Start, then the kind decision (auto: `release-kind` = initial)',['proceed'],'phase1/questions/01-questions-round'),
 R('phase1/gate-g1','gate G1 failed (onFail)',['proceed','gate failed'],'phase1/questions/01-questions-round'),
 R('phase1/gate-g1','gate G1 passed',['proceed','gate passed'],'phase1/post-g1'),
 R('phase1/post-g1','post-gate After G1, then Phase 2 (01 Update and its review left out: `release-path` ≠ full)',['proceed'],'phase2/01-initial-version'),
 R('phase2/gate-g2','gate G2 failed (onFail)',['proceed','gate failed'],'phase2/03-iteration/01-questions-round'),
 R('phase2/gate-g2','gate G2 passed',['proceed','gate passed'],'phase2/post-g2'),
 R('phase2/post-g2','post-gate After G2, then Phase 3.1 (01 Update left out)',['proceed'],'phase3/01-initial-version'),
 R('phase3/05-review','05 Review the Result — wave 1, go on (wave 2 update left out)',['proceed','go on'],'phase3/w2-02-deepening'),
 R('phase3/w2-05-review','05 Review the Result — wave 2 (wave 3 update left out)',['proceed'],'phase3/w3-02-deepening'),
 R('phase3/gate-g3','gate G3.1 failed (onFail)',['proceed','gate failed'],'phase3/w3-03-iteration/01-questions-round'),
 R('phase3/gate-g3','gate G3.1 passed (no post-gate)',['proceed','gate passed'],'phase3-2/level'),
 R('phase3-2/gate-g3-2','gate G3.2 failed (onFail)',['proceed','gate failed'],'phase3-2/level'),
 R('phase3-2/gate-g3-2','gate G3.2 passed',['proceed','gate passed'],'phase3-2/post-g3'),
 R('phase3-2/post-g3','post-gate After G3.2, then Phase 4.1 (`clone` left out: `release-path` ≠ full)',['proceed'],'phase4/units'),
 R('phase4/units-review','the units reviewed, then `next-release-dependencies`',['proceed'],'phase4/next-release-dependencies'),
 R('phase4/extraction','Extraction (CodeSpecs delta left out)',['proceed'],'phase4/stage-b'),
 R('phase4/gate-g4','gate G4.1 failed (onFail)',['proceed','gate failed'],'phase4/authoring'),
 R('phase4/gate-g4','gate G4.1 passed',['proceed','gate passed'],'phase4-2/level'),
 R('phase4-2/gate-g4-2','gate G4.2 failed (onFail)',['proceed','gate failed'],'phase4-2/level'),
 R('phase4-2/gate-g4-2','gate G4.2 passed',['proceed','gate passed'],'phase4-2/post-g4'),
 R('phase4-2/post-g4','post-gate After G4.2',['proceed'],'phase5/test-plan'),
 R('phase5/red-baseline','(reached from Test Derivation: Tests the Change Makes False left out)',[],'phase5/red-baseline'),
 R('phase5/gate-g5','gate G5.1 failed (onFail)',['proceed','gate failed'],'phase5/derivation/acceptance'),
 R('phase5/gate-g5','gate G5.1 passed',['proceed','gate passed'],'phase5-2/level'),
 R('phase5-2/gate-g5-2','gate G5.2 failed (onFail)',['proceed','gate failed'],'phase5-2/level'),
 R('phase5-2/gate-g5-2','gate G5.2 passed',['proceed','gate passed'],'phase5-2/post-g5'),
 R('phase5-2/post-g5','post-gate After G5.2',['proceed'],'phase6/build-order'),
 R('phase6/code-review','(reached from the Implementation Loop: Invert the Expected-to-fail Tests left out)',[],'phase6/code-review'),
 R('phase6/gate-g6','gate G6.1 failed (onFail)',['proceed','gate failed'],'phase6/implementation'),
 R('phase6/gate-g6','gate G6.1 passed',['proceed','gate passed'],'phase6-2/level'),
 R('phase6-2/gate-g6-2','gate G6.2 failed (onFail)',['proceed','gate failed'],'phase6-2/level'),
 R('phase6-2/gate-g6-2','gate G6.2 passed',['proceed','gate passed'],'phase6-2/post-g6'),
 R('phase6-2/post-g6','post-gate After G6.2',['proceed'],'phase7/deploy-test'),
 R('phase7/gate-g7','gate G7 failed (onFail)',['proceed','gate failed'],'phase7/acceptance-run/run-qap'),
 R('phase7/gate-g7','gate G7 passed',['proceed','gate passed'],'phase7/post-g7'),
 R('phase7/post-g7','post-gate After G7, then Phase 8 (the judge: in the initial development it runs)',['proceed'],'phase8/production-config'),
 R('phase8/gate-g8','gate G8 failed (onFail)',['proceed','gate failed'],'phase8/rollout'),
 R('phase8/gate-g8','gate G8 passed: Phase S and Phase E left out by their conditions, Phase R',['proceed','gate passed'],'phaser/regression'),
 R('phaser/gate-gr','gate GR failed (onFail)',['proceed','gate failed'],'phaser/regression'),
 R('phaser/gate-gr','gate GR passed',['proceed','gate passed'],'phaser/handover'),
 R('phaser/handover','post-gate R4 Tag, Merge and Hand Over; Phase E.2 left out by its condition',['proceed'],'(finished)'),
]));
// B full path (patch)
sections.push(walk('Full path (a patch)',{'release-kind':'patch'},[
 R('phase0/start','00 Start, then the kind decision (auto: patch) — 01 Baseline and 02 Stage Plan left out (`release-kind` ≠ major)',['proceed'],'phase0/planning'),
 {set:{'release-path':'full'}},
 R('phase0/path-decision','the path decision sets `release-path` = full, then gate G0',['proceed'],'phase0/gate-g0'),
 R('phase0/gate-g0','gate G0 failed (onFail)',['proceed','gate failed'],'phase0/planning'),
 R('phase0/gate-g0','gate G0 passed: `next` on `release-path` = full (Phase 1 Question Rounds left out)',['proceed','gate passed'],'phase1/pi-update'),
 R('phase1/pi-update','the Project Idea is not in the impact set: the phase judge leaves Phase 1 out',['leaveOut phase'],'phase2/01-update','waits for vscode_extension/engexcl1 (leave-out only at step index 0)'),
 R('phase2/01-update-review','the update reviewed (01 Initial Version and its review left out)',['proceed','go on'],'phase2/02-deepening'),
 R('phase2/gate-g2','gate G2 passed',['proceed','gate passed'],'phase2/post-g2'),
 R('phase2/post-g2','post-gate, then Phase 3.1 at its update',['proceed'],'phase3/01-update'),
 R('phase3/01-update-review','the update reviewed (01 Initial Version and its review left out)',['proceed','go on'],'phase3/02-deepening'),
 R('phase3/05-review','wave 1 done, go on: the wave 2 update runs on the full path',['proceed','go on'],'phase3/w2-02-update'),
 R('phase3-2/post-g3','post-gate After G3.2, then Phase 4.1: the release\'s code branch',['proceed'],'phase4/clone'),
 R('phase4/extraction','Extraction, then the CodeSpecs and IR delta (full path)',['proceed'],'phase4/delta'),
 R('phase4-2/post-g4','post-gate After G4.2, then Phase 5.1',['proceed'],'phase5/test-plan'),
 R('phase5/test-plan','no test in the impact set: the phase judge leaves Phase 5.1 out',['leaveOut phase'],'phase5-2/level'),
 R('phase5-2/level','and Phase 5.2',['leaveOut phase'],'phase6/build-order'),
 R('phase6/implementation','the Implementation Loop, then Invert the Expected-to-fail Tests (full path)',['proceed'],'phase6/invert-tests'),
 R('phase7/post-g7','post-gate After G7, then Phase 8',['proceed'],'phase8/production-config'),
 R('phase8/production-config','no deployment or operations section in the impact set: the judge leaves Phase 8 out (Phase S and E by their conditions)',['leaveOut phase'],'phaser/regression'),
 R('phaser/gate-gr','gate GR passed',['proceed','gate passed'],'phaser/handover'),
 R('phaser/handover','R4, then the end (Phase E.2 left out)',['proceed'],'(finished)'),
]));
sections.push(walk('Full path (a minor) with the Project Idea in the impact set',{'release-kind':'minor','release-path':'full'},[
 R('phase0/gate-g0','gate G0 passed',['proceed','gate passed'],'phase1/pi-update'),
 R('phase1/pi-update-review','the update reviewed, go on to gate G1',['proceed','go on'],'phase1/gate-g1'),
 R('phase1/gate-g1','gate G1 failed (onFail `questions`, left out on the full path by its condition)',['proceed','gate failed'],'phase1/pi-update','waits for vscode_extension/engexcl1 (a failed gate does not pass excluded steps)'),
 R('phase1/gate-g1','gate G1 passed',['proceed','gate passed'],'phase1/post-g1'),
 R('phase1/post-g1','post-gate After G1, then Phase 2 at its update',['proceed'],'phase2/01-update'),
]));
// C1 short path, staying
sections.push(walk('Short path (a minor), staying on it',{'release-kind':'minor','release-path':'short'},[
 R('phase0/gate-g0','gate G0 passed: `next` on `release-path` = short',['proceed','gate passed'],'phases/update'),
 R('phases/update-review','S1 reviewed, go on to the escalation decision',['proceed','go on'],'phases/escalation'),
 R('phases/escalation','the escalation decision: stay on the short path',['proceed','decide Stay'],'phases/delta'),
 R('phases/delta','no code yet: the step judge leaves S2 out',['leaveOut step'],'phases/gate-gs'),
 R('phases/gate-gs','gate GS failed (onFail)',['proceed','gate failed'],'phases/update'),
 R('phases/gate-gs','gate GS passed: Phase E left out by its condition, Phase R',['proceed','gate passed'],'phaser/regression'),
 R('phaser/handover','R4, then the end',['proceed'],'(finished)'),
]));
// C2 short path, escalating
sections.push(walk('Short path (a minor), escalating to the full path',{'release-kind':'minor','release-path':'short'},[
 R('phase0/gate-g0','gate G0 passed',['proceed','gate passed'],'phases/update'),
 R('phases/update-review','S1 reviewed, go on',['proceed','go on'],'phases/escalation'),
 R('phases/escalation','the escalation sets `release-path` = full, then decides Phase 2\'s update',['proceed','set release-path=full','decide Move to the full path (Phase 2'],'phase2/01-update'),
 R('phase8/gate-g8','gate G8 passed: Phase S now left out by its condition (`release-path` = full)',['proceed','gate passed'],'phaser/regression'),
 R('phaser/handover','R4, then the end',['proceed'],'(finished)'),
]));
sections.push(walk('Short path (a minor), escalating to Phase 1 (the Project Idea in the impact set)',{'release-kind':'minor','release-path':'short'},[
 R('phase0/gate-g0','gate G0 passed',['proceed','gate passed'],'phases/update'),
 R('phases/update-review','S1 reviewed, go on',['proceed','go on'],'phases/escalation'),
 R('phases/escalation','the escalation sets `release-path` = full, then decides Phase 1\'s update',['proceed','set release-path=full','decide Move to the full path (Phase 1'],'phase1/pi-update'),
]));
// D emergency specify first
sections.push(walk('Emergency, specify first',{'release-kind':'emergency','release-path':'emergency'},[
 R('phase0/start','00 Start, then the kind decision (auto: emergency)',['proceed'],'phasee/contain'),
 R('phasee/fix','E2 Fix, then the order decision',['proceed'],'phasee/order-decision'),
 R('phasee/order-decision','the order decision: specify first',['proceed','decide Specify first'],'phasee/specify'),
 R('phasee/specify-review','E3 reviewed, go on to gate GE',['proceed','go on'],'phasee/gate-ge'),
 R('phasee/gate-ge','gate GE failed (onFail)',['proceed','gate failed'],'phasee/fix'),
 R('phasee/gate-ge','gate GE passed: E4 Release is Phase R',['proceed','gate passed'],'phaser/regression'),
 R('phaser/handover','R4, then Phase E.2 (its condition holds)',['proceed'],'phasee-2/specify'),
 R('phasee-2/specify','E3 ran before the release: the step judge leaves it out',['leaveOut step'],'phasee-2/specify-review'),
 R('phasee-2/specify-review','and its review',['leaveOut step'],'phasee-2/propagate'),
 R('phasee-2/propagate','E5 Propagate, then the end',['proceed'],'(finished)'),
]));
// E emergency release first
sections.push(walk('Emergency, release first',{'release-kind':'emergency','release-path':'emergency'},[
 R('phasee/order-decision','the order decision: release first',['proceed','decide Release first'],'phasee/gate-ge'),
 R('phasee/gate-ge','gate GE passed',['proceed','gate passed'],'phaser/regression'),
 R('phaser/handover','R4, then Phase E.2',['proceed'],'phasee-2/specify'),
 R('phasee-2/specify','E3 Specify runs after the release',['proceed'],'phasee-2/specify-review'),
 R('phasee-2/specify-review','E3 reviewed, go on',['proceed','go on'],'phasee-2/propagate'),
 R('phasee-2/propagate','E5 Propagate, then the end',['proceed'],'(finished)'),
]));
// F major
sections.push(walk('Major release',{'release-kind':'major'},[
 R('phase0/start','00 Start, then the kind decision (auto: major) — 01 Baseline runs (`release-kind` = major)',['proceed'],'phase0/baseline'),
 R('phase0/baseline','01 Baseline, then 02 Stage Plan Across Lines',['proceed'],'phase0/stage-plan'),
 R('phase0/stage-plan','02 Stage Plan, then 03 Planning',['proceed'],'phase0/planning'),
 {set:{'release-path':'full'}},
 R('phase0/gate-g0','gate G0 passed (a major is always full)',['proceed','gate passed'],'phase1/pi-update'),
 R('phaser/handover','R4, then the end',['proceed'],'(finished)'),
]));
sections.push(walk('The subprocess tom_specs_take_in',{},[
 R('take-in/take-in','01 Take In the Other Line\'s Release (role release_master), then your review',['proceed'],'take-in/take-in-review'),
 R('take-in/take-in-review','the review confirmed: the subprocess ends (no gate; the starting step decides with the follow-up ask)',['proceed'],'(finished)'),
],takeInDef));
const body=sections.join('\n');
const outFile=process.argv[2];
if(outFile) fs.writeFileSync(outFile,body); else process.stdout.write(body);
console.error('mismatches:',fails); process.exitCode=fails?1:0;
