/* 临时：验证超级管理员相关服务端逻辑（跑完即删） */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

const NODE = process.execPath;
const ROOT = 'C:/Users/Rockie Tom/WorkBuddy/2026-09-29-10-32-02';
const TMP = path.join(ROOT, '_apitest_data');
const PORT = 18223;
const BASE = 'http://127.0.0.1:' + PORT;

fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

const hash = (salt, pass) => crypto.createHash('sha256').update(salt + ':' + pass).digest('hex');
const mk = (id, name, role, pass, createdAt) => {
  const salt = 'aaaaaaaaaaaaaaa' + id.slice(0, 1);
  return { id, name, salt, pass: hash(salt, pass), role,
    perms: ['take','put','move','products','records','settings'], createdAt };
};
const u1 = mk('aaa1', '甲管', 'admin', 'p1', '2026-01-01T00:00:00.000Z');
const u2 = mk('bbb2', '乙管', 'admin', 'p2', '2026-02-01T00:00:00.000Z');
const u3 = mk('ccc3', '丙员', 'staff', 'p3', '2026-03-01T00:00:00.000Z');
u3.perms = ['take','put','records'];

const fresh = { products: [], inventory: [], records: [], users: [u1, u2, u3],
  config: { shelves: [{ id: 's1', name: '货架一', layers: 5, rows: 8 }] } };
fs.writeFileSync(path.join(TMP, 'db.json'), JSON.stringify(fresh));

const srv = spawn(NODE, [path.join(ROOT, 'wms-server', 'server.js')],
  { env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP }, stdio: ['ignore','pipe','pipe'] });
srv.stderr.on('data', d => process.stdout.write('[srv-err] ' + d));

const results = [];
const ok = (name, cond, extra='') => results.push([cond ? 'PASS' : 'FAIL', name + (extra ? ' — ' + extra : '')]);

