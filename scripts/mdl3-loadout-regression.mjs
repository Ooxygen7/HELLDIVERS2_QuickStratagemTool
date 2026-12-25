import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const context = vm.createContext({ window: {} });
const source = file => fs.readFileSync(new URL("../ui/" + file, import.meta.url), "utf8");
vm.runInContext(source("mdl3-loadout.js"), context);
const html = source("index.html");
function implementation(name, next) {
    const start = html.indexOf("function " + name + "(");
    const end = html.indexOf("function " + next + "(", start);
    assert.ok(start >= 0 && end > start);
    return html.slice(start, end);
}
context.gameSettings = { mdl3Sync:true, upKey:"ArrowUp", leftKey:"ArrowLeft", downKey:"ArrowDown", rightKey:"ArrowRight" };
context.activeLoadout = [
    {strat:{id:"eagle"},locked:true,hotkey:"F1"}, {strat:null,hotkey:"F2"}, {strat:{id:"shield"},locked:true,hotkey:"F3"}
];
context.stratagemDB = [
    {id:"eagle", name:{en:"Eagle Airstrike",zh:"空袭"}, seq:["A"]},
    {id:"shield", name:{en:"Shield"}, seq:["A"]},
];
context.isOverlayVisible = false;
vm.runInContext([implementation("currentTriggerLoadout","refreshMdl3View"), implementation("buildMacroPayload","estimateMacroDuration"),
    implementation("buildNativeShortcutConfig","syncGlobalInputFilter")].join("\n"), context);
const api = context.window.hd2Mdl3;
const wrap = rows => "HD2LOADOUT1\nactive\n" + rows.join("\n") + "\nEND\n";
const entries = api.parse(wrap(["G\t9\tGranted\tSW", "L\t3\tNew item\tDS", "L\t1\tEagle_Airstrike\tWDA", "L\t7\tNo code\t"]));
assert.equal(entries.entries.length,4);
const original = JSON.stringify(context.activeLoadout);
context.mdl3State = entries;
const slots = context.currentTriggerLoadout();
assert.equal(slots[0].strat.catalogId,"eagle");
assert.equal(slots[0].strat.seq.join(""),"WDA", "game code overrides stale local code");
assert.equal(slots[1].strat.sourceName,"New item");
assert.equal(slots[2].strat,null);
assert.equal(slots[3].strat.seq.length,0);
assert.equal(slots[4].strat.granted,true);
assert.deepEqual(JSON.parse(JSON.stringify(context.buildNativeShortcutConfig().macros)).map(m=>[m.hotkey,m.payload.sequence]),
    [["F1",["ArrowUp","ArrowRight","ArrowLeft"]],["F2",["ArrowRight","ArrowDown"]]]);
