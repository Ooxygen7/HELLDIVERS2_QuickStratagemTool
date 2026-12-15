(() => {
    // A snapshot is a complete list. Never execute a prefix of an unrecognized code.
    function parse(raw) {
        const empty = status => ({ status, entries: [] });
        if (!raw) return empty("offline");
        const lines = raw.split("\n");
        const rich = lines[0] === "HD2LOADOUT3";
        if ((!rich && lines[0] !== "HD2LOADOUT1") || lines.pop() !== "" || lines.pop() !== "END") return empty("invalid");
        const status = lines[1];
        if (["offline", "waiting", "idle"].includes(status) && lines.length === 2) return empty(status);
        if (status !== "active" || lines.length > 258) return empty("invalid");
        const entries = [], seen = new Set();
        for (const line of lines.slice(2)) {
            const fields = line.split("\t");
            const [group, type, name, code] = fields;
            if (fields.length !== (rich ? 6 : 4) || !["G", "L"].includes(group) || !/^[1-9]\d{0,8}$/.test(type)
                || seen.has(type) || name.length > 192 || /[\x00-\x1f\x7f]/.test(name)
                || (rich && (!["ready","cooldown","unavailable","unknown"].includes(fields[4]) || !["0","1"].includes(fields[5])))
                || !/^[WASD]{0,32}$/.test(code)) return empty("invalid");
            seen.add(type);
            entries.push({ type, name, code, granted: group === "G",
                ...(rich && {availability:fields[4], hidden:fields[5] === "1"}) });
        }
        return { status, entries: entries.sort((a, b) => Number(a.granted) - Number(b.granted)) };
    }

    const normalizeName = value => String(value || "").toLowerCase().replace(/[\s_\-"'“”’./]+/g, "");
    // Mission Stratagems on helldivers.wiki.gg/wiki/Stratagems. These entries
    // are only used by Data Hub and the texture pack, outside the manual/OCR catalog.
    const drill = "Drill_Stratagem_Icon_Background.svg";
    const missionCatalog = [
        {id:"mis_seismic_probe", en:"Seismic Probe", codes:["WWADSS"], icon:"Seismic_Probe_Stratagem_Icon_Background.svg"},
        {id:"mis_tectonic_drill", en:"Tectonic Drill", codes:["WSWSWS"], icon:drill, hudIcon:"mis_drill"},
        {id:"mis_video_camera", en:"Tactical Video Camera", codes:["DSSWAAW"], icon:"Tactical_Video_Camera_Stratagem_Icon_Background.svg"},
        {id:"mis_sssd_delivery", en:"SSSD Delivery", codes:["SSSSSWW","SSSWW"], icon:"Start_Upload_Stratagem_Icon.svg", hudIcon:"mis_updd"},
        {id:"mis_prospecting_drill", en:"Prospecting Drill", codes:["SSADSS"], icon:drill, hudIcon:"mis_drill"},
        {id:"mis_comms_relay", en:"Portable Comms Relay", codes:["WWSSAAS"], icon:"Cargo_Container_Stratagem_Icon.svg", hudIcon:"mis_cargo"},
        {id:"mis_hive_breaker_drill", en:"Hive Breaker Drill", codes:["AWSDSS"], icon:drill, hudIcon:"mis_drill"},
        {id:"mis_dark_fluid_vessel", en:"Dark Fluid Vessel", codes:["WADSWW"], icon:"Dark_Fluid_Vessel_Stratagem_Icon_Background.svg"},
        {id:"mis_aquifer_drill", en:"Aquifer Drill", codes:["AAAWSDSS"], icon:drill, hudIcon:"mis_drill"},
        {id:"mis_e711_drill", en:"Activate E-711 Extraction Drill", codes:["SSAASS"], icon:drill, hudIcon:"mis_drill"},
        {id:"mis_illumination_flare", en:"Orbital Illumination Flare", codes:["DDAA"], icon:"Orbital_Illumination_Flare_Stratagem_Icon_Background.svg"}
    ].map(({en, ...item}) => ({...item, grp:"mission", name:{en, zh:({
        mis_seismic_probe:"地震探针", mis_tectonic_drill:"地壳钻机", mis_video_camera:"战术摄像机",
        mis_sssd_delivery:"SSSD 运送", mis_prospecting_drill:"勘探钻机", mis_comms_relay:"便携通信中继器",
        mis_hive_breaker_drill:"破巢钻机", mis_dark_fluid_vessel:"暗流体容器", mis_aquifer_drill:"含水层钻机",
        mis_e711_drill:"启动 E-711 开采钻机", mis_illumination_flare:"轨道照明弹"
    })[item.id]}}));
    const missionByCode = new Map(missionCatalog.flatMap(item => item.codes.map(code => [code, item])));
    const missionByName = new Map(missionCatalog.map(item => [normalizeName(item.name.en), item]));
    // Engine identities remain available even before a catalog update arrives.
    const missionIds = new Map([
        ["sosbeacon", "mis_sos"], ["reinforcementbeacon", "mis_reinforce"],
        ["ammorack", "mis_resupply"], ["eaglerearm", "mis_eagleresupply"]
    ]);
    const missionTail = new Map([["mis_resupply", 1], ["mis_reinforce", 2], ["mis_eagleresupply", 3]]);
    const missionId = item => missionIds.get(normalizeName(item?.sourceName)) || item?.catalogId;
    function displayRank(slot) {
        const id = missionId(slot.strat);
        return missionTail.get(id) ?? (slot.strat?.grp === "mission" ? 0 : 4);
    }

    function slots(entries, catalog, manual) {
        const items = entries.map(entry => {
            const name = normalizeName(entry.name);
            const byName = name && catalog.filter(s => s &&
                [s.id, s.name?.en, s.name?.zh, ...(Array.isArray(s.aliases) ? s.aliases : [])].some(n => normalizeName(n) === name));
            const byCode = entry.code && catalog.filter(s => Array.isArray(s?.seq) && s.seq.join("") === entry.code);
            // Data Hub uses engine names. A unique complete code also identifies
            // the local display entry; ambiguous codes must never guess an icon.
            const known = byName?.length === 1 ? byName[0] : (byCode?.length === 1 ? byCode[0] : null);
            const match = missionByCode.get(entry.code) || known || missionByName.get(name);
            const icon = match?.icon;
            const fallback = entry.name || ("#" + entry.type);
            return {
                id: "mdl3:" + entry.type, catalogId: match?.id, hudIcon: match?.hudIcon || match?.id?.toLowerCase() || "unknown", icon: icon || "Locations_Icon.svg",
                name: match?.name || { zh: fallback, en: fallback }, sourceName: fallback,
                ...(entry.availability && {liveType:Number(entry.type), hidden:entry.hidden, availability:entry.availability}),
                seq: Array.from(entry.code), granted: entry.granted, grp: match?.grp
            };
        }).filter(item => missionId(item) !== "mis_sos");
        const result = manual.map((slot, manualIndex) => ({ strat: null, hotkey: slot?.hotkey || null, locked: !!slot?.locked, manualIndex }));
        // A pinned shortcut never acquires an unrelated stratagem when the game loadout changes.
        manual.forEach((slot, index) => {
            if (!slot?.locked || !slot.strat) return;
            const at = items.findIndex(item => item.catalogId === slot.strat.id);
            if (at >= 0) result[index].strat = items.splice(at, 1)[0];
        });
        for (const slot of result) {
            if (!slot.locked && items.length) slot.strat = items.shift();
        }
        for (const strat of items) result.push({ strat, hotkey: null, locked: false, manualIndex: null });
        // Sort whole slots after binding so shortcuts follow their stratagems.
        // A granted attack/support stratagem is not automatically a yellow mission item.
        return result.sort((a, b) => displayRank(a) - displayRank(b));
    }
    function canSelect(slot) {
        return !!slot?.strat?.seq?.length && !slot.strat.hidden &&
            !["cooldown", "unavailable"].includes(slot.strat.availability);
    }
    function nextSelectable(items, from, step) {
        for (let n = 0; n < items.length; n++) {
            const index = ((from + n * step) % items.length + items.length) % items.length;
            if (canSelect(items[index])) return index;
        }
        return -1;
    }
    window.hd2Mdl3 = Object.freeze({ parse, slots, missionCatalog, canSelect, nextSelectable });
})();
