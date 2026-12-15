-- HD2-Addon: mods/hd2trigger/hud
-- Display and Data Hub export only. Keyboard input stays in the Windows trigger.
local mod = {name = "战备触发器 HUD / HD2 Trigger HUD", version = "1.3.3", author = "HD2 Trigger"}
local data_dir = "__HD2_TRIGGER_DATA_DIR__"
local directions = {up = "W", down = "S", left = "A", right = "D"}
local path, canvas, frame, session, revision, last, last_draw
local age, poll, elapsed, heartbeat, last_error = 4, 0, 0, 0, false
local alive = false
-- Replaced by build-mdl3-mod.mjs from the bundled catalog, including unknown.
local ICONS = {unknown = true}
local cfg = {layout=2, gap=12, wheel_sensitivity=100, opacity=100, x=100, y=30, size=64, mask=1, digits=1, digit_size=55, ready_flash=1}
-- The packer expands the mission catalog here, keeping shared textures independent.
local MISSIONS = {}
local mission_codes, mission_names = {}, {}
for _, m in ipairs(MISSIONS) do
    cfg[m.id] = 1
    for _, code in ipairs(m.codes) do mission_codes[code] = m.id end
    mission_names[m.en:lower():gsub("[^a-z0-9]","")] = m.id
end
local states, last_legacy = {}, nil
local COOLDOWN_SYNC = 20
local CLOCK_STEPS = 180
local atan2 = math.atan2 or math.atan -- Lua 5.3+ accepts both coordinates in atan.
local event_hub, use_events, mission_epoch = nil, {}, nil
local settings_ready, settings_elapsed, settings_attempts = false, 3, 0
local clock, layout_revision = 0, 0
local bound_options = {}
local published_gain
local function publish_gain()
    if not path or not session or not frame or not frame.wheel then return end
    local value=session.."\t"..cfg.wheel_sensitivity.."\n"
    if published_gain==value then return end
    local target=data_dir.."/mdl3-wheel-settings.txt"
    local temp=target..".tmp"
    local f=io.open(temp,"wb")
    if not f then return end
    local written=f:write(value)
    if not f:close() or not written then return end
    if not os.rename(temp,target) then os.remove(target); if not os.rename(temp,target) then return end end
    published_gain=value
end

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
        {key="wheel_sensitivity", type="slider", label="轮盘鼠标灵敏度 / Wheel sensitivity (%)", min=25, max=300, step=5},
        {key="gap", type="slider", label="图标间距 / Spacing", min=0, max=64, step=1},
        {key="opacity", type="slider", label="透明度 / Opacity (%)", min=5, max=100, step=1},
        {key="x", type="slider", label="水平位置 / Horizontal position (%)", min=0, max=100, step=1},
        {key="y", type="slider", label="垂直位置 / Vertical position (%)", min=0, max=100, step=1},
        {key="size", type="slider", label="图标大小 / Icon size", min=32, max=128, step=1},
        {key="mask", type="choice", label="冷却遮罩 / Cooldown mask", choices={"下降 / Draining","时钟 / Clock"}, min=1, max=2},
        {key="digits", type="choice", label="倒计时秒数 / Countdown seconds", choices={"关闭 / Off","开启 / On"}, min=1, max=2},
        {key="digit_size", type="slider", label="数字大小 / Number size (%)", min=25, max=90, step=1},
        {key="ready_flash", type="choice", label="就绪时闪亮边缘 / Flash when ready", choices={"关闭 / Off","开启 / On"}, min=1, max=2}
    }
    for _, m in ipairs(MISSIONS) do
        specs[#specs+1] = {key=m.id, type="choice", label=m.zh.." / "..m.en,
            choices={"显示 / Show","隐藏 / Hide"},min=1,max=2}
    end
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
                    if cfg[key] ~= value then
                        cfg[key] = value
                        if key=="wheel_sensitivity" then publish_gain()
                        else layout_revision = layout_revision + 1; elapsed = 1 end
                    end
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

local function seconds(v)
    return type(v) == "number" and v >= 0 and v <= 86400 and v or nil
end

local function stop_use_events()
    for _, sub in ipairs(use_events) do pcall(sub.unsubscribe, sub) end
    event_hub, use_events = nil, {}
