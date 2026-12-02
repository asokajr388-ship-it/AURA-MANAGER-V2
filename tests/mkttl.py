import sys
ttl=sys.argv[1]; out=sys.argv[2]
s=open('/home/claude/v2-remote/index.html').read()
a="const { data, error } = await supabaseClient.rpc('sm_lock_acquire', { p_holder: _LOCK_HOLDER, p_ttl_ms: 8000 });"
assert a in s; s=s.replace(a,a.replace('8000',ttl))
b="        _lockDepth++;\n        try { return await fn(); }\n        finally {\n            _lockDepth--;"
assert b in s
s=s.replace(b,"        try { __lockRec(Date.now() - t0, got); } catch (e) {}\n        const _th = Date.now();\n        _lockDepth++;\n        try { return await fn(); }\n        finally {\n            _lockDepth--; try { if (got) __lockHold(Date.now() - _th); } catch (e) {}")
open(out,'w').write(s)
