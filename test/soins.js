const a = require('assert'), { manquantes, mauvaisLiens, suite } = require('../src/main/soins');
const b = (o) => ({ connected: true, automations: Object.entries(o).map(([key, state]) => ({ key, state })) }), tout = { item_likes: 'running', smart_agent_v2: 'running', order_flows: 'running' };
a.deepEqual(manquantes(b(tout)), []);
a.deepEqual(manquantes(b({ ...tout, smart_agent_v2: 'paused' })), ['smart_agent_v2']);
a.deepEqual(manquantes(b({ smart_agent_v2: 'running', order_flows: 'running' }), { prudence: true }), []);
a.deepEqual(manquantes(b({ smart_agent_v2: 'running', order_flows: 'running' })), ['item_likes']); // prudence finie
a.deepEqual(manquantes(b({ ...tout, smart_agent_v2: 'paused' }), { voulu: ['smart_agent_v2'] }), []);
a.deepEqual(manquantes({ connected: false, automations: [] }), []); a.deepEqual(manquantes(null), []);
const c = [{ id: 1, login: 'paulinea277' }, { id: 2, login: 'mailysa265' }], v = (login, logged = true) => ({ login, logged });
const ps = [{ id: 'p5', dotbAccountId: '1', vinted: v('paulinea277') }, { id: 'p14', dotbAccountId: '1', vinted: v('Mailysa265') }, { id: 'x', dotbAccountId: '1', vinted: v('mailysa265', null) }, { id: 'y', dotbAccountId: '1', vinted: v('inconnu') }];
a.deepEqual(mauvaisLiens(ps, c), [{ id: 'p14', compte: c[1] }]);
const s = {}, M = 60e3, r = []; for (let t = 0; t <= 24 * 60; t += 5) { const e = suite(s, true, 1e12 + t * M); if (e) r.push(e + '@' + t); }
console.log(r.join(' ')); a.deepEqual(r.slice(0, 3).map((x) => x.split('@')[0]), ['relancer', 'rouvrir', 'prevenir']); a(r.length <= 6);
suite(s, false, 2e12); a.equal(suite(s, true, 2e12), null); a.equal(suite(s, true, 2e12 + 7 * M), 'relancer');
console.log('SOINS OK');
