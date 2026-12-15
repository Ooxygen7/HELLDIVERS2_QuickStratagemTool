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
local sectors,cursor={},{}
for _,layer in ipairs({sectors,cursor}) do
    function layer:begin() end
    function layer:finish() end
    function layer:show(v) self.visible=v end
    function layer:destroy() self.destroyed=true end
end
MDL3 = {gui={api=1, canvas=function(opts)
    return assert(({[97]=sectors,[98]=canvas,[99]=cursor})[opts.layer])
end}}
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
local pointer_opens,pointer_closes,seekable=0,0,true
io = {open=function(path,mode)
    local key = path:match("([^/]+)$")
    if mode == "rb" then
        if not files[key] then return nil end
        if key=="mdl3-wheel-pointer.txt" then
            pointer_opens=pointer_opens+1
            local ptr={read=function(_,count) return files[key]:sub(1,count) end,
                close=function() pointer_closes=pointer_closes+1;return true end}
            if seekable then
                function ptr:setvbuf(mode) assert(mode=="no");return true end
                function ptr:seek(whence,offset) assert(whence=="set" and offset==0);return 0 end
            end
            return ptr
        end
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
local sample={type=7,unlimited=false,uses=2,ready=false,cooldown_left=120,last_cooldown=180}
local handlers = {}
HD2Data.on=function(name, fn)
    handlers[name]=fn
    return {unsubscribe=function() handlers[name]=nil end}
end
HD2Data.mission=function() return {in_mission=true} end
HD2Data.stratagems=function() return {{is_local=true,stratagems={sample}}} end
HD2Data.stratagem_catalog=function() return {[7]={name="Hellbomb",code={"down","up","left","down","up","right","down","up"}}} end
local labels,clock_step,resources,flashes={},0,{},0
local old_begin=canvas.begin
function canvas:begin() old_begin(self);labels,clock_step,resources={},0,{} end
function canvas:image(resource,x,y,w,h,opts)
    local step=tonumber(resource:match("/clock_(%d+)$"))
    if step then
        local icon=images[#images]
        assert(clock_step==0 and step>=1 and step<=180 and icon.x==x and icon.y==y and icon.w==w and icon.h==h)
        clock_step=step
        return
    end
    resources[#resources+1]=resource;images[#images+1]={x=x,y=y,w=w,h=h,alpha=opts.color[4]}
end
function canvas:text(value,x,y,opts)
    labels[#labels+1]={value=value,size=opts.size,x=x,y=y,color=opts.color[1]}
    assert(opts.align=="center" and opts.valign=="middle" and self:measure(value,opts.size)<=images[1].w*.9)
end
local old_frame=canvas.frame
function canvas:frame(x,y,w,h,n,c) if n==4 then flashes=flashes+1 end;old_frame(self,x,y,w,h,n,c) end
local function rich(dt)
    rev=rev+1
    files["mdl3-hud.txt"]="HD2HUD4\t1-123\t"..rev.."\n1\t1\t-1\t-1\t0\t0\nI\tunknown\t7\nEND\n"
    tick(dt or .51)
end
setting("ready_flash",2);setting("digits",2);setting("digit_size",90);rich()
assert(#covers==1 and math.abs(covers[1].h/images[1].h-2/3)<.001)
assert(labels[2].value=="120" and #highlights==0 and flashes==0 and resources[1]:match("/gray_unknown$"))
assert(#labels==5 and labels[5].color==255,"four thin outlines and white fill")
local center=labels[5]
for i=1,4 do
    local label=labels[i]
    local dx,dy=label.x-center.x,label.y-center.y
    assert(label.color==0 and dx*dy==0 and math.abs(dx+dy)>0 and math.abs(dx+dy)<=.8+.0001)
end
assert(math.abs(labels[1].x+labels[2].x-2*center.x)<1e-6 and math.abs(labels[3].y+labels[4].y-2*center.y)<1e-6)
local large_digits=labels[5].size
local function cover_ratio() return covers[1].h/images[1].h end
-- Multiple consecutive short/long estimates, zeros, and missing data must
-- leave both the local deadline and its scale unchanged before the checkpoint.
local function near(a,b) return math.abs(a-b)<.001 end
sample.last_cooldown=nil;sample.cooldown_base=420
for i=1,39 do
    sample.cooldown_left=i%6<3 and 13-i/100 or 280-i/100
    sample.ready=false
    if i==9 or i==10 then sample.cooldown_left=0;sample.ready=true end
    if i==11 then sample.cooldown_left=nil end
    if i==15 or i==16 then sample.cooldown_left=0 end
    if i==20 then HD2Data.stratagems=function() return {{is_local=true,stratagems={}}} end end
    if i==21 then HD2Data.stratagems=function() return {{is_local=true,stratagems={sample}}} end end
    if i==38 or i==39 then sample.cooldown_left=70-i*.5 end
    rich(.5)
    assert(near(cover_ratio(),(120-i*.5)/180) and flashes==0,"local mask jumped at half-second "..i)
    if i==10 then assert(files["mdl3-loadout-v3.txt"]:find("ready\t0",1,true),"live keyboard availability") end
end
sample.cooldown_left=50;rich(.5)
assert(labels[2].value=="50" and near(cover_ratio(),100/180),"first 20s sync preserves the displayed fraction")
assert(labels[2].size>large_digits)
setting("mask",2);sample.cooldown_left=210;rich(.5)
rich(.75)
assert(clock_step==98 and labels[2].value=="49","mask finishes its remaining sweep over the corrected duration")
setting("digits",1);rich(.75);assert(#labels==0 and clock_step>0)
for i=1,36 do rich(.5) end
assert(clock_step==60 or clock_step==61,"stale positive sample at the second checkpoint cannot rewind the timer")
sample.ready=true;sample.cooldown_left=0
for i=1,39 do rich(.5) end
assert(clock_step>0 and flashes==0,"premature zeros wait for a checkpoint")
rich(.5);assert(flashes==1 and clock_step==0,"confirmed early readiness at the third checkpoint")
rich(.70);assert(flashes==1 and #highlights==0,"ready edge expires once")

setting("mask",1);rich(.5)
sample.ready=false;sample.last_cooldown=180;sample.cooldown_left=12
local before_use=queries
handlers.stratagem_called({local_player=false,stratagem=7});rich(.05)
assert(queries==before_use and #covers==0,"other players do not trigger an immediate read")
handlers.stratagem_called({local_player=true,stratagem=7});rich(.01)
assert(queries>before_use and near(cover_ratio(),1),"local use starts a full modified 12s cooldown immediately")
handlers.stratagem_used({local_player=true,stratagem=7});rich(.01)
assert(cover_ratio()<1,"duplicate notification does not restart a running timer")
for i=1,23 do sample.cooldown_left=100;rich(.5) end
assert(near(cover_ratio(),.49/12),"short cooldown completes without a 20s sync")
sample.ready=true;sample.cooldown_left=0;rich(.5)
assert(flashes==2 and #covers==0,"a natural expiry clears immediately and flashes once")
sample.uses=0;rich();assert(resources[1]:match("/gray_unknown$") and #highlights==0)
assert(files["mdl3-loadout-v3.txt"]:find("unavailable\t0",1,true))
if callbacks["hd2trigger.hud.mis_hellbomb"] then
    setting("mis_hellbomb",2);rich();assert(files["mdl3-loadout-v3.txt"]:find("unavailable\t1",1,true))
    setting("mis_hellbomb",1);rich();assert(files["mdl3-loadout-v3.txt"]:find("unavailable\t0",1,true))
end
sample.unlimited=true;rich();assert(resources[1]:match("/unknown$") and flashes==2)
-- Follow the actual texture selected on every tick, through all four corners.
-- First extend a 32s cooldown at t=20, then shorten it at t=40. The seconds
-- must reflect both corrections while the edge never moves backwards.
setting("mask",2);setting("digits",2);sample.cooldown_left=32;sample.ready=false
rich(.5);assert(clock_step==180)
local last_step=clock_step
local clock_draws=calls
for i=1,384 do
    local t=i/8
    sample.cooldown_left=t<19 and 32-t or (t<39 and 100-t or 48-t)
    sample.ready=t>=48
    if i==68 or i==69 then sample.cooldown_left=0 end
    rich(.125)
    assert(clock_step<=last_step and (clock_step>0 or t==48),"clock angle reversed or vanished at "..t)
    if t==20 then assert(labels[2].value=="80" and clock_step==68,"extension must not refill the mask") end
    if t==40 then assert(labels[2].value=="8" and clock_step==51,"shortening must not jump the angle") end
    last_step=clock_step
end
assert(clock_step==0,"mask expires at the synchronized deadline")
assert(calls-clock_draws<250, "unchanged clock steps and labels are cached")
local triangles,dots=0,0
local function wheel(open,gesture,x,y,dt,version)
    rev=rev+1
    files["mdl3-hud.txt"]="HD2HUD"..(version or "5").."\t1-123\t"..rev.."\n1\t1\t-1\t-1\t0\t0\nR\t"..open.."\t"..gesture.."\t"..x.."\t"..y.."\nI\tunknown\t7\nI\tunknown\t8\nEND\n"
    tick(dt or .51)
end
function sectors:triangle(x1,y1,x2,y2,x3,y3,c)
    triangles=triangles+1
    assert(c[1]==c[2] and c[2]==c[3] and c[4]<=232,"neutral wheel sectors")
end
function cursor:circle(x,y,r,c) self.x,self.y=x,y; dots=dots+1; assert(r==4 and c[4]<=255) end
rich(1.6)
assert(not files["mdl3-wheel-ready.txt"])
wheel(0,0,0,0,.051)
assert(not displayed and files["mdl3-wheel-ready.txt"]=="1-123","closed wheel only advertises capability")
wheel(1,58,0,-148)
assert(displayed and triangles==192 and dots==1 and #images==2 and #highlights==1 and files["mdl3-wheel-shown.txt"]=="1-123\t58")
assert(images[1].y<screen.h/2 and images[2].y>screen.h/2 and resources[2]:match("/gray_unknown$"))
wheel(1,58,0,148);assert(#highlights==0,"unknown sector is disabled")
wheel(1,58,0,0);assert(#highlights==0,"dead zone")
wheel(0,0,0,0);assert(not displayed)
assert(specs["hd2trigger.hud.wheel_sensitivity"].default==100)
setting("wheel_sensitivity",300)
assert(files["mdl3-wheel-settings.txt"]=="1-123\t300\n")
setting("wheel_sensitivity",25)
assert(files["mdl3-wheel-settings.txt"]=="1-123\t25\n")
local function point(g,serial,x,y,tail)
    files["mdl3-wheel-pointer.txt"]=string.format("1-123\t%d\t%08x\t%+05d\t%+05d\t%08x\n",g,serial,x,y,tail or serial)
end
point(60,0,0,-148);wheel(1,60,0,-148,.51,"6")
local stable_triangles,stable_icons,start_dots=triangles,calls,dots
for i=1,144 do
    point(60,i,i%37,-148);tick(1/144)
    assert(cursor.x==screen.w/2+i%37 and cursor.y==screen.h/2-148)
end
assert(triangles==stable_triangles and calls==stable_icons and dots-start_dots==144,"144 distinct cursor updates, zero background or icon rebuilds")
assert(pointer_opens==1 and pointer_closes==0,"share one unbuffered reader per gesture")
local last_x=cursor.x
point(61,145,100,100);tick(1/144);assert(cursor.x==last_x,"stale gesture")
point(60,146,100,100,145);tick(1/144);assert(cursor.x==last_x,"partial write")
point(60,147,241,0);tick(1/144);assert(not cursor.visible)
wheel(0,0,0,0);assert(not cursor.visible and not sectors.visible)
assert(pointer_closes==1,"the closed wheel must release its handle")
seekable=false
point(62,0,0,-148);wheel(1,62,0,-148,.051,"6")
point(62,1,10,-148);tick(1/144)
assert(cursor.x==screen.w/2+10 and pointer_opens==3 and pointer_closes==3,"non-seekable fallback")
rich(.051);assert(not files["mdl3-wheel-ready.txt"],"list mode revokes readiness immediately")
wheel(0,0,0,0,.051);assert(files["mdl3-wheel-ready.txt"]=="1-123")
sample.ready=false;sample.cooldown_left=40;wheel(1,59,0,-148)
assert(clock_step>0 and #highlights==0 and files["mdl3-wheel-shown.txt"]=="1-123\t59","radial cooldown and gesture acknowledgement")
wheel(0,0,0,0);assert(not displayed)
files["mdl3-hud.txt"]="HD2HUD2\t1-123\t1000\n1\t1\t0\t-1\nI\t../../unsafe\nEND\n";tick(3.1)
assert(not displayed, "invalid paths cannot extend the lease")
mod.on_disable()
assert(next(handlers)==nil,"stop listening when the trigger disconnects")
assert(destroyed and not displayed and sectors.destroyed and cursor.destroyed)
io, os = native_io, native_os
print("MDL3 Lua: icon-only drawing, animation, in-game layout settings, bounds, local loadout, grants, unknown codes, HUD selection/visibility, session lease and teardown passed.")