for (const raw of ["", "HD2LOADOUT1\nidle\nEND\n",wrap(["L\t1\ta\tDS","L\t1\tb\tW"]),wrap(["L\t1\tbad\tCTRL"]),wrap(["G\t1\tx\tWD"]).slice(0,-4)]) {
    context.mdl3State = api.parse(raw);
    assert.equal(context.buildNativeShortcutConfig().macros.length,0);
}
context.gameSettings.mdl3Sync = false;
assert.equal(context.currentTriggerLoadout(),context.activeLoadout);
assert.equal(JSON.stringify(context.activeLoadout),original);
const mapped = api.slots([
    {type:'70', name:'LaserRifleIon', code:'SADSS'},
    {type:'92', name:'OrbitalShot', code:'DDD'},
    {type:'999', name:'Unknown', code:'W'},
], [
    {id:'las44', name:{zh:'LAS-44 新星'}, icon:'nova.svg', seq:[...'SADSS']},
    {id:'orb_airburst', name:{zh:'轨道空爆攻击'}, icon:'airburst.svg', seq:[...'DDD']},
    {id:'one',seq:['W']}, {id:'two',seq:['W']}
], []);
assert.equal(mapped[0].strat.hudIcon,'las44');
assert.equal(mapped[0].strat.name.zh,'LAS-44 新星');
assert.equal(mapped[1].strat.hudIcon,'orb_airburst');
assert.equal(mapped[2].strat.hudIcon,'unknown', 'ambiguous code must not guess a resource');
assert.equal(mapped[2].strat.seq.join(''),'W', 'display lookup must not alter the live code');
// Use the real catalog and engine names from a live mission. Grants also include
// attack/support stratagems, so the granted flag must not determine HUD color.
const catalogStart = html.indexOf("const defaultStratagemDB = [");
const catalogEnd = html.indexOf("let stratagemDB", catalogStart);
const catalog = vm.runInNewContext(html.slice(catalogStart, catalogEnd) + "\ndefaultStratagemDB;");
const hiddenMissions = [
    ["Seismic Probe", "WWADSS", "mis_seismic_probe"],
    ["Tectonic Drill", "WSWSWS", "mis_drill"],
    ["Tactical Video Camera", "DSSWAAW", "mis_video_camera"],
    ["SSSD Delivery", "SSSSSWW", "mis_updd"],
    ["SSSD Delivery", "SSSWW", "mis_updd"],
    ["Prospecting Drill", "SSADSS", "mis_drill"],
    ["Portable Comms Relay", "WWSSAAS", "mis_cargo"],
    ["Hive Breaker Drill", "AWSDSS", "mis_drill"],
    ["Dark Fluid Vessel", "WADSWW", "mis_dark_fluid_vessel"],
    ["Aquifer Drill", "AAAWSDSS", "mis_drill"],
    ["Activate E-711 Extraction Drill", "SSAASS", "mis_drill"],
    ["Orbital Illumination Flare", "DDAA", "mis_illumination_flare"]
];
for (const [english, code, texture] of hiddenMissions) {
    const snapshot = api.parse(wrap(["G\t987\tOpaqueEngineName\t" + code]));
    for (const publicCatalog of [catalog, []]) {
        const [{strat}] = api.slots(snapshot.entries, publicCatalog, []);
        assert.equal(strat.name.en, english);
        assert.equal(strat.hudIcon, texture);
        assert.equal(strat.grp, "mission");
        assert.equal(strat.seq.join(""), code);
        assert.ok(fs.existsSync(new URL("../ui/" + strat.icon, import.meta.url)));
        assert.ok(!catalog.some(row => row.id === strat.catalogId), "recognition-only item leaked into manual catalog");
    }
}
assert.equal(api.slots([{type:"987", name:"OpaqueEngineName", code:"SSSSWW"}], catalog, [])[0].strat.hudIcon, "unknown");
const mission = api.parse(wrap([
    "G\t136\tReinforcementBeacon\tWSDAW", "G\t163\tSOSBeacon\tWSDW",
    "G\t36\tAmmoRack\tSSWD", "G\t142\tUploadDiscovery\tADWWW",
    "L\t44\tOrbitalGas\tDDSD", "G\t54\tEagleRearm\tWWAWD",
    "G\t80\tHellbomb\tSWASWDSW", "G\t81\tEagle_Airstrike\tWDSD"
]));
const manual = [
    {strat:{id:"mis_reinforce"},locked:true,hotkey:"F1"},
    {strat:{id:"mis_resupply"},locked:true,hotkey:"F2"},
    {strat:{id:"orb_gas"},locked:true,hotkey:"F3"},
    {strat:{id:"mis_sos"},locked:true,hotkey:"F4"},
    {strat:null,hotkey:"F5"}
];
const before = JSON.stringify(manual);
const ordered = api.slots(mission.entries, catalog, manual);
const visible = ordered.filter(slot => slot.strat);
assert.deepEqual(Array.from(visible, slot => slot.strat.catalogId), [
    "mis_updd", "mis_hellbomb", "mis_resupply", "mis_reinforce", "mis_eagleresupply", "orb_gas", "eagle_airstrike"
]);
assert.deepEqual(Array.from(visible, slot => slot.hotkey), ["F5", null, "F2", "F1", null, "F3", null]);
assert.equal(ordered.find(slot => slot.manualIndex === 3).strat, null, "a pinned SOS slot cannot acquire another item");
assert.equal(JSON.stringify(manual), before, "display sorting must not rewrite saved loadouts or shortcut slots");
assert.equal(api.slots([{type:"163",name:"SOSBeacon",code:"WSDW"}], [], []).length, 0, "exclude SOS even without the catalog");
assert.equal(api.slots([{type:"163",name:"求救",code:"WSDW"}], catalog, []).length, 0, "exclude catalog aliases too");
assert.equal(api.slots([{type:"9",name:"Other",code:""}], [], []).length, 1, "keep unknown non-SOS entries");
const tailOnly = api.slots(mission.entries.filter(entry => ["136","36","54","44"].includes(entry.type)), catalog, []);
assert.deepEqual(Array.from(tailOnly, slot => slot.strat.catalogId), ["mis_resupply","mis_reinforce","mis_eagleresupply","orb_gas"]);