end

local function watch_use_events(hub)
    if hub == event_hub then return end
    stop_use_events()
    if type(hub.on) ~= "function" then return end
    event_hub = hub
    local function on_use(event)
        -- Read the local player's snapshot on the next update, after the Hub callback.
        if not alive or not event.local_player then return end
        local state = states[event.stratagem]
        if state and state.kind == "ready" and state.timer then
            state.timer.reused = true
        end
        elapsed, poll = 1, 1
    end
    for _, name in ipairs({"stratagem_called", "stratagem_used"}) do
        local ok, sub = pcall(hub.on, name, on_use, {owner="mods/hd2trigger/hud", id=name})
        if ok and sub then use_events[#use_events+1] = sub end
    end
end

local function mask_fraction(timer)
    return timer.fraction * math.max(0, timer.ends-clock)/(timer.ends-timer.anchor)
end

local function live_state(item, previous)
    local left = seconds(item.cooldown_left)
    local state = "unknown"
    if item.unlimited == false and item.uses == 0 then state = "unavailable"
    elseif left and left > 0 then state = "cooldown"
    elseif item.ready == false then state = "unavailable"
    elseif item.ready == true then state = "ready" end
    local timer = previous and previous.timer
    if state == "cooldown" then
        local observed_end = clock + left
        if not timer or timer.reused then
            -- A new use starts full at the actual remaining time, including modifiers.
            -- Joining mid-cooldown needs the original duration to place the mask.
            local total = left
            if not previous or previous.kind ~= "ready" then
                local actual = seconds(item.last_cooldown)
                total = math.max(left, actual and actual > 0 and actual or seconds(item.cooldown_base) or 0)
            end
            timer = {anchor=clock, fraction=left/total, ends=observed_end, next_sync=clock+COOLDOWN_SYNC}
        elseif clock >= timer.next_sync then
            -- Only adjust at a checkpoint. Reject isolated outliers and cached values.
            if timer.observed_end and math.abs(observed_end-timer.observed_end) <= 1
                and (left ~= timer.last_left or clock-timer.changed_at <= 1)
                and math.abs(observed_end-timer.ends) > 1 then
                -- Keep the current angle at the checkpoint. Stretch or shorten
                -- only the time it takes to uncover the remaining pixels.
                timer.fraction, timer.anchor, timer.ends = mask_fraction(timer), clock, observed_end
            end
            timer.next_sync = clock+COOLDOWN_SYNC
        end
        if timer.last_left ~= left then timer.changed_at = clock end
        timer.observed_end, timer.last_left = observed_end, left
        return {kind=state, timer=timer}
    end
    if timer then
        timer.observed_end = nil
        -- Missing or premature zero samples cannot restart the mask. An early
        -- ready transition needs confirmation at a checkpoint; shortcuts stay live.
        if (item.ready ~= true and not (item.unlimited == false and item.uses == 0))
            or (state == "ready" and clock < timer.ends and (clock < timer.next_sync or previous.kind ~= "ready")) then
            return {kind=state, timer=timer}
        end
    end
    local flash_until
    if state == "ready" and previous and cfg.ready_flash == 2 and frame and frame.visible then
        flash_until = timer and clock + .55 or previous.flash_until
    end
    return {kind=state, flash_until=flash_until}
end

local function collect()
    local hub = rawget(_G, "HD2Data")
    if not hub or not hub.ready() then stop_use_events(); return "waiting" end
    watch_use_events(hub)
    local mission = hub.mission()
    if not mission or not mission.in_mission then return "idle" end
    if mission.epoch ~= mission_epoch then states, mission_epoch = {}, mission.epoch end
    local players, catalog = hub.stratagems(), hub.stratagem_catalog()
    if type(players) ~= "table" or type(catalog) ~= "table" then return "waiting" end
    local mine
    for _, player in ipairs(players) do
        if player.is_local == true then mine = player.stratagems break end
    end
    if type(mine) ~= "table" or #mine > 256 then return "waiting" end
    local lines, legacy, seen = {"active"}, {"active"}, {}
    for _, item in ipairs(mine) do
        local key = item.type
        if type(key) == "number" and key > 0 and key < 1000000000 and key == math.floor(key) and not seen[key] then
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
            local code_string = table.concat(seq)
            local mission_id = mission_codes[code_string] or mission_names[name:lower():gsub("[^a-z0-9]","")]
            local state = live_state(item, states[key])
            state.last_seen = clock
            state.hidden = mission_id and cfg[mission_id] == 2
            seen[key] = state
            local row = table.concat({item.granted and "G" or "L", tostring(key), name, code_string}, "\t")
            lines[#lines+1] = row.."\t"..state.kind.."\t"..(state.hidden and "1" or "0")
            legacy[#legacy+1] = row
        end
    end
    -- A partial snapshot can omit one row. Keep its timer through a short gap
    -- without advertising that row as available to the external trigger.
    for key, old in pairs(states) do
        if not seen[key] and old.timer and clock-old.last_seen <= 2 then seen[key] = old end
    end
    return table.concat(lines, "\n"), table.concat(legacy, "\n"), seen
end

local function publish(value, rich)
    if not path or not session then return false end
    local target = rich and data_dir.."/mdl3-loadout-v3.txt" or path
    local tmp = target .. ".tmp"
    local f = io.open(tmp, "wb")
    if not f then return false end
    local written = f:write(rich and "HD2LOADOUT3\t" or "HD2LOADOUT2\t", session, "\n", value, "\nEND\n")
    local closed = f:close()
    if not written or not closed then return false end
    if os.rename(tmp, target) then return true end
    os.remove(target)
    return os.rename(tmp, target) ~= nil
end

local function gui_api()
    local mdl = rawget(_G, "MDL3") or rawget(_G, "MDL")
    local gui = mdl and mdl.gui
    if gui and gui.api >= 1 then return gui end
end

-- The ready flag is also checked on key release. Rewriting the same token
-- in place keeps it readable throughout renewal, including during a long hold.
local leased_session
local function advertise_wheel(value)
    local lease = data_dir.."/mdl3-wheel-ready.txt"
    if not (alive and frame.wheel and frame.visible and value:sub(1,7)=="active\n" and gui_api()) then
        if leased_session then os.remove(lease); leased_session=nil end
        return
    end
    local f
    if leased_session==session then
        local ok,reader=pcall(io.open,lease,"r+b")
        if ok then f=reader end
    end
    if not f then f=io.open(lease,"wb") end
    if f then
        local written=f:write(session)
        if f:close() and written then leased_session=session end
    end
end

local function export(ctx, offline)
    local value, legacy, fresh = "offline", nil, nil
    if not offline then
        local ok, result, old, observed = pcall(collect)
        value = ok and result or "waiting"
        legacy, fresh = old, observed
    end
    if value ~= "waiting" then states = fresh or {} end
    legacy = legacy or value
    if value == last and legacy == last_legacy and heartbeat < 1.5 then return end
    advertise_wheel(value)
    local ok, saved = pcall(publish, value, true)
    local old_ok, old_saved = pcall(publish, legacy, false)
    if ok and saved and old_ok and old_saved then
        last, last_legacy, heartbeat, last_error = value, legacy, 0, false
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
    if frame and raw==frame.raw then return frame end
    local version, token, rev, body = raw:match("^HD2HUD([23456])\t(%d+%-%d+)\t(%d+)\n(.*)\nEND\n$")
    if not token or #token > 80 or #rev > 20 then return nil end
    local settings, rows = body:match("^([^\n]+)\n?(.*)$")
    if not settings then return nil end
    local active, visible, selected, flash, remaining, duration
    if version ~= "2" then
        active, visible, selected, flash, remaining, duration = settings:match("^([01])\t([01])\t(%-?%d+)\t(%-?%d+)\t(%d+)\t(%d+)$")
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
    local typed = version == "4" or version == "5" or version == "6"
    selected, flash = number(selected, typed and -1 or 0, 255), number(flash, -1, 255)
    if not selected or not flash then return nil end
    local items, types = {}, {}
    local wheel
    if version == "5" or version == "6" then
        local header,rest=rows:match("^([^\n]+)\n?(.*)$")
        if not header then return nil end
        local open,gesture,x,y=header:match("^R\t([01])\t(%d+)\t(%-?%d+)\t(%-?%d+)$")
        x,y=number(x,-4096,4096),number(y,-4096,4096)
        if not open or #gesture>20 or not x or not y then return nil end
        wheel={open=open=="1",gesture=gesture,x=x,y=y,stream=version=="6"};rows=rest
    end
    for row in rows:gmatch("[^\n]+") do
        local key, id
        if typed then
            key, id = row:match("^I\t([a-z0-9_]+)\t(%d+)$")
            id = number(id,1,999999999)
            if not id then return nil end
            types[#items+1] = id
        else key = row:match("^I\t([a-z0-9_]+)$") end
        if not key or #key > 64 or #items >= 256 then return nil end
        items[#items+1] = ICONS[key] and key or "unknown"
    end
    return {token=token, rev=rev, active=active == "1", visible=visible == "1", selected=selected+1,
        flash=flash+1, remaining=remaining, duration=duration, items=items, types=types, body=body,raw=raw,rows=rows,wheel=wheel}
end

local function countdown(x,y,size,left,opacity)
    local label = tostring(math.max(1,math.ceil(left)))
    local font = size*cfg.digit_size/100 * math.min(1,2/#label)
    local width = canvas:measure(label,font)
    if type(width) == "number" and width > size*.88 then font = font*(size*.88/width) end
    local opts = {size=font,align="center",valign="middle",color={0,0,0,205*opacity}}
    local cx,cy=x+size/2,y+size/2
    local edge=math.min(.8,math.max(.45,font*.023))
    canvas:text(label,cx-edge,cy,opts)
    canvas:text(label,cx+edge,cy,opts)
    canvas:text(label,cx,cy-edge,opts)
    canvas:text(label,cx,cy+edge,opts)
    opts.color = {255,255,255,255*opacity}
    canvas:text(label,cx,cy,opts)
end

local function draw_status(state,left,top,side)
    local timer = state and state.timer
    if timer and timer.ends > clock then
        local left_s = timer.ends-clock
        local fraction = mask_fraction(timer)
        local opacity = cfg.opacity/100
        local tint = {255,255,255,145*opacity}
        if fraction > 0 then
            if cfg.mask == 2 then
                local step = math.min(CLOCK_STEPS,math.ceil(fraction*CLOCK_STEPS))
                canvas:image("mods/hd2trigger/hud/img/clock_"..step,left,top,side,side,{color=tint})
            else canvas:rect(left,top+side*(1-fraction),side,side*fraction,tint) end
        end
        if cfg.digits == 2 then countdown(left,top,side,left_s,opacity) end
    end
    if cfg.ready_flash == 2 and state and state.flash_until and state.flash_until > clock then
        local strength = math.min(1,(state.flash_until-clock)/.55)
        canvas:frame(left-2,top-2,side+4,side+4,4,{255,255,255,255*strength*cfg.opacity/100})
    end
end

local wheel_ack, cursor_canvas, sectors_canvas
local cursor_x,cursor_y,cursor_alpha,sector_key,icon_key
local pointer_file, pointer_gesture
local function close_pointer()
    if pointer_file then pcall(pointer_file.close,pointer_file) end
    pointer_file,pointer_gesture=nil,nil
end
local function hide_wheel_layers()
    close_pointer()
    if cursor_x~=nil and cursor_canvas then cursor_canvas:show(false) end
    if sector_key and sectors_canvas then sectors_canvas:show(false) end
    cursor_x,cursor_y,cursor_alpha,sector_key,icon_key=nil,nil,nil,nil,nil
end

-- The pointer sample is independent of the 1 Hz inventory heartbeat. Validate
-- both ends of the fixed-width record before accepting an in-place file write.
local function prepare_reader(f)
    -- Disable stdio read-ahead before the first read. A buffered rewind can
    -- otherwise replay an earlier pointer even though Rust updated the file.
    return f.seek and f.setvbuf and f:setvbuf("no") and f:seek("set",0)==0
end
local function read_pointer(wheel)
    if pointer_file then
        local ok,pos=pcall(pointer_file.seek,pointer_file,"set",0)
        if pointer_gesture~=wheel.gesture or not ok or pos~=0 then close_pointer() end
    end
    local f=pointer_file
    if not f then
        f=io.open(data_dir.."/mdl3-wheel-pointer.txt","rb")
        if not f then return end
        local ok,reusable=pcall(prepare_reader,f)
        if ok and reusable then pointer_file,pointer_gesture=f,wheel.gesture end
    end
    local record=f:read(161)
    if not pointer_file then f:close() end
    if not record or #record>160 then close_pointer();return false end
    local token,gesture,seq,x,y,tail=record:match("^(%d+%-%d+)\t(%d+)\t(%x+)\t([+-]%d+)\t([+-]%d+)\t(%x+)\n$")
    if token~=frame.token or gesture~=wheel.gesture or not seq or #seq~=8 or seq~=tail then return end
    x,y=number(x,-4096,4096),number(y,-4096,4096)
    if not x or not y then return end
    wheel.x,wheel.y=x,y
    return true
end

local function draw_pointer(x,y,show,opacity)
    if not show then
        if cursor_x~=nil then cursor_canvas:show(false);cursor_x=nil end
        return
    end
    if x==cursor_x and y==cursor_y and opacity==cursor_alpha then return end
    cursor_canvas:show(true);cursor_canvas:begin()
    cursor_canvas:circle(x,y,4,{255,255,255,255*opacity},{segments=12})
    cursor_canvas:finish()
    cursor_x,cursor_y,cursor_alpha=x,y,opacity
end

local function draw_wheel(screen)
    local wheel,n=frame.wheel,#frame.items
    if not sectors_canvas then sectors_canvas=gui_api().canvas({layer=97,units="reference"}) end
    if not cursor_canvas then cursor_canvas=gui_api().canvas({layer=99,units="reference"}) end
    if not sectors_canvas or not cursor_canvas then return end
    if wheel.stream then read_pointer(wheel) else close_pointer() end
    local cx,cy=screen.w/2,screen.h/2
    local turn=math.pi*2/n
    local radius=math.sqrt(wheel.x^2+wheel.y^2)
    local focus=radius>=64 and radius<=232 and math.floor(atan2(wheel.x,-wheel.y)/turn+.5)%n+1
    local hovered=focus and states[frame.types[focus]]
    if not hovered or hovered.kind~="ready" then focus=0 end
    local opacity=cfg.opacity/100
    local slices=math.max(1,math.ceil(96/n))
    local side=math.min(60,2*148*math.sin(math.pi/math.max(2,n))*.80)
    local backdrop=table.concat({n,screen.w,screen.h,cfg.opacity,focus},":")
    if sector_key~=backdrop then
        sectors_canvas:show(true);sectors_canvas:begin()
        for i=1,n do
            local center=(i-1)*turn
            local shade=(i==focus) and 90 or (i%2==0 and 40 or 32)
            local tint={shade,shade,shade,232*opacity}
            local gap=n==1 and 0 or math.min(.006,turn*.03)
            local start=center-turn/2+gap
            local ax,ay=math.sin(start),-math.cos(start)
            for j=1,slices do
                local angle=start+(turn-2*gap)*j/slices
                local bx,by=math.sin(angle),-math.cos(angle)
                sectors_canvas:triangle(cx+64*ax,cy+64*ay,cx+232*ax,cy+232*ay,cx+232*bx,cy+232*by,tint)
                sectors_canvas:triangle(cx+64*ax,cy+64*ay,cx+232*bx,cy+232*by,cx+64*bx,cy+64*by,tint)
                ax,ay=bx,by
            end
        end
        sectors_canvas:finish();sector_key=backdrop
    end
    local parts={frame.rows,screen.w,screen.h,layout_revision,focus}
    for _,id in ipairs(frame.types) do
        local state=states[id]
        parts[#parts+1]=state and state.kind or "?"
        if state and state.timer and state.timer.ends>clock then
            local fraction=mask_fraction(state.timer)
            parts[#parts+1]=math.ceil(fraction*(cfg.mask==2 and CLOCK_STEPS or side))
            if cfg.digits==2 then parts[#parts+1]=math.ceil(state.timer.ends-clock) end
        end
        if cfg.ready_flash==2 and state and state.flash_until and state.flash_until>clock then
            parts[#parts+1]=math.ceil((state.flash_until-clock)*60)
        end
    end
    local icons=table.concat(parts,":")
    if icon_key~=icons then
        canvas:show(true);canvas:begin()
        for i,icon in ipairs(frame.items) do
            local state=states[frame.types[i]]
            local disabled=not state or state.kind~="ready"
            local center=(i-1)*turn
            local x,y=cx+148*math.sin(center)-side/2,cy-148*math.cos(center)-side/2
            canvas:image("mods/hd2trigger/hud/img/"..(disabled and "gray_" or "")..icon,x,y,side,side,
                {color={255,255,255,(disabled and 145 or 255)*opacity}})
            draw_status(state,x,y,side)
            if i==focus and not disabled then canvas:frame(x-3,y-3,side+6,side+6,2,{255,255,255,235*opacity}) end
        end
        canvas:finish();icon_key=icons
    end
    draw_pointer(cx+wheel.x,cy+wheel.y,radius<=240,opacity)
    local ack=frame.token.."\t"..wheel.gesture
    if ack~=wheel_ack then
        local f=io.open(data_dir.."/mdl3-wheel-shown.txt","wb")
        if f then f:write(ack); if f:close() then wheel_ack=ack end end
    end
    last_draw=nil
end

local function draw()
    if not alive or not frame or not frame.visible or #frame.items == 0 or (frame.wheel and not frame.wheel.open) then
        hide_wheel_layers()
        if canvas then canvas:show(false) end
        last_draw = nil
        return
    end
    if not canvas then
        local gui = gui_api()
        if not gui then return end
        -- Reserve the highest layer for the independently moving pointer.
        canvas = gui.canvas({layer=98, units="reference"})
        if not canvas then return end
    end
    local screen = canvas:screen()
    if not number(screen.w, 100, 20000) or not number(screen.h, 100, 20000) then return end
    if frame.wheel then draw_wheel(screen); return end
    hide_wheel_layers()
    local remaining = math.max(0, frame.remaining - (clock-frame.received)*1000)
    local animating = frame.flash >= 1 and frame.flash <= #frame.items and remaining > 0
    local progress = animating and remaining/frame.duration or 0
    local key = frame.body .. ":" .. screen.w .. ":" .. screen.h .. ":" .. layout_revision .. ":" .. tostring(animating)
    canvas:show(true)
    local size, gap, margin = cfg.size, cfg.gap, 12 + cfg.size * 0.1
    local horizontal = cfg.layout == 1
    local available = (horizontal and screen.w or screen.h) - margin*2
    local capacity = math.max(1, math.floor((available+gap)/(size+gap)))
    local count = math.min(capacity, #frame.items)
    local focus = animating and frame.flash or math.min(frame.selected, #frame.items)
    local first = math.max(1, math.min(focus-math.floor(count/2), #frame.items-count+1))
    local dynamic = animating
    for i=first,first+count-1 do
        local state = states[frame.types[i]]
        if state then
            key = key..":"..i..state.kind
            if state.timer then
                key = key..":disabled"
                if state.timer.ends > clock then
                    if cfg.mask == 2 then
                        key = key..":clock"..math.ceil(mask_fraction(state.timer)*CLOCK_STEPS)
                        if cfg.digits == 2 then key = key..":sec"..math.ceil(state.timer.ends-clock) end
                    else
                        dynamic = true
                    end
                end
            end
            dynamic = dynamic or (cfg.ready_flash == 2 and state.flash_until and state.flash_until > clock)
        end
    end
    if not dynamic and last_draw == key then return end
    local length = count*size + (count-1)*gap
    local width, height = horizontal and length or size, horizontal and size or length
    local x = margin + math.max(0, screen.w-width-margin*2)*cfg.x/100
    local y = margin + math.max(0, screen.h-height-margin*2)*cfg.y/100
    canvas:begin()
    for i=first,first+count-1 do
        local state = states[frame.types[i]]
        local disabled = state and (state.kind == "unavailable" or state.kind == "cooldown" or state.timer)
        local selected, running = i == frame.selected and not disabled, animating and i == frame.flash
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
        local side = size*scale
        local texture = (disabled and "gray_" or "")..frame.items[i]
        canvas:image("mods/hd2trigger/hud/img/" .. texture, left, top, side, side,
            {color={255,255,255,alpha}})
        draw_status(state,left,top,side)
        if running then
            -- Clear from top to bottom; keep the bottom edge anchored to the icon.
            local cover = size*scale*progress
            canvas:rect(left, top+size*scale*(1-progress), size*scale, cover, {255,255,255,210*cfg.opacity/100})
        end
    end
    canvas:finish()
    last_draw = not dynamic and key or nil
end

function mod.on_enable()
    if data_dir == "__HD2_" .. "TRIGGER_DATA_DIR__" then
        local roaming = os and os.getenv and os.getenv("APPDATA")
        if not roaming then return end
        data_dir = roaming .. "/com.hd2.trigger.rust"
    end
    path = data_dir .. "/mdl3-loadout.txt"
    frame, session, revision, last, last_draw = nil,nil,nil,nil,nil
    states, last_legacy = {}, nil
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
    local open=alive and frame.wheel and frame.wheel.open
    local interval=alive and .05 or .5
    local ok,next_frame
    if poll>=interval or (open and not frame.wheel.stream) then
        poll=poll%interval
        ok,next_frame=pcall(read_frame)
    elseif not open then return end
    if ok and next_frame then
        -- Re-reading an unchanged file must not restart the execution countdown.
        next_frame.received = frame and frame.token == next_frame.token and frame.rev == next_frame.rev
            and frame.received or clock
        if next_frame.token ~= session then
            -- Observe a heartbeat before trusting a file left by a terminated trigger.
            session, revision, age, last = next_frame.token, next_frame.rev, 4, nil
            states, last_legacy = {}, nil
            published_gain=nil
            hide_wheel_layers()
        elseif next_frame.rev ~= revision then
            revision, age = next_frame.rev, 0
        end
        if frame and frame.wheel and next_frame~=frame and next_frame.wheel and next_frame.wheel.stream
            and next_frame.token==frame.token and next_frame.wheel.gesture==frame.wheel.gesture then
            next_frame.wheel.x,next_frame.wheel.y=frame.wheel.x,frame.wheel.y
        end
        -- Toggling the HUD or its mode can leave both loadout files unchanged.
        -- Refresh capability now instead of waiting for the inventory heartbeat.
        if frame and ((not not frame.wheel) ~= (not not next_frame.wheel) or frame.visible ~= next_frame.visible) then
            elapsed,heartbeat=0.5,1.5
        end
        frame = next_frame
        publish_gain()
    end
    local was_alive = alive
    alive = frame ~= nil and frame.active and age < 3
    if was_alive and not alive then stop_use_events(); export(ctx,true) end
    if alive and not was_alive then heartbeat=1.5 end
    if alive and (elapsed >= 0.5 or not was_alive) then elapsed = 0; export(ctx,false) end
    local drawn, err = pcall(draw)
    if not drawn then
        for _,c in pairs({canvas,sectors_canvas,cursor_canvas}) do pcall(c.destroy,c) end
        canvas,sectors_canvas,cursor_canvas,last_draw=nil,nil,nil,nil
        hide_wheel_layers()
        if ctx and ctx.log and not last_error then ctx.log("HD2 Trigger HUD: " .. tostring(err)); last_error = true end
    end
end

function mod.on_disable()
    if path then
        pcall(os.remove,data_dir.."/mdl3-wheel-settings.txt")
        pcall(os.remove,data_dir.."/mdl3-wheel-ready.txt")
        pcall(os.remove,data_dir.."/mdl3-wheel-shown.txt")
    end
    wheel_ack,leased_session=nil,nil
    stop_use_events()
    pcall(publish,"offline")
    pcall(publish,"offline",true)
    for _,c in pairs({canvas,sectors_canvas,cursor_canvas}) do pcall(c.destroy,c) end
    canvas,sectors_canvas,cursor_canvas,path,alive,published_gain=nil,nil,nil,nil,false,nil
    hide_wheel_layers()
end
return mod