function req(url, opts = {}, cookie) {
  const h = Object.assign({}, opts.headers || {});
  if (cookie) h['Cookie'] = cookie;
  return fetch(BASE + url, Object.assign({}, opts, { headers: h }));
}
async function login(name, password) {
  const r = await req('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, password }) });
  const j = await r.json();
  const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie')];
  return { j, cookie: (sc && sc[0] || '').split(';')[0] };
}
const post = (url, body, cookie) => req(url, { method: 'POST',
  headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, cookie);

/* 模拟真实客户端：先 GET 拿 rev，再带 baseRev 提交；revOverride 用于伪造过期版本 */
async function getRev(cookie){
  const j = await (await req('/api/state', {}, cookie)).json();
  return j.rev;
}
async function statePost(body, cookie, revOverride){
  const rv = revOverride === undefined ? await getRev(cookie) : revOverride;
  return post('/api/state', Object.assign({ baseRev: rv }, body), cookie);
}
async function importPost(body, cookie, revOverride){
  const rv = revOverride === undefined ? await getRev(cookie) : revOverride;
  return post('/api/import', Object.assign({ baseRev: rv }, body), cookie);
}
async function wipePost(cookie, revOverride){
  const rv = revOverride === undefined ? await getRev(cookie) : revOverride;
  return post('/api/wipe', { baseRev: rv }, cookie);
}

(async () => {
  await new Promise(r => setTimeout(r, 700));

  const A = await login('甲管', 'p1');   // 最早注册 → 应为超级管理员
  ok('甲管登录成功', !!A.cookie);
  ok('甲管 = 超级管理员（super:true）', A.j.user && A.j.user.super === true);
  const meA = await (await req('/api/me', {}, A.cookie)).json();
  ok('/api/me 带 super 字段', meA.user.super === true);

  const B = await login('乙管', 'p2');
  ok('乙管是管理员但非超管', B.j.user.role === 'admin' && B.j.user.super === false);
  const C = await login('丙员', 'p3');

  let r = await importPost({ products: [], inventory: [], records: [], config: fresh.config }, B.cookie);
  ok('普通管理员导入被拒 403', r.status === 403, 'status=' + r.status);
  r = await wipePost(B.cookie);
  ok('普通管理员清空被拒 403', r.status === 403, 'status=' + r.status);
  r = await wipePost(C.cookie);
  ok('员工清空被拒 403', r.status === 403, 'status=' + r.status);
  r = await post('/api/users/owner', { id: u2.id }, B.cookie);
  ok('普通管理员不能转让超管 403', r.status === 403, 'status=' + r.status);

  /* 员工尝试通过 /api/state 改货架结构 → 应被忽略 */
  r = await statePost({ products: [], inventory: [], records: [],
    config: { shelves: [{ id: 'hack', name: '被改', layers: 1, rows: 1 }] } }, C.cookie);
  ok('员工提交 state 成功（正常业务）', r.status === 200, 'status=' + r.status);
  let cfg = JSON.parse(fs.readFileSync(path.join(TMP, 'db.json'), 'utf8')).config;
  ok('员工改不动货架结构', cfg.shelves[0].name === '货架一', '实际=' + cfg.shelves[0].name);
  ok('ownerId 未被员工抹掉', cfg.ownerId === u1.id, '实际=' + cfg.ownerId);

  /* 管理员改货架结构 → 生效且 ownerId 保留 */
  r = await statePost({ products: [], inventory: [], records: [],
    config: { shelves: [{ id: 's1', name: 'A区一号架', layers: 3, rows: 4 }] } }, B.cookie);
  cfg = JSON.parse(fs.readFileSync(path.join(TMP, 'db.json'), 'utf8')).config;
  ok('管理员可改货架结构', cfg.shelves[0].name === 'A区一号架', '实际=' + cfg.shelves[0].name);
  ok('改结构后 ownerId 仍在', cfg.ownerId === u1.id);

  /* 超管导入 / 清空 */
  r = await importPost({ products: [{ id: 'p1', code: 'X1', name: '霓虹灯' }],
    inventory: [], records: [], config: { shelves: [{ id: 's9', name: '导入的架', layers: 2, rows: 2 }] } }, A.cookie);
  ok('超管导入成功 200', r.status === 200, 'status=' + r.status);
  cfg = JSON.parse(fs.readFileSync(path.join(TMP, 'db.json'), 'utf8')).config;
  ok('导入后 ownerId 不被备份文件覆盖', cfg.ownerId === u1.id, '实际=' + cfg.ownerId);
  ok('导入的货架配置已生效', cfg.shelves[0].name === '导入的架');
  r = await wipePost(A.cookie);
  const after = JSON.parse(fs.readFileSync(path.join(TMP, 'db.json'), 'utf8'));
  ok('超管清空成功 200', r.status === 200, 'status=' + r.status);
  ok('清空后数据为空、ownerId 保留', after.products.length === 0 && after.config.ownerId === u1.id);
  ok('清空后账号未被删除', after.users.length === 3);

  /* 降级 / 删除守卫 */
  r = await post('/api/users/update', { id: u1.id, role: 'staff' }, A.cookie);
  ok('超管不能降为员工 400', r.status === 400, 'status=' + r.status);
  r = await post('/api/users/delete', { id: u1.id }, B.cookie);
  ok('超管不能被删除 400', r.status === 400, 'status=' + r.status);

  /* 转让 */
  r = await post('/api/users/owner', { id: u2.id }, A.cookie);
  const jt = await r.json();
  ok('超管可转让 200', r.status === 200, 'status=' + r.status);
  ok('转让后 /api/me 显示甲管不再是超管', jt.me && jt.me.super === false);
  cfg = JSON.parse(fs.readFileSync(path.join(TMP, 'db.json'), 'utf8')).config;
  ok('ownerId 已指向乙管', cfg.ownerId === u2.id, '实际=' + cfg.ownerId);
  r = await importPost({ products: [], inventory: [], records: [], config: fresh.config }, A.cookie);
  ok('转让后原超管导入被拒 403', r.status === 403, 'status=' + r.status);
  r = await importPost({ products: [], inventory: [], records: [], config: fresh.config }, B.cookie);
  ok('转让后新超管导入成功 200', r.status === 200, 'status=' + r.status);

  /* 图片上传 / 静态访问 */
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  r = await post('/api/img', { data: tinyPng }, A.cookie);
  const ji = await r.json();
  ok('上传图片返回 /img 地址', r.status === 200 && /^\/img\/[0-9a-f]+\.png$/.test(ji.url||''), (ji.url||'') + ' status=' + r.status);
  if(ji.url){
    const gi = await req(ji.url);
    ok('可 GET 原图（png 类型 + 长缓存）', gi.status === 200 && (gi.headers.get('content-type')||'').includes('image/png') && (gi.headers.get('cache-control')||'').includes('immutable'));
  }
  r = await post('/api/img', { data: 'data:text/html;base64,PGI+' }, A.cookie);
  ok('非图片类型被拒 400', r.status === 400, 'status=' + r.status);
  r = await post('/api/img', { data: tinyPng }, '');
  ok('未登录不能上传 401', r.status === 401, 'status=' + r.status);
  ok('图片文件已写入 imgs 目录', fs.existsSync(path.join(TMP, 'imgs')) && fs.readdirSync(path.join(TMP, 'imgs')).some(f=>f.endsWith('.png')));

  /* ===== 版本号乐观锁：杜绝多端整份覆盖 ===== */
  const g0 = await (await req('/api/state', {}, A.cookie)).json();
  ok('GET /api/state 返回 rev 版本号', Number.isSafeInteger(g0.rev), 'rev=' + g0.rev);
  const rev0 = g0.rev;

  r = await post('/api/state', { products: [], inventory: [], records: [] }, A.cookie);
  ok('不带 baseRev 的旧页面提交被拒 409（不再能静默覆盖）', r.status === 409, 'status=' + r.status);
  const jNo = await r.json();
  ok('409 返回 NO_REV 原因与服务端当前 rev', jNo.conflict === 'NO_REV' && jNo.rev === rev0);

  /* 两个客户端同时拿到 rev0：A 先提交，B 拿过期 rev 后提交必须被拒 */
  r = await statePost({ products: [{ id: 'pA', code: 'A1', name: '甲提交' }], inventory: [],
    records: [{ id: 'rA' }] }, A.cookie, rev0);
  ok('基于最新 rev 的提交成功 200', r.status === 200, 'status=' + r.status);
  const jA = await r.json();
  ok('成功响应返回递增后的 rev', jA.rev === rev0 + 1, 'rev=' + jA.rev);
  r = await statePost({ products: [{ id: 'pB', code: 'B1', name: '乙提交' }], inventory: [],
    records: [{ id: 'rB' }] }, B.cookie, rev0);
  ok('过期 rev 提交被拒 409（后提交者盖不掉先提交者）', r.status === 409, 'status=' + r.status);
  const jB = await r.json();
  ok('409 类型为 STALE 且带最新 rev', jB.conflict === 'STALE' && jB.rev === rev0 + 1);
  const afterConflict = await (await req('/api/state', {}, A.cookie)).json();
  ok('409 后服务端数据仍是先提交者的', afterConflict.products.length === 1
    && afterConflict.products[0].id === 'pA' && afterConflict.records[0].id === 'rA');
  ok('409 未改变服务端 rev 与 ownerId', afterConflict.rev === rev0 + 1 && afterConflict.config.ownerId === u2.id,
    'rev=' + afterConflict.rev + ' owner=' + afterConflict.config.ownerId);

  r = await statePost({ products: [{ id: 'pC', code: 'C1', name: '刷新后提交' }] }, B.cookie);
  ok('刷新到最新 rev 后可继续提交 200', r.status === 200, 'status=' + r.status);
  const afterC = await (await req('/api/state', {}, A.cookie)).json();
  ok('后续提交继续递增 rev', afterC.rev === rev0 + 2, 'rev=' + afterC.rev);
  const rvNow = afterC.rev;

  r = await importPost({ products: [], inventory: [], records: [] }, B.cookie, rvNow - 1);
  ok('导入备份用过期 rev 被拒 409', r.status === 409, 'status=' + r.status);
  r = await wipePost(B.cookie, rvNow - 1);
  ok('清空数据用过期 rev 被拒 409', r.status === 409, 'status=' + r.status);
  r = await importPost({ products: [{ id: 'pD', code: 'D1' }], inventory: [], records: [] }, B.cookie);
  ok('导入带最新 rev 成功 200', r.status === 200, 'status=' + r.status);
  const afterImp = await (await req('/api/state', {}, A.cookie)).json();
  ok('导入后 rev 递增', afterImp.rev === rvNow + 1, 'rev=' + afterImp.rev);
  r = await wipePost(B.cookie);
  ok('清空带最新 rev 成功 200', r.status === 200, 'status=' + r.status);
  const afterWipe = await (await req('/api/state', {}, A.cookie)).json();
  ok('清空后 rev 递增且业务数据为空', afterWipe.rev === rvNow + 2 && afterWipe.products.length === 0,
    'rev=' + afterWipe.rev);

  /* 不写业务数据的接口不改变 rev，避免无谓冲突 */
  const revBefore = afterWipe.rev;
  await login('甲管', 'p1');
  const rImg2 = await post('/api/img', { data: tinyPng }, A.cookie);
  ok('登录 / 图片上传不改变 rev', rImg2.status === 200);
  r = await post('/api/users/update', { id: u3.id, perms: ['take'] }, B.cookie);
  ok('账号权限变更不改变 rev', r.status === 200);
  const revAfter = await getRev(A.cookie);
  ok('非业务写操作后 rev 保持不变', revAfter === revBefore, 'rev ' + revBefore + ' → ' + revAfter);

  /* 旧数据（无 ownerId）启动迁移：删掉 ownerId 重启 */
  const dbNow = JSON.parse(fs.readFileSync(path.join(TMP, 'db.json'), 'utf8'));
  delete dbNow.config.ownerId;
  fs.writeFileSync(path.join(TMP, 'db.json'), JSON.stringify(dbNow));
  srv.kill();
  await new Promise(r => setTimeout(r, 400));
  const srv2 = spawn(NODE, [path.join(ROOT, 'wms-server', 'server.js')],
    { env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP }, stdio: ['ignore','pipe','pipe'] });
  await new Promise(r => setTimeout(r, 700));
  const A2 = await login('甲管', 'p1');
  ok('旧数据启动后自动指定超管（最早注册的管理员）', A2.j.user.super === true, 'ownerId 迁移');
  const B2 = await login('乙管', 'p2');
  ok('迁移后乙管不再是超管', B2.j.user.super === false);
  srv2.kill();
  await new Promise(r => setTimeout(r, 500));

  /* 旧 db.json（无 rev）重启后自动补 0，且仍可正常提交 */
  const dbNoRev = JSON.parse(fs.readFileSync(path.join(TMP, 'db.json'), 'utf8'));
  delete dbNoRev.rev;
  fs.writeFileSync(path.join(TMP, 'db.json'), JSON.stringify(dbNoRev));
  const srv3 = spawn(NODE, [path.join(ROOT, 'wms-server', 'server.js')],
    { env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP }, stdio: ['ignore','pipe','pipe'] });
  await new Promise(r => setTimeout(r, 700));
  const A3 = await login('甲管', 'p1');
  const g3 = await (await req('/api/state', {}, A3.cookie)).json();
  ok('无 rev 的旧备份重启后自动补 0', g3.rev === 0, 'rev=' + g3.rev);
  r = await statePost({ products: [{ id: 'pE', code: 'E1' }] }, A3.cookie);
  ok('旧备份恢复后仍可正常提交 200', r.status === 200, 'status=' + r.status);
  srv3.kill();

  results.forEach(x => console.log(x[0] + ' | ' + x[1]));
  const fails = results.filter(x => x[0] === 'FAIL').length;
  console.log('\n共 ' + results.length + ' 项，失败 ' + fails + ' 项');
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('ERROR ' + e.message); try { srv.kill(); } catch (_) {} });