context.gameSettings.mdl3Sync = true;
context.mdl3State = mission;
context.stratagemDB = catalog;
context.activeLoadout = manual;
const native = context.buildNativeShortcutConfig().macros;
assert.deepEqual(Array.from(native, m => [m.hotkey,m.overlayIndex]), [["F5",0],["F2",2],["F1",3],["F3",5]]);
for (const macro of native) {
    assert.equal(macro.hotkey, visible[macro.overlayIndex].hotkey, "native execution and HUD highlight refer to the same sorted item");
}
// Rendered binding controls must edit the original manual slot, not its new HUD index.
const rendered = [];
const hudUpdates = [];
let settingsOpen = false;
context.currentLang = "en";
context.bindingTarget = null;
context.i18n = {en:{}};
context.escapeHtml = String;
context.safeImageSource = String;
context.formatDisplayKey = String;
context.mdl3StatusText = () => "active";
context.arrowSVGMap = {};
context.document = {
    getElementById: id => ({dataset:{},classList:{contains: () => id === 'settings-modal' && settingsOpen},appendChild: row => {
        assert.equal(id, 'mdl3-binding-rows');
        rendered.push(row);
    }}),
    createElement: () => ({dataset:{}})
};
const renderStart = html.indexOf("function renderMainList(");
vm.runInContext(html.slice(renderStart, html.indexOf("window.openLibrary", renderStart)), context);
context.observeLoadoutRows = () => {};
context.window.electronAPI = {updateOverlay: slots => hudUpdates.push(slots), updateSelection(){}};
context.overlaySelectedIndex = 0;
context.renderMainList({syncOverlay:true});
assert.equal(rendered.length, 0, 'the mini runtime does not build loadout rows');
assert.equal(hudUpdates[0].filter(slot => slot.strat).length, visible.length, 'the mini window still feeds the game HUD');
settingsOpen = true;
context.renderMainList();
assert.ok(rendered[0].innerHTML.includes("startMacroBind(4, event)"), "first yellow item edits its existing slot 4");
assert.ok(rendered[2].innerHTML.includes("startMacroBind(1, event)"), "resupply edits its pinned slot 1");
assert.ok(rendered[3].innerHTML.includes("clearMacroBind(0, event)"), "reinforce clears its pinned slot 0");
assert.ok(!rendered[1].innerHTML.includes("startMacroBind"), "unbound appended grants do not overwrite a manual shortcut");
console.log("MDL3: live bindings, SOS exclusion, mission-first ordering, fixed mission tail, sorted shortcut indices, normal codes, unknown gear and restoration passed.");

const rich = rows => wrap(rows).replace("HD2LOADOUT1","HD2LOADOUT3");
// A campaign-granted Buzzard strike still uses an attack icon, including
// when the Hub supplies an internal name without a known sequence or vice versa.
for (const [type, name, code, id] of [
    [46, "BomberCarpetNapalm", "WAADSS", "buzzard_napalm"],
    [156, "BomberNuke", "WASSWW", "buzzard_mini_nuke"],
]) {
    const entry = api.parse(rich([["G",type,name,code,"ready",0].join("\t")])).entries[0];
    assert.equal(catalog.find(s => s.id === id).seq.join(""), code);
    for (const sample of [entry, {...entry, code:""}, {...entry, name:""}]) {
        const {strat} = api.slots([sample], catalog, [])[0];
        assert.equal(strat.hudIcon, id);
        assert.equal(strat.seq.join(""), sample.code);
        assert.notEqual(strat.grp, "mission");
    }
}
// Data Hub 0.7.5 uses internal names for the Desert Legionnaires stratagems.
{
    const live = api.parse(rich([
        "L\t64\tCarryableBombSting\tSDWSS\tready\t0",
        "L\t144\tPiercer_Rifle_Sting\tSWADSW\tready\t0"
    ]));
    for (const entry of live.entries) {
        const id = entry.type === "64" ? "wpn_stone_burner" : "wpn_shield_piercer";
        const item = catalog.find(s => s.id === id);
        assert.equal(item.seq.join(""), entry.code);
        assert.equal(api.slots([entry], catalog, [])[0].strat.hudIcon, id);
        assert.equal(api.slots([{...entry, name:""}], catalog, [])[0].strat.hudIcon, id);
    }
}
context.mdl3State = api.parse(rich([
    "L\t1\tA\tW\tready\t1", "L\t2\tB\tS\tunavailable\t0", "L\t3\tC\tD\tcooldown\t0",
    "L\t4\tD\tA\tready\t0", "L\t5\tE\tW\tready\t0"
]));
context.activeLoadout = Array.from({length:5},(_,i)=>({hotkey:"F"+(i+1)}));
assert.deepEqual(Array.from(context.buildNativeShortcutConfig().macros,m=>[m.hotkey,m.overlayIndex]),[["F1",-1],["F4",2],["F5",3]]);
const list = context.visibleHudSlots();
assert.deepEqual(Array.from(list,s=>s.strat.liveType),[2,3,4,5]);
assert.equal(api.nextSelectable(list,0,1),2);
assert.equal(api.nextSelectable(list,1,-1),3);
assert.equal(api.nextSelectable(list.slice(0,2),0,1),-1);
for (const bad of ["ready\t2","waiting\t0","cooldown","ready\t0\t0"]) {
    assert.equal(api.parse(rich(["L\t1\tA\tW\t"+bad])).status,"invalid");
}

