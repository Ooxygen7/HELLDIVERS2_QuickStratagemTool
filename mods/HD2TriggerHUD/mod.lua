-- HD2-Addon: mods/hd2trigger/hud
-- Display and Data Hub export only. Keyboard input stays in the Windows trigger.
local mod = {name = "战备触发器 HUD / HD2 Trigger HUD", version = "1.1.2", author = "HD2 Trigger"}
local data_dir = "__HD2_TRIGGER_DATA_DIR__"
local directions = {up = "W", down = "S", left = "A", right = "D"}
local path, canvas, frame, session, revision, last, last_draw
local age, poll, elapsed, heartbeat, last_error = 4, 0, 0, 0, false
local alive = false
-- Replaced by build-mdl3-mod.mjs from the bundled catalog, including unknown.
local ICONS = {unknown = true}
local cfg = {layout=2, gap=12, opacity=100, x=100, y=30, size=64}
local settings_ready, settings_elapsed, settings_attempts = false, 3, 0
local clock, layout_revision = 0, 0
local bound_options = {}

local function options_api()
    local mdl = rawget(_G, "MDL3") or {}
    for _, api in pairs({rawget(_G, "ModOptionsMenu"), mdl.mod_options_menu, mdl.mod_options}) do
        if type(api) == "table" and tonumber(api.api) == 1
            and type(api.register_option) == "function" and type(api.on_change) == "function" then return api end
    end
end

local function register_settings()
    local api = options_api()
    if not api then return false end
    local specs = {
        {key="layout", type="choice", label="排列方向 / Layout", choices={"横排 / Horizontal", "竖排 / Vertical"}, min=1, max=2},
        {key="gap", type="slider", label="图标间距 / Spacing", min=0, max=64, step=1},
        {key="opacity", type="slider", label="透明度 / Opacity (%)", min=5, max=100, step=1},
        {key="x", type="slider", label="水平位置 / Horizontal position (%)", min=0, max=100, step=1},
        {key="y", type="slider", label="垂直位置 / Vertical position (%)", min=0, max=100, step=1},
        {key="size", type="slider", label="图标大小 / Icon size", min=32, max=128, step=1}
    }
    local all_ok = true
    for _, option in ipairs(specs) do
        local key, low, high = option.key, option.min, option.max
        local id = "hd2trigger.hud." .. key
        if not bound_options[id] then
            local spec = {type=option.type, mod=mod.name, mod_id="hd2trigger.hud", label=option.label,
                default=cfg[key], min=low, max=high, step=option.step, choices=option.choices}
            local ok, accepted = pcall(api.register_option, id, spec)
            if ok and accepted == true then
                local function apply(raw)
                    local value = tonumber(raw)
                    if not value or value ~= value or value == math.huge or value == -math.huge then return end
                    value = math.floor(math.max(low, math.min(high, value)) + 0.5)
                    if cfg[key] ~= value then cfg[key] = value; layout_revision = layout_revision + 1 end
                end
                local registered, result = pcall(api.on_change, id, apply)
                if registered and result ~= false then
                    bound_options[id] = true
                    if type(api.get) == "function" then
                        local got, value = pcall(api.get, id)
                        if got then apply(value) end
                    end
                else all_ok = false end
            else all_ok = false end
        end
    end
    return all_ok
end

