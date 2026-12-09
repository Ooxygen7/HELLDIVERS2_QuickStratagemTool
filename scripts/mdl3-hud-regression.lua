-- Run with Lua 5.1+ from the repository root: lua scripts/mdl3-hud-regression.lua
local source = MOD_SOURCE
if not source then
    local f = assert(io.open("mods/HD2TriggerHUD/mod.lua", "rb"))
    source = f:read("*a"); f:close()
end
local load_chunk = loadstring or load
local files, displayed, calls, images, queries, destroyed = {}, false, 0, {}, 0, false
local highlights, covers = {}, {}
local saved, callbacks, specs = {}, {}, {}
local screen = {w=1920,h=1080}
local canvas = {}
function canvas:show(value) displayed = value end
function canvas:begin() images, highlights, covers = {}, {}, {} end
function canvas:finish() calls = calls + 1 end
function canvas:screen() return screen end
function canvas:measure(value, size) return #value * size / 2 end
function canvas:text() error("icons only: no text") end
function canvas:rect(x,y,w,h,color)
    local icon=images[#images]
    assert(icon and x==icon.x and w==icon.w, "coverage follows its icon, after the texture")
    assert(y>=icon.y and h>0 and h<=icon.h, "coverage stays inside its icon")
    assert(math.abs(y+h-icon.y-icon.h)<0.001, "coverage bottom edge stays fixed")
    assert(color[1]==255 and color[2]==255 and color[3]==255, "coverage is white")
    covers[#covers+1]={x=x,y=y,w=w,h=h,alpha=color[4]}
end
function canvas:line() error("icons only: no key arrows") end
function canvas:triangle() error("icons only: no key arrows") end
function canvas:frame(x,y,w,h,thickness,color)
    assert(x>=0 and y>=0 and x+w<=screen.w and y+h<=screen.h, "selection frame stays inside screen")
    assert(color[1]==255 and color[2]==255 and color[3]==255, "selection highlight is white")
    highlights[#highlights+1] = {x=x,y=y,w=w,h=h,thickness=thickness,alpha=color[4]}
end
function canvas:image(resource,x,y,w,h,options)
    assert(resource == "mods/hd2trigger/hud/img/unknown", "unbundled resource must use safe fallback")
    assert(x>=0 and y>=0 and x+w<=screen.w and y+h<=screen.h, "icons stay inside the screen")
    images[#images+1] = {x=x,y=y,w=w,h=h,alpha=options.color[4]}
end
function canvas:destroy() destroyed, displayed = true, false end
MDL3 = {gui={api=1, canvas=function(opts) assert(opts.layer==99); return canvas end}}
local api = {api=1,
 register_option=function(id,spec) specs[id]=spec;return true end,
 on_change=function(id,fn) callbacks[id]=fn; return true end,
 get=function(id) return saved[id] end}
local function setting(key,value)
    local id="hd2trigger.hud."..key
    assert(callbacks[id], "option is registered: "..key)
    saved[id]=value;callbacks[id](value)
end
HD2Data = {
    ready=function() queries=queries+1; return true end,
    mission=function() return {in_mission=true} end,
    stratagems=function() return {
        {is_local=false,stratagems={{type=999,name="Remote"}}},
        {is_local=true,stratagems={{type=1},{type=2,granted=true},{type=3},{type=1}}}
    } end,
    stratagem_catalog=function() return {
        [1]={name="EagleAirstrike",code={"up","right","down"}},
        [2]={name="Reinforce",code={"down","up"}},
        [3]={name="Unrecognized",code={"up","invalid","down"}}
    } end
}
local native_io, native_os = io, os
io = {open=function(path,mode)
    local key = path:match("([^/]+)$")
    if mode == "rb" then
        if not files[key] then return nil end
        return {read=function(_, count) return files[key]:sub(1,count) end, close=function() return true end}
    end
    return {write=function(_,...) files[key]=table.concat({...}); return true end, close=function() return true end}
end}
os = {getenv=function() return "test" end,
    rename=function(from,to) local a,b=from:match("([^/]+)$"),to:match("([^/]+)$");files[b]=files[a];files[a]=nil;return true end,
    remove=function(path) files[path:match("([^/]+)$")]=nil end}
local mod = assert(load_chunk(source))()
local ctx = {log=function(message) error(message) end}
local rev = 0
local function frame(active, visible, selected, session, flash, remaining, duration)
    rev=rev+1
    files["mdl3-hud.txt"] = "HD2HUD3\t"..(session or "1-123").."\t"..rev.."\n"..
        (active and "1" or "0").."\t"..(visible and "1" or "0").."\t"..(selected or 0).."\t"..(flash or -1)..
        "\t"..(remaining or 0).."\t"..(duration or 0).."\n"..
        "I\tunknown\nI\tnot_bundled\nEND\n"
end
local function tick(dt) mod.on_update(ctx,dt or 0.5) end
mod.on_enable(ctx)
tick(); assert(queries==0 and not displayed, "no external session: no Data Hub work")
frame(true,true); tick()
assert(queries==0 and not displayed, "stale file must first prove a new heartbeat")
frame(true,true); tick()
assert(displayed and calls==1 and #images==2, "HUD draws through the game canvas")
assert(#highlights==3 and highlights[3].thickness==3 and highlights[3].alpha==255, "only the selected icon receives one bright frame with two glow layers")
local function assert_selected(index)
    assert(math.abs(highlights[3].x+highlights[3].w/2-images[index].x-images[index].w/2)<0.001)
    assert(math.abs(highlights[3].y+highlights[3].h/2-images[index].y-images[index].h/2)<0.001)
end
assert_selected(1)
local data=assert(files["mdl3-loadout.txt"])
assert(data:match("^HD2LOADOUT2\t1%-123\nactive\n"))
assert(data:find("L\t1\tEagleAirstrike\tWDS\n",1,true))
assert(data:find("G\t2\tReinforce\tSW\n",1,true))
assert(data:find("L\t3\tUnrecognized\t\n",1,true), "never execute a prefix of an unknown code")
assert(not data:find("Remote",1,true))
local previous_calls=calls
frame(true,true); tick()
assert(calls==previous_calls,"heartbeat alone must not rebuild the canvas")
frame(true,true,1); tick()
assert(calls==previous_calls+1,"selection changes reach the game HUD")
assert(#highlights==3); assert_selected(2)
local previous_queries=queries
frame(true,false); tick()
assert(not displayed and queries>previous_queries,"hiding HUD keeps Data Hub sync running")
frame(false,false); tick()
previous_queries=queries
tick(1)
assert(not displayed and queries==previous_queries,"OCR mode must not query Data Hub")
assert(files["mdl3-loadout.txt"]:find("\noffline\n",1,true))
frame(true,true); tick()
assert(displayed)
files["mdl3-hud.txt"]="HD2HUD1\t1-123\t999999\npartial"
tick(3.1)
assert(not displayed,"partial frames cannot renew the lease")
previous_queries=queries; tick(1); assert(queries==previous_queries)
frame(true,true,0,"2-456"); tick()
assert(not displayed,"new process must prove liveness")
frame(true,true,0,"2-456"); tick()
assert(displayed and files["mdl3-loadout.txt"]:find("HD2LOADOUT2\t2-456\n",1,true))
HD2Data.mission=function() return {in_mission=false} end
frame(true,true); tick(); frame(true,true); tick()
assert(files["mdl3-loadout.txt"]:find("\nidle\n",1,true),"leaving the mission clears macros")
-- Settings can appear after the addon starts. The host replays saved values.
MDL3.mod_options_menu=api
tick(3)
assert(specs["hd2trigger.hud.layout"].choices[1]:find("Horizontal"))
assert(specs["hd2trigger.hud.opacity"].min==5)
frame(true,true);tick()
setting("layout",1); setting("gap",32); setting("x",0);setting("y",0);setting("opacity",50)
frame(true,true);tick()
assert(images[2].x>images[1].x and math.abs((images[2].x-images[1].x)-97.92)<0.01, "horizontal spacing")
assert(math.abs(images[1].y-images[2].y)<3, "horizontal alignment")
assert(images[1].alpha==127.5, "opacity affects icon alpha")
assert(highlights[3].alpha==127.5, "selection highlight respects HUD opacity")
assert_selected(1)
local left=images[1].x
setting("x",100);setting("y",100);frame(true,true);tick()
assert(images[1].x>left+1000 and images[1].y>900, "position sliders move the icons")
setting("layout",2);frame(true,true);tick()
assert(images[2].y>images[1].y, "vertical layout")
setting("size",0/0);setting("gap",math.huge);frame(true,true);tick()
assert(images[1].w<100, "nonfinite settings ignored")
frame(true,true,0,nil,0,1000,1000);tick(0.05)
assert(#covers==1 and covers[1].h==images[1].h, "execution starts with full coverage")
assert(covers[1].alpha==105, "coverage respects HUD opacity")
local previous_cover=covers[1]
local ring_x, ring_y, ring_size = highlights[3].x, highlights[3].y, highlights[3].w
local animated_calls=calls
tick(0.1)
assert(covers[1].h<previous_cover.h and covers[1].y>previous_cover.y and calls>animated_calls,
    "coverage drains downwards even when the same file is read again")
assert(math.abs(covers[1].h/images[1].h-0.9)<0.001, "progress follows elapsed execution time")
assert(math.abs(highlights[3].x-ring_x)<0.001 and math.abs(highlights[3].y-ring_y)<0.001 and highlights[3].w==ring_size,
    "selection frame stays steady while coverage drains")
frame(true,true,0,nil,0,800,1000);tick(0.1)
assert(math.abs(covers[1].h/images[1].h-0.8)<0.001, "updated remaining time does not refill the coverage")
tick(0.2)
assert(math.abs(covers[1].h/images[1].h-0.6)<0.001, "progress continues between bridge writes")
frame(true,true,0,nil,-1);tick(0.05)
assert(#covers==0 and math.abs(images[1].w-64*1.06)<0.01, "finish/cancel immediately clears coverage")
local stable_calls=calls;tick(0.05);assert(calls==stable_calls, "idle frame is cached")
frame(true,true,0,nil,1,100,100);tick(0.05)
assert(#covers==1 and covers[1].x==images[2].x and covers[1].y==images[2].y,
    "new execution covers its own icon without moving selection")
assert_selected(1)
tick(0.15);assert(#covers==0, "local deadline clears a stale execution without a finish event")
stable_calls=calls;tick(0.1);assert(calls==stable_calls, "expired execution stops rebuilding the canvas")
frame(true,true,0,nil,0,1001,1000);tick(3.1)
assert(not displayed, "invalid execution timing cannot renew the lease")
-- Hundreds of grants are clipped to a viewport, keeping the execution target visible.
files["mdl3-hud.txt"]="HD2HUD2\t1-123\t999\n1\t1\t255\t255\n"..string.rep("I\tunknown\n",256).."END\n"
screen={w=1280,h=720};tick(0.5)
assert(displayed and #images<256 and #images>0 and #covers==0, "old clients remain compatible without timed coverage")
files["mdl3-hud.txt"]="HD2HUD2\t1-123\t1000\n1\t1\t0\t-1\nI\t../../unsafe\nEND\n";tick(3.1)
assert(not displayed, "invalid paths cannot extend the lease")
mod.on_disable()
assert(destroyed and not displayed)
io, os = native_io, native_os
print("MDL3 Lua: icon-only drawing, animation, in-game layout settings, bounds, local loadout, grants, unknown codes, HUD selection/visibility, session lease and teardown passed.")
