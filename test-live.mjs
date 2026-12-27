// Usage: node test-live.mjs https://your-app.vercel.app
const base = (process.argv[2] || '').replace(/\/$/, '');
if (!base) { console.log('Give your live URL: node test-live.mjs https://...'); process.exit(1); }
const profile = { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 };
const show = (name, ok, extra = '') => console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`);

const t = await fetch(`${base}/api/eval/token`, { method: 'POST',
  headers: { 'content-type': 'application/json' }, body: JSON.stringify(profile) });
const tText = await t.text();
let token; try { token = JSON.parse(tText).token; } catch {}
show('token endpoint', t.ok && !!token, `(${t.status})`);
if (!token) { console.log(tText.slice(0, 400)); process.exit(1); }

async function mcp(method, params, auth = token) {
  const r = await fetch(`${base}/mcp`, { method: 'POST', headers: {
    authorization: `Bearer ${auth}`, 'content-type': 'application/json',
    accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const text = await r.text();
  const data = text.includes('data: ') ? text.split('data: ').pop() : text;
  let json; try { json = JSON.parse(data); } catch {}
  return { status: r.status, json, text };
}

const init = await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {},
  clientInfo: { name: 'test-live', version: '1.0' } });
show('MCP handshake', !!init.json?.result?.serverInfo, `(${init.status})`);
const list = await mcp('tools/list', {});
const n = list.json?.result?.tools?.length ?? 0;
show('8 tools listed', n === 8, `(${n})`);
const s = await mcp('tools/call', { name: 'search_restaurants', arguments: { max_price: 300 } });
show('search runs', !!s.json?.result && !s.json.result.isError, `(${s.status})`);
console.log((s.json?.result?.content?.[0]?.text ?? s.text).slice(0, 300));
const bad = await mcp('tools/list', {}, 'twg_wrong');
show('wrong token is refused', bad.status === 401, `(${bad.status})`);