local function collect()
    local hub = rawget(_G, "HD2Data")
    if not hub or not hub.ready() then return "waiting" end
    local mission = hub.mission()
    if not mission or not mission.in_mission then return "idle" end
    local players, catalog = hub.stratagems(), hub.stratagem_catalog()
    if type(players) ~= "table" or type(catalog) ~= "table" then return "waiting" end
    local mine
    for _, player in ipairs(players) do
        if player.is_local == true then mine = player.stratagems break end
    end
    if type(mine) ~= "table" or #mine > 256 then return "waiting" end
    local lines, seen = {"active"}, {}
    for _, item in ipairs(mine) do
        local key = item.type
        if type(key) == "number" and key > 0 and key < 1000000000 and key == math.floor(key) and not seen[key] then
            seen[key] = true
            local entry = catalog[key]
            local code = entry and entry.code
            local seq = {}
            if type(code) == "table" and #code > 0 and #code <= 32 then
                for i=1,#code do
                    local direction = directions[code[i]]
                    if not direction then seq = {} break end
                    seq[i] = direction
                end
            end
            local name = (entry and entry.name) or item.name
            if type(name) ~= "string" or #name > 192 then name = "" end
            name = name:gsub("%c", " ")
            lines[#lines+1] = table.concat({item.granted and "G" or "L", tostring(key), name, table.concat(seq)}, "\t")
        end
    end
    return table.concat(lines, "\n")
end

local function publish(value)
    if not path or not session then return false end
    local tmp = path .. ".tmp"
    local f = io.open(tmp, "wb")
    if not f then return false end
    local written = f:write("HD2LOADOUT2\t", session, "\n", value, "\nEND\n")
    local closed = f:close()
    if not written or not closed then return false end
    if os.rename(tmp, path) then return true end
    os.remove(path)
    return os.rename(tmp, path) ~= nil
end

local function export(ctx, offline)
    local value = "offline"
    if not offline then
        local ok, result = pcall(collect)
        value = ok and result or "waiting"
    end
    if value == last and heartbeat < 1.5 then return end
    local success, saved = pcall(publish, value)
    if success and saved then
        last, heartbeat, last_error = value, 0, false
    elseif not last_error then
        last_error = true
        if ctx and ctx.log then ctx.log("无法写入触发器数据目录，请先打开 Windows 触发器。") end
    end
end

local function number(value, low, high)
    local n = tonumber(value)
    if not n or n ~= n or n < low or n > high then return nil end
    return n
end

local function read_frame()
    local f = io.open(data_dir .. "/mdl3-hud.txt", "rb")
    if not f then return nil end
    local raw = f:read(65537)
    f:close()
    if not raw or #raw > 65536 or raw:sub(-5) ~= "\nEND\n" then return nil end
    local version, token, rev, body = raw:match("^HD2HUD([23])\t(%d+%-%d+)\t(%d+)\n(.*)\nEND\n$")
    if not token or #token > 80 or #rev > 20 then return nil end
    local settings, rows = body:match("^([^\n]+)\n?(.*)$")
    if not settings then return nil end
    local active, visible, selected, flash, remaining, duration
    if version == "3" then
        active, visible, selected, flash, remaining, duration = settings:match("^([01])\t([01])\t(%d+)\t(%-?%d+)\t(%d+)\t(%d+)$")
        remaining, duration = number(remaining, 0, 10000), number(duration, 0, 10000)
        if not remaining or not duration or remaining > duration then return nil end
        if flash == "-1" then
            if remaining ~= 0 or duration ~= 0 then return nil end
        elseif duration < 100 or remaining < 1 then return nil end
    else
        -- Older clients can still display icons and selection, without timed coverage.
        active, visible, selected, flash = settings:match("^([01])\t([01])\t(%d+)\t(%-?%d+)$")
        remaining, duration = 0, 0
    end
    selected, flash = number(selected, 0, 255), number(flash, -1, 255)
    if not selected or not flash then return nil end
    local items = {}
    for row in rows:gmatch("[^\n]+") do
        local key = row:match("^I\t([a-z0-9_]+)$")
        if not key or #key > 64 or #items >= 256 then return nil end
        items[#items+1] = ICONS[key] and key or "unknown"
    end
    return {token=token, rev=rev, active=active == "1", visible=visible == "1", selected=selected+1,
        flash=flash+1, remaining=remaining, duration=duration, items=items, body=body}
end

local function gui_api()
    local mdl = rawget(_G, "MDL3") or rawget(_G, "MDL")
    local gui = mdl and mdl.gui
    if gui and gui.api >= 1 then return gui end
end

local function draw()
    if not alive or not frame or not frame.visible or #frame.items == 0 then
        if canvas then canvas:show(false) end
        last_draw = nil
        return
    end
    if not canvas then
        local gui = gui_api()
        if not gui then return end
        -- Images animate on the highest layer to avoid rebuilding other HUDs.
        canvas = gui.canvas({layer=99, units="reference"})
        if not canvas then return end
    end
    local screen = canvas:screen()
    if not number(screen.w, 100, 20000) or not number(screen.h, 100, 20000) then return end
    local remaining = math.max(0, frame.remaining - (clock-frame.received)*1000)
    local animating = frame.flash >= 1 and frame.flash <= #frame.items and remaining > 0
    local progress = animating and remaining/frame.duration or 0
    local key = frame.body .. ":" .. screen.w .. ":" .. screen.h .. ":" .. layout_revision .. ":" .. tostring(animating)
    canvas:show(true)
    if last_draw == key and not animating then return end
    local size, gap, margin = cfg.size, cfg.gap, 12 + cfg.size * 0.1
    local horizontal = cfg.layout == 1
    local available = (horizontal and screen.w or screen.h) - margin*2
    local capacity = math.max(1, math.floor((available+gap)/(size+gap)))
    local count = math.min(capacity, #frame.items)
    local focus = animating and frame.flash or math.min(frame.selected, #frame.items)
    local first = math.max(1, math.min(focus-math.floor(count/2), #frame.items-count+1))
    local length = count*size + (count-1)*gap
    local width, height = horizontal and length or size, horizontal and size or length
    local x = margin + math.max(0, screen.w-width-margin*2)*cfg.x/100
    local y = margin + math.max(0, screen.h-height-margin*2)*cfg.y/100
    canvas:begin()
    for i=first,first+count-1 do
        local selected, running = i == frame.selected, animating and i == frame.flash
        local scale = selected and 1.06 or 1
        local alpha = ((running or selected) and 1 or 0.68)*255*cfg.opacity/100
        local offset = (size*scale-size)/2
        local left = x + (horizontal and (i-first)*(size+gap) or 0) - offset
        local top = y + (horizontal and 0 or (i-first)*(size+gap)) - offset
        if selected then
            -- A fixed white ring remains readable throughout execution.
            -- Draw it at runtime so uploaded artwork and its alpha stay untouched.
            local ring = size*1.22
            local fx, fy = left + size*scale/2 - ring/2, top + size*scale/2 - ring/2
            local opacity = cfg.opacity/100
            canvas:frame(fx-3, fy-3, ring+6, ring+6, 8, {255,255,255,25*opacity})
            canvas:frame(fx-1, fy-1, ring+2, ring+2, 5, {255,255,255,80*opacity})
            canvas:frame(fx, fy, ring, ring, 3, {255,255,255,255*opacity})
        end
        canvas:image("mods/hd2trigger/hud/img/" .. frame.items[i], left, top, size*scale, size*scale,
            {color={255,255,255,alpha}})
        if running then
            -- Clear from top to bottom; keep the bottom edge anchored to the icon.
            local cover = size*scale*progress
            canvas:rect(left, top+size*scale*(1-progress), size*scale, cover, {255,255,255,210*cfg.opacity/100})
        end
    end
    canvas:finish()
    last_draw = key
end

function mod.on_enable()
    if data_dir == "__HD2_" .. "TRIGGER_DATA_DIR__" then
        local roaming = os and os.getenv and os.getenv("APPDATA")
        if not roaming then return end
        data_dir = roaming .. "/com.hd2.trigger.rust"
    end
    path = data_dir .. "/mdl3-loadout.txt"
    frame, session, revision, last, last_draw = nil,nil,nil,nil,nil
    age, poll, elapsed, heartbeat, alive, last_error = 4,0,0,0,false,false
end

function mod.on_update(ctx, dt)
    local delta = tonumber(dt) or 0
    if delta ~= delta or delta == math.huge or delta == -math.huge then delta = 0 end
    delta = math.max(0, math.min(delta, 10))
    clock, settings_elapsed = clock+delta, settings_elapsed+delta
    if not settings_ready and settings_attempts < 40 and settings_elapsed >= 3 then
        settings_elapsed, settings_attempts = 0, settings_attempts+1
        local ok, ready = pcall(register_settings)
        settings_ready = ok and ready
    end
    if not path then return end
    age, poll, elapsed, heartbeat = age+delta, poll+delta, elapsed+delta, heartbeat+delta
    if poll < (alive and 0.05 or 0.5) then return end
    poll = 0
    local ok, next_frame = pcall(read_frame)
    if ok and next_frame then
        -- Re-reading an unchanged file must not restart the execution countdown.
        next_frame.received = frame and frame.token == next_frame.token and frame.rev == next_frame.rev
            and frame.received or clock
        if next_frame.token ~= session then
            -- Observe a heartbeat before trusting a file left by a terminated trigger.
            session, revision, age, last = next_frame.token, next_frame.rev, 4, nil
        elseif next_frame.rev ~= revision then
            revision, age = next_frame.rev, 0
        end
        frame = next_frame
    end
    local was_alive = alive
    alive = frame ~= nil and frame.active and age < 3
    if was_alive and not alive then export(ctx,true) end
    if alive and (elapsed >= 0.5 or not was_alive) then elapsed = 0; export(ctx,false) end
    local drawn, err = pcall(draw)
    if not drawn then
        if canvas then pcall(function() canvas:destroy() end) end
        canvas, last_draw = nil,nil
        if ctx and ctx.log and not last_error then ctx.log("HD2 Trigger HUD: " .. tostring(err)); last_error = true end
    end
end

function mod.on_disable()
    pcall(publish,"offline")
    if canvas then pcall(function() canvas:destroy() end) end
    canvas, path, alive = nil,nil,false
end
return mod
