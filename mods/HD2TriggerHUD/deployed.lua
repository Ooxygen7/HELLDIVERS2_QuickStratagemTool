-- Appended by the packer to the core, in the addon's managed environment.
-- Deployed addons use update/shutdown; loose Lua modules use on_* callbacks.
local previous_update, previous_shutdown = update, shutdown
local context = {log=function(message) print("[HD2 Trigger HUD] " .. tostring(message)) end}
local failed = false
mod.on_enable(context)
local function tick(dt, ...)
    local ok, err = pcall(mod.on_update, context, dt)
    if not ok and not failed then context.log(err) end
    failed = not ok
    if type(previous_update) == "function" then return previous_update(dt, ...) end
end
update = tick
shutdown = function(...)
    mod.on_disable(context)
    if update == tick then update = previous_update end
    if type(previous_shutdown) == "function" then return previous_shutdown(...) end
end