context.isOverlayVisible = true;
Object.assign(context.gameSettings, {wheelMode:true, radialHotkey:"F9", ovUp:"WheelUp", ovDown:"WheelDown", ovExec:"MouseMiddle"});
const radial = context.buildNativeShortcutConfig();
assert.equal(radial.radialHotkey,"F9");
assert.equal(radial.radialLockCamera,false);
context.gameSettings.radialLockCamera=true;
assert.equal(context.buildNativeShortcutConfig().radialLockCamera,true);
assert.deepEqual(Array.from(radial.radialSlots,s=>s.liveType),[4,5]);
assert.deepEqual([radial.overlayUp, radial.overlayDown, radial.overlayExec],[null,null,null]);
context.gameSettings.wheelMode = false;
assert.equal(context.buildNativeShortcutConfig().overlayExec,"MouseMiddle");

// Reuse exactly one new mapping per sync, plus the old view for selection.
// The same live type can be rebound between two successive IPC responses.
settingsOpen=false;
vm.runInContext([implementation("clampOverlaySelection","getSlotFullMessage"),
    implementation("refreshMdl3View","mdl3StatusText"),
    implementation("syncGlobalInputFilter","escapeHtml")].join("\n"), context);
Object.assign(context, {mdl3Generation:0, globalInputFilterDrain:null, pendingGlobalInputFilter:null,
    applyShortcutPause:()=>{},overlaySelectedIndex:2});
let builds=0, lastConfig, selected, incoming;
context.window.hd2Mdl3={...api, slots(...args){ builds++; return api.slots(...args); }};
Object.assign(context.window.electronAPI,{
    waitMdl3Loadout: async previous => {
        if(previous!==null) context.mdl3Generation++;
        return incoming;
    },
    setGlobalInputFilter: async config => { lastConfig=config; },
    updateSelection: index => { selected=index; }
});
for(const wheel of [true,false]){
    context.gameSettings.wheelMode=wheel;
    const key=wheel?"F11":"F12";
    context.activeLoadout[3].hotkey=key;
    incoming=rich(["L\t1\tA\tW\tready\t1","L\t2\tB\tS\tunavailable\t0","L\t3\tC\tD\tcooldown\t0",
        "L\t4\tD\tA\tready\t0","L\t5\tE\tW\tready\t0"]);
    builds=0;
    await context.startMdl3Sync();
    await context.globalInputFilterDrain;
    assert.equal(builds,2);
    assert.equal(selected,2);
    assert.equal(hudUpdates.at(-1)[selected].hotkey,key);
    assert.equal(lastConfig.macros.find(m=>m.overlayIndex===selected).hotkey,key);
    assert.deepEqual(Array.from(lastConfig.radialSlots,s=>s.liveType),wheel?[4,5]:[]);
}
incoming="";
await context.startMdl3Sync();
await context.globalInputFilterDrain;
assert.equal(lastConfig.macros.length,0);
assert.equal(hudUpdates.at(-1).length,0);
assert.equal(selected,-1);
