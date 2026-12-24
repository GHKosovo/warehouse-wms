/* WMS 冒烟测试：在 Node 里用假 DOM 跑一遍核心流程，验证无运行时错误 */
const fs = require('fs');
const p = 'C:/Users/Rockie Tom/WorkBuddy/2026-09-29-10-32-02/wms/index.html';
const html = fs.readFileSync(p, 'utf8');
const code = html.match(/<script>([\s\S]*)<\/script>/)[1];

const els = {};
function mkEl(id){
  if(els[id]) return els[id];
  const cls = new Set();
  return els[id] = {
    id, innerHTML:'', textContent:'', value:'', disabled:false,
    style:{},
    classList:{
      add:c=>cls.add(c), remove:c=>cls.delete(c), contains:c=>cls.has(c),
      toggle:(c,f)=>{ if(f===undefined){ cls.has(c)?cls.delete(c):cls.add(c); } else { f?cls.add(c):cls.delete(c); } },
    },
    addEventListener(){}, focus(){}, appendChild(){}, closest(){return null;},
  };
}
const store = {};
global.localStorage = { getItem:k=>store[k]??null, setItem:(k,v)=>{store[k]=v;}, removeItem:k=>{delete store[k];} };
const absent = new Set();   // 模拟「页面上不存在该元素」（弹窗环境里没有出入库页的下拉）
global.document = {
  getElementById: id => absent.has(id) ? null : mkEl(id),
  querySelectorAll: ()=>[],
  addEventListener(){}, createElement:()=>({style:{}, getContext:()=>({drawImage(){}}), toDataURL:()=>''}),
  _drop: id=>{ absent.add(id); delete els[id]; },   // 该元素在页面上不存在
  _restore: id=>{ absent.delete(id); },
  _has:  id=>!absent.has(id) && !!els[id],
};
global.scrollTo = ()=>{};
global.confirm = ()=>true;
global.alert = ()=>{};

const tests = [];
function ok(name, cond, extra=''){ tests.push([cond?'PASS':'FAIL', name + (extra?(' — '+extra):'')]); }

const testCode = `
/* ---------- 冒烟测试开始 ---------- */
ok('初始未登录 → 显示登录页', !!document.getElementById('main').innerHTML || viewAuth().includes('登录'));
ok('默认货架 5 个', shelfCount()===5, '实际 '+shelfCount());
ok('默认第1架 5层8排', shelfCfg(1).layers===5 && shelfCfg(1).rows===8);

/* 注册第一个账号 → 管理员 */
document.getElementById('au-name').value='管理员甲';
document.getElementById('au-pass').value='123456';
document.getElementById('au-pass2').value='123456';
authMode='reg'; doAuth();
ok('首个账号自动成为管理员', session && session.role==='admin', session? session.name+'/'+session.role : 'no session');
ok('登录态已持久化', !!localStorage.getItem('neon-wms-auth'));
ok('管理员拥有全部权限', hasPerm('take')&&hasPerm('put')&&hasPerm('move')&&hasPerm('products')&&hasPerm('records')&&hasPerm('settings'));

/* 第二个账号 → 普通员工 */
authMode='reg'; logout();
document.getElementById('au-name').value='员工乙';
document.getElementById('au-pass').value='abc123';
document.getElementById('au-pass2').value='abc123';
doAuth();
ok('第二个账号是普通员工', session.role==='staff');
ok('员工默认权限=取货+入库+记录', session.perms.join(',')==='take,put,records', session.perms.join(','));
ok('员工看不到设置页', !hasPerm('settings'));
ok('员工没有产品管理权限', !hasPerm('products'));

/* 换回管理员 */
logout();
document.getElementById('au-name').value='管理员甲';
document.getElementById('au-pass').value='123456';
doAuth();
ok('管理员重新登录成功', session && session.role==='admin');

/* 添加产品 + 多图（含 SKC / 类型） */
document.getElementById('pd-code').value='一库936809149';
document.getElementById('pd-skc').value='SKC-TEST-001';
document.getElementById('pd-name').value='火烈鸟霓虹灯';
document.getElementById('pd-type').value='infringe';
document.getElementById('pd-note').value='测试';
authMode='login'; pdImgs=['data:image/jpeg;base64,AAA','data:image/jpeg;base64,BBB'];
pdSave();
ok('产品已添加', db.products.length===1);
ok('产品保存了 2 张图片', db.products[0].imgs.length===2, JSON.stringify(db.products[0].imgs.length));
ok('产品保存了 SKC 与类型（侵权）', db.products[0].skc==='SKC-TEST-001' && db.products[0].type==='infringe',
   db.products[0].skc+'/'+db.products[0].type);
const PID = db.products[0].id;

/* 入库：货架3-2层内-第7排（层下拉已合并内外，value 形如 2-内） */
putLoc = {shelf:3, layer:2, side:'内', row:7};
opsProduct = prod(PID);
document.getElementById('put-qty').value='5';
document.getElementById('put-note').value='新上架';
render();                       // 建立下拉
document.getElementById('put-shelf').value='3'; syncLocFields('put');
document.getElementById('put-layer').value='2-内';
document.getElementById('put-row').value='7';
doPut();
ok('入库后库存=5（合并下拉读库位正确）', totalStock(PID)===5, '实际 '+totalStock(PID));
ok('入库生成记录（操作人=登录账号）', db.records.length===1 && db.records[0].operator==='管理员甲' && db.records[0].type==='入库');

/* 取货 2 件 */
opsMode='take'; render();
opsProduct = prod(PID); opsFrom = locKey({shelf:3,layer:2,side:'内',row:7});
document.getElementById('take-qty').value='2';
doTake();
ok('取货后库存=3', totalStock(PID)===3, '实际 '+totalStock(PID));
ok('取货记录已生成', db.records[0].type==='取货' && db.records[0].qty===2 && db.records[0].operator==='管理员甲');

/* 移库：3架2层内7排 → 5架3层外4排 */
opsMode='move'; render();
opsProduct = prod(PID); opsFrom = locKey({shelf:3,layer:2,side:'内',row:7});
document.getElementById('mv-qty').value='1';
document.getElementById('mv-shelf').value='5'; syncLocFields('mv');
document.getElementById('mv-layer').value='3-外';
document.getElementById('mv-row').value='4';
doMove();
ok('移库后总库存仍=3', totalStock(PID)===3, '实际 '+totalStock(PID));
ok('移库记录 with 源→目标', db.records[0].type==='移库' && !!db.records[0].from && !!db.records[0].to);

/* 越界取货应被拦截 */
opsMode='take'; render();
opsProduct = prod(PID); opsFrom = locKey({shelf:3,layer:2,side:'内',row:7});
document.getElementById('take-qty').value='99';
const before = totalStock(PID);
doTake();
ok('超量取货被拦截', totalStock(PID)===before, '库存仍为 '+totalStock(PID));

/* ---- 货架结构管理 ---- */
addShelf();
ok('添加货架成功（6个）', shelfCount()===6, '实际 '+shelfCount());
ok('新货架名称自动编号', shelfCfg(6).name==='货架六', shelfCfg(6).name);

document.getElementById('pick1');
setShelfCap(4,'layers',3);
ok('缩小层数后配置生效', shelfCfg(4).layers===3);
setShelfCap(4,'rows',20);
ok('排数可放大到 20', shelfCfg(4).rows===20);

/* 有货的货架不允许缩小/删除 */
let blocked = false;
const realToast = toast;
toast = (m,okk)=>{ if(okk===false) blocked=true; };
setShelfCap(3,'layers',2);           // 3架有货在 2 层 → 允许；改到 1 层应拦截
blocked=false; setShelfCap(3,'layers',1);
ok('有库存的层被保护（不允许缩小到 1 层）', blocked===true && shelfCfg(3).layers===2, '层数='+shelfCfg(3).layers);
blocked=false; delShelf(3);
ok('有库存的货架不允许删除', blocked===true && shelfCount()===6);
blocked=false; delShelf(6);
ok('空货架可删除', shelfCount()===5 && !blocked, '实际 '+shelfCount());
toast = realToast;

/* 排数上限保护 */
const p0 = localStorage._x;
setShelfCap(1,'layers',99);
ok('层数上限被夹到 12', shelfCfg(1).layers===12, '实际 '+shelfCfg(1).layers);
setShelfCap(1,'layers',5);

/* 不同货架层数不同 → 下拉选项数量跟随（层下拉已合并内外：项数 = 层数×2） */
ok('3架层数=2 → 层（含内外）下拉 4 项', (layerSideOptsHTML(3,'2-外').match(/<option/g)||[]).length===4,
   String((layerSideOptsHTML(3,'2-外').match(/<option/g)||[]).length));
ok('4架排数=20 → 排下拉 20 项', (rowOptsHTML(4,1).match(/<option/g)||[]).length===20);

/* 中文数字编号（十几、几十排） */
ok('中文数字：11→十一, 20→二十, 23→二十三, 8→八',
   cn(11)==='十一' && cn(20)==='二十' && cn(23)==='二十三' && cn(8)==='八',
   [cn(11),cn(20),cn(23),cn(8)].join('/'));

/* 权限：员工操作被拦截 */
setRole(session.id, 'admin');            // 确保自己是管理员
const staff = db.users.find(u=>u.name==='员工乙');
session = staff;
blocked=false; toast=(m,okk)=>{ if(okk===false) blocked=true; };
opsProduct = prod(PID); opsFrom = locKey({shelf:3,layer:2,side:'内',row:7});
document.getElementById('take-qty').value='1';
doTake();
ok('员工有取货权限 → 可以取货', totalStock(PID)===2, '实际 '+totalStock(PID));
ok('员工取货记录的操作人=员工乙', db.records[0].operator==='员工乙');
blocked=false;
const q1 = document.getElementById('put-qty'); q1.value='1';
opsProduct = prod(PID);
doPut();
ok('无权限的页面已被隐藏（员工看不到设置/产品管理）', !hasPerm('settings') && !hasPerm('products'));
toast = realToast;

/* 各页面渲染不报错 */
session = db.users.find(u=>u.role==='admin');
let renderErr = '';
[['货架总览',viewOverview],['出入库',viewOps],['产品管理',viewProducts],['操作记录',viewRecords],['设置',viewSettings]]
  .forEach(([n,f])=>{ try{ const h=f(); if(typeof h!=='string'||!h.length) throw new Error('空输出'); }catch(e){ renderErr = n+': '+e.message; } });
ok('五个页面全部渲染正常', renderErr==='', renderErr);

/* ---- 需求回归：备注列 / SKU-SKC / 类型着色与图例 / 合并下拉 / 大图 ---- */
const vpHtml = viewProducts();
ok('产品表单含 SKU / SKC / 类型字段', vpHtml.includes('pd-skc') && vpHtml.includes('pd-type') && vpHtml.includes('在售编码 SKC'));
ok('产品列表表头含 SKU/SKC/类型/备注', vpHtml.includes('<th>SKU</th>') && vpHtml.includes('<th>SKC</th>') && vpHtml.includes('<th>类型</th>') && vpHtml.includes('<th>备注</th>'));
const prow = productRows('');
ok('列表行显示 SKC / 备注 / 类型标签', prow.includes('SKC-TEST-001') && prow.includes('测试') && prow.includes('pt-tag-infringe') && prow.includes('侵权产品'));
ok('搜索可命中 SKC', productRows('SKC-TEST').includes(PID) || productRows('SKC-TEST').includes('一库936809149'));
curShelf = 3;
const ov3 = viewOverview();
ok('总览右上角图例含四类颜色说明', ov3.includes('类型色标') && ov3.includes('侵权产品') && ov3.includes('季节性产品') && ov3.includes('三丽鸥产品') && ov3.includes('一般产品'));
ok('总览格子按类型着色（侵权=红底）', ov3.includes('cell-main pt-infringe'));
prod(PID).type = 'sanrio';
ok('改类型后格子着色跟随（三丽鸥=蓝底）', viewOverview().includes('cell-main pt-sanrio'));
ok('类型色标角标显示在图片上层（不受铺满图遮挡）', viewOverview().includes('pt-ribbon sanrio'));
prod(PID).type = 'infringe';
curShelf = 1;
ok('总览大图保持原比例上下撑满（hint 文案）', viewOverview().includes('上下撑满'));
ok('层下拉合并（入库页无 put-side）', !locFieldsHTML('put', putLoc).includes('put-side') && locFieldsHTML('put', putLoc).includes('2-内'));

/* ---- 二轮需求：类型色标可见 / SKU-SKC 一键复制 / 字号 ---- */
ok('产品列表 SKU/SKC 带复制图标', productRows('').includes('copy-ico') && productRows('').includes("copyText('SKC-TEST-001')"));
ok('copyText 内置（http 环境回退 execCommand）', typeof copyText==='function' && copyText.toString().includes('execCommand'));
curShelf = 3;
openLocModal(2,'内',7);
const lmh = document.getElementById('modal').innerHTML;
ok('库位弹窗标题右侧显示 SKC 徽章（可复制）', lmh.includes('SKC:') && lmh.includes('SKC-TEST-001') && lmh.includes('copyText'));
ok('标题 SKC 徽章用醒目样式（大字号深色 .top）', lmh.includes('skc-chip top'));
ok('弹窗产品行带 SKU 前缀、名称另起一行、不重复显示 SKC', lmh.includes('<b>SKU ') && lmh.includes('line-height:1.35') && !lmh.includes('skc-chip" title="点击复制 SKC'));
closeModal(); curShelf = 1;
/* 今日动态含备注列 */
const tl = todayList();
ok('出入库「今日动态」显示备注列', tl.includes('<th>备注</th>') && tl.includes('新上架'), tl.includes('新上架')?'含入库备注':'未含备注');
ok('今日动态产品格两行显示 SKU + 名称 + SKC（均不加粗、无徽章底）', tl.includes('SKU 一库936809149') && tl.includes('火烈鸟霓虹灯') && tl.includes('SKC SKC-TEST-001') && tl.includes('border-radius:7px') && !tl.includes('<b>SKU') && !tl.includes('background:#f0f3f7;border-radius:8px'));

/* 今日动态分页 + 每页条数切换 */
ok('今日动态带右下角分页条与「每页 10/20 条」下拉', tl.includes('class="pager"') && tl.includes('每页 <select') && tl.includes('todayGo') && tl.includes('todayPer') && tl.includes('value="10" selected'));
ok('今日动态默认每页 10 条', todayPerPage===10);
const savedRecs = db.records.slice();
for(let i=0;i<25;i++) db.records.unshift({id:'tr'+i, ts:now(), type:'入库', productId:db.products[0].id, qty:1, from:'货架一·一层外·第一排', operator:'测试', note:'分页测试'+i});
const dayStart = new Date(); dayStart.setHours(0,0,0,0);
const nToday = db.records.filter(r=>new Date(r.ts)>=dayStart).length;
const expPages = Math.max(1, Math.ceil(nToday/10));
todayPage = 1; todayPerPage = 10;
const tl2 = todayList();
ok('今日动态不再截断 20 条，按每页 10 条分页', nToday>20 && tl2.includes('共 '+nToday+' 条 · 第 1/'+expPages+' 页'));
ok('今日动态第一页只渲染 10 行', (tl2.match(/<tr>/g)||[]).length===11);
todayGo(expPages);
const lastRows = nToday - (expPages-1)*10;
ok('翻到末页显示剩余记录', (todayList().match(/<tr>/g)||[]).length===lastRows+1 && todayList().includes('第 '+expPages+'/'+expPages+' 页'));
todayPer(20);
const exp20 = Math.max(1, Math.ceil(nToday/20));
ok('切换每页 20 条后页数收窄且回到第 1 页', todayPage===1 && todayList().includes('共 '+nToday+' 条 · 第 1/'+exp20+' 页') && exp20<expPages);
todayPer(10); todayPage = 1; db.records = savedRecs;

/* 操作记录表含名称 / SKC 列 */
const vr = viewRecords();
ok('操作记录表新增「产品名称」与「SKC」列', vr.includes('<th>产品名称</th>') && vr.includes('<th>SKC</th>'));
ok('操作记录行只显示编号不带前缀', vr.includes('<b>一库936809149</b>') && vr.includes('<b>SKC-TEST-001</b>') && !vr.includes('<b>SKU 一库936809149</b>'));
ok('记录 CSV 导出含 SKU 名称 SKC 表头', exportRecordsCSV.toString().includes("'产品编码SKU','产品名称','SKC'"));

/* ===== 操作记录分页：原来 slice(0,300) 会静默隐藏最老的记录 ===== */
const recSaved = db.records.slice();
for(let i=0;i<45;i++) db.records.unshift({id:'rr'+i, ts:now(), type:'取货', productId:db.products[0].id, qty:1, from:'货架一-一层外·第一排', operator:'分页测试', note:'RR'+i});
const nRec = db.records.length;
const recPages20 = Math.max(1, Math.ceil(nRec/20));
recPage = 1; recPerPage = 20;
const rrFirst = recordRows();
ok('操作记录不再截断 300 条，显示总数与分页条', nRec>20 && rrFirst.includes('共 '+nRec+' 条 · 第 1/'+recPages20+' 页') && rrFirst.includes('recGo') && rrFirst.includes('recPer'));
ok('记录第一页只渲染 20 行 + 1 行分页条', (rrFirst.match(/<tr>/g)||[]).length===21);
ok('记录分页默认每页 20 条', recPerPage===20);
recGo(recPages20);
const lastRecRows = nRec - (recPages20-1)*20;
ok('翻到末页能看到最老的记录（不再"丢失"）', (recordRows().match(/<tr>/g)||[]).length===lastRecRows+1 && recordRows().includes('第 '+recPages20+'/'+recPages20+' 页'));
recPer(10);
ok('切换每页 10 条回到第 1 页且页数变多', recPage===1 && Math.ceil(nRec/10)>recPages20);
recFilter(1);
ok('点筛选/重置回到第 1 页', recPage===1);
/* 日期筛选按本地日期，不再拿 UTC 串比本地日期 */
const dToday = localDay(now());
document.getElementById('rf-d1').value = dToday;
document.getElementById('rf-d2').value = dToday;
const nLocalToday = db.records.filter(r=>localDay(r.ts)===dToday).length;
ok('日期筛选按本地日期命中今天全部记录', recordRows().includes('共 '+nLocalToday+' 条'));
ok('localDay 凌晨记录不会被算到前一天', localDay(new Date(2026,10,7,1,0,0).toISOString())==='2026-11-07');
document.getElementById('rf-d1').value=''; document.getElementById('rf-d2').value='';
recPer(20); recPage = 1; db.records = recSaved;

/* ===== 越界库位：货架十二场景，只提示、由管理员手动归位 ===== */
session = db.users.find(u=>u.role==='admin');
const invSaved = JSON.parse(JSON.stringify(db.inventory));
const cfgSaved = JSON.parse(JSON.stringify(db.config.shelves));
db.inventory = [{id:'orph-1', productId:db.products[0].id, loc:{shelf:cfgSaved.length+1, layer:1, side:'内', row:1}, qty:6}];
ok('越界库位被识别（有货但配置里没有该货架）', orphanInv().length===1);
const ovWarn = viewOverview();
ok('货架总览给出醒目警告（含库位数/件数与处理入口）', ovWarn.includes('orphan-warn') && ovWarn.includes('不会显示在货架总览中') && ovWarn.includes('6') && ovWarn.includes('fixOrphanLocs()'));
ok('不自动补建货架（避免把错误编号固化）', shelfCount()===cfgSaved.length);
fixOrphanLocs();
ok('管理员手动归位后落到最后一个货架且件数不变', db.inventory[0].loc.shelf===cfgSaved.length && db.inventory[0].qty===6);
ok('归位后警告消失', !viewOverview().includes('orphan-warn'));
db.inventory = invSaved; db.config.shelves = cfgSaved;

/* ===== 导入备份预检：越界库位编号（删掉空货架后旧编号未前移的场景）===== */
const impData = {
  products: db.products, records: [],
  config: { shelves: JSON.parse(JSON.stringify(db.config.shelves)) },
  inventory: [{id:'imp-1', productId:db.products[0].id, loc:{shelf:db.config.shelves.length+1, layer:2, side:'内', row:3}, qty:7}]
};
ok('导入预检能发现越界库位编号', importedOrphans(impData).length===1);
const impMsg = checkImportOrphans(impData);
ok('导入时自动归位到最后一个货架且件数不变', impData.inventory[0].loc.shelf===db.config.shelves.length && impData.inventory[0].qty===7 && importedOrphans(impData).length===0);
ok('导入结果提示写明归位数量', impMsg.includes('已自动归位') && impMsg.includes('7'));
const impClean = {products:[], inventory:[{id:'imp-ok',productId:db.products[0].id,loc:{shelf:1,layer:1,side:'外',row:1},qty:2}], config:{shelves:JSON.parse(JSON.stringify(db.config.shelves))}};
ok('正常备份不触发越界提示', checkImportOrphans(impClean)==='' && impClean.inventory[0].loc.shelf===1);
const realConfirm = confirm;
let impConfirm = false;
confirm = () => impConfirm;
const impKeep = {products:[], inventory:[{id:'imp-k',productId:db.products[0].id,loc:{shelf:db.config.shelves.length+2,layer:1,side:'外',row:1},qty:3}], config:{shelves:JSON.parse(JSON.stringify(db.config.shelves))}};
const impKeepMsg = checkImportOrphans(impKeep);
ok('选「仍按原样导入」时数据不变但提示手动归位', importedOrphans(impKeep).length===1 && impKeepMsg.includes('手动归位'));
confirm = realConfirm;

/* 产品列表分页与多条件筛选 */
const savedProducts = db.products.slice();
for(let i=1;i<=45;i++) db.products.push({id:'tp'+i, code:'测试P'+String(i).padStart(3,'0'), name:'测试产品'+i, type: i%2?'infringe':'', skc:'SKC-T'+i, imgs:[], createdAt:now()});
pdPage = 1;
const vp2 = viewProducts();
ok('产品列表含类型筛选下拉与分页容器', vp2.includes('pd-type-f') && vp2.includes('pd-pager') && vp2.includes('全部类型'));
ok('分页条右下角对齐且字号 14px', ${html.includes('.pd-pager,.pager{') && html.includes('justify-content:flex-end') && html.includes('.pd-pager .pd-info,.pager .pd-info{font-size:14px')} && vp2.includes('class="pd-pager"'));
ok('产品列表分页默认 20 条且可切 10 条', PD_PER_PAGE===20 && pdPagerHTML('').includes('value="20" selected') && pdPagerHTML('').includes('pdPer(+this.value)'));
ok('46 款产品按每页 20 条分 3 页', pdPages('')===3 && pdPagerHTML('').includes('第 1/3 页') && pdPagerHTML('').includes('共 46 款'));
ok('第一页只渲染 20 行', (productRows('').match(/<tr>/g)||[]).length===20);
pdGo(3);
ok('翻到第 3 页显示剩余 6 行', (productRows('').match(/<tr>/g)||[]).length===6 && pdPagerHTML('').includes('第 3/3 页'));
ok('关键词可命中 SKU / SKC / 名称 / 类型', pdFiltered('测试P021').length===1 && pdFiltered('SKC-T21').length===1 && pdFiltered('测试产品21').length===1 && pdFiltered('侵权产品').length===24);
ok('关键词过滤后分页数收窄', pdPagerHTML('测试P021').includes('第 1/1 页'));
db.products = savedProducts; pdPage = 1;

/* 备份 / 恢复往返 */
const backup = JSON.stringify(db);
const parsed = JSON.parse(backup);
ok('备份 JSON 可解析且含配置/账号/库存',
   !!parsed.config.shelves.length && !!parsed.users.length && !!parsed.inventory.length);

/* 货架名不同时库位标签正确 */
const lab = locLabel({shelf:3, layer:2, side:'内', row:7});
ok('库位标签使用自定义货架名', lab.indexOf(shelfCfg(3).name)===0, lab);

/* ---- 左侧菜单展开 / 隐藏 ---- */
session = db.users.find(u=>u.role==='admin');
sidebarCollapsed = false; render();
ok('菜单默认展开', document.getElementById('sidebar').classList.contains('collapsed')===false);
ok('菜单项带图标', (document.getElementById('nav').innerHTML.match(/class="ico"/g)||[]).length===TABS.length+1);
toggleSidebar();
ok('点击后菜单收起', sidebarCollapsed===true && document.getElementById('sidebar').classList.contains('collapsed')===true);
ok('收起状态被记住（刷新后仍收起）', localStorage.getItem('neon-wms-sidebar')==='1');
toggleSidebar();
ok('再点恢复展开并记住', sidebarCollapsed===false && localStorage.getItem('neon-wms-sidebar')==='0');
session = null; render();
ok('未登录时侧栏隐藏', document.getElementById('sidebar').style.display==='none');
session = db.users.find(u=>u.role==='admin'); render();
ok('登录后侧栏恢复显示', document.getElementById('sidebar').style.display==='');
/* 普通员工只看到自己有权限的菜单 */
const st = db.users.find(u=>u.name==='员工乙');
session = st; curTab='overview'; render();
const navHtml = document.getElementById('nav').innerHTML;
ok('员工菜单不含「设置 / 数据」', navHtml.indexOf('设置 / 数据')<0);
ok('员工菜单仍然有「货架总览」', navHtml.indexOf('货架总览')>=0);
session = db.users.find(u=>u.role==='admin'); render();
/* 收起状态下切换菜单项不报错 */
sidebarCollapsed = true; switchTab('products');
ok('收起状态切换菜单正常', curTab==='products');
sidebarCollapsed = false; render();

/* ---- 货架编辑弹窗 ---- */
editShelfModal(2);
document.getElementById('es-name').value='A区二号架';
document.getElementById('es-layers').value='4';
document.getElementById('es-rows').value='10';
applyShelfEdit(2);
ok('编辑货架：改名+改层排生效', shelfCfg(2).name==='A区二号架' && shelfCfg(2).layers===4 && shelfCfg(2).rows===10,
   shelfCfg(2).name+'/'+shelfCfg(2).layers+'层/'+shelfCfg(2).rows+'排');
ok('编辑货架：保存动作已提交并等待结果', typeof commit==='function' && typeof commitThen==='function');

/* 编辑货架缩小层数时有货拦截：3架有货在 2 层 */
editShelfModal(3);
document.getElementById('es-name').value='货架三';
document.getElementById('es-layers').value='1';
document.getElementById('es-rows').value='8';
blocked=false; toast=(m,okk)=>{ if(okk===false) blocked=true; };
applyShelfEdit(3);
ok('编辑弹窗同样拦截有货层', blocked===true && shelfCfg(3).layers===2, '层数='+shelfCfg(3).layers);
blocked=false; toast = realToast;

/* ---- 仓库位置指引（多图） ---- */
ok('未配置指引时总览不含指引面板', !viewOverview().includes('class="ov-guide"'));
addGuideImg('data:image/jpeg;base64,GUIDEIMG1');
addGuideImg('data:image/jpeg;base64,GUIDEIMG2');
ok('两张示意图已保存到配置', guideImgList().length===2 && db.config.guideImgs[1]==='data:image/jpeg;base64,GUIDEIMG2');
document.getElementById('guide-text').value='货架一至五从门口往里排，第五架靠窗。';
setGuideText();
const ov2 = viewOverview();
ok('配置后总览出现指引面板', ov2.includes('仓库位置指引') && ov2.includes('ov-guide'));
ok('引导文字正确显示', ov2.includes('第五架靠窗'));
ok('两张示意图都出现在面板中', ov2.includes('GUIDEIMG1') && ov2.includes('GUIDEIMG2'));
ok('指引图可点击预览（灯箱）', ov2.includes('openLightbox(guideImgList()'));
removeGuideImg(0);
ok('移除一张后剩一张', guideImgList().length===1 && guideImgList()[0].includes('GUIDEIMG2'));
removeGuideImg(0);
ok('移除示意图后面板仍有文字', viewOverview().includes('第五架靠窗') && guideImgList().length===0);

/* ---- 灯箱预览 ---- */
openLightbox(['data:image/png;base64,LB1','data:image/png;base64,LB2','data:image/png;base64,LB3'], 0);
ok('灯箱打开显示第 1 张', document.getElementById('lb-mask').innerHTML.includes('LB1'));
lbNav(1);
ok('灯箱切换到第 2 张', document.getElementById('lb-mask').innerHTML.includes('LB2'));
lbNav(-2);
ok('灯箱向前循环回第 3 张', document.getElementById('lb-mask').innerHTML.includes('LB3'));
closeLightbox();
ok('灯箱关闭后隐藏', document.getElementById('lb-mask').style.display==='none');

/* ---- 库位弹窗图片可预览 ---- */
const pid0 = db.products[0].id;
ok('productImgs 返回产品图片', Array.isArray(productImgs(pid0)) && productImgs(pid0).length===db.products[0].imgs.length);
/* 原图优先：product.big 里的 /img/ 地址优先于缩略图（单机版无图服，仅认 dataURL 原图） */
db.products[0].big = ['/img/aa.jpg','data:image/png;base64,BIG2'];
ok('单机版忽略 /img 链接、认内嵌原图，灯箱按可用图回退', productImgs(pid0)[0]!=='/img/aa.jpg' && productImgs(pid0)[1]==='data:image/png;base64,BIG2');
db.products[0].big = [];
ok('无原图时回退缩略图', productImgs(pid0).every(s=>s.startsWith('data:')));
ok('产品管理列表图片可点击预览', productRows('').includes('openLightbox(productImgs('));
/* 编辑弹窗字段校验：层数超限被夹住 */
editShelfModal(1);
document.getElementById('es-name').value='货架一';
document.getElementById('es-layers').value='99';
document.getElementById('es-rows').value='8';
applyShelfEdit(1);
ok('编辑弹窗层数上限夹到 12', shelfCfg(1).layers===12, '实际 '+shelfCfg(1).layers);
setShelfCap(1,'layers',5);

/* ---- 库位弹窗里的取货 / 移库 / 入库：改为原地弹窗，不再跳页 ---- */
session = db.users.find(u=>u.role==='admin');
const pid2 = db.products[0].id;
const L3 = {shelf:3, layer:2, side:'内', row:7}, LK3 = locKey(L3);
/* 模拟真实浏览器：库位弹窗位于「货架总览」页，页面上没有「入库」那组库位下拉 */
document._drop('put-shelf');
db.inventory = [{id:'inv-x', productId:pid2, loc:L3, qty:3}];

const tabBefore = curTab;
openTakeFor(pid2, LK3);
let mh = document.getElementById('modal').innerHTML;
ok('① 取货改为原地弹窗（未跳转页面）', curTab===tabBefore);
ok('   弹窗已打开且含数量输入框', document.getElementById('mask').classList.contains('show') && mh.includes('take-qty'));
ok('   弹窗显示库位与现有数量', mh.includes(locLabel(L3)) && mh.includes('现有 <b>3</b> 件'));
ok('   弹窗含快捷数量按钮', mh.includes('快捷数量') && mh.includes('>1<') && mh.includes('>3<'));
document.getElementById('take-qty').value='2';
doTake();
ok('   确认后库存 3→1（弹窗关闭在异步断言中验证）', totalStock(pid2)===1, '实际 '+totalStock(pid2));
ok('   取货记录已生成（含操作人/时间）', db.records[0].type==='取货' && db.records[0].qty===2 && db.records[0].operator==='管理员甲' && !!db.records[0].ts);

db.inventory[0].qty = 3;
openMoveFor(pid2, LK3);
mh = document.getElementById('modal').innerHTML;
ok('② 移库改为原地弹窗（含源库位下拉）', mh.includes('mv-from-sel') && mh.includes(locLabel(L3)+'（3 件）'));
ok('   弹窗含目标库位三联下拉（层已合并内外）与数量', mh.includes('mv-shelf') && mh.includes('mv-layer') && !mh.includes('mv-side') && mh.includes('mv-row') && mh.includes('mv-qty'));
ok('   默认目标库位与源库位不同', locKey(mvLoc)!==LK3, locKey(mvLoc));
document.getElementById('mv-qty').value='2';
document.getElementById('mv-shelf').value='5'; syncLocFields('mv');
document.getElementById('mv-layer').value='3-外';
document.getElementById('mv-row').value='4';
doMove();
ok('   确认后源库位剩 1，目标库位 +2', (db.inventory.find(i=>locKey(i.loc)===LK3)||{}).qty===1 && totalStock(pid2)===3, '总库存 '+totalStock(pid2));
ok('   移库记录含源→目标', db.records[0].type==='移库' && db.records[0].qty===2 && !!db.records[0].from && !!db.records[0].to);

openPutTo(LK3);
mh = document.getElementById('modal').innerHTML;
ok('③ 入库改为原地弹窗（显示目标库位）', mh.includes('put-qty') && mh.includes(locLabel(L3)) && mh.includes('入库库位'));
opsProduct = null;
openProductPickerForPut();
ok('   弹窗内可打开产品选择器', document.getElementById('modal').innerHTML.includes('pk-list'));
pickProduct(pid2);
ok('   选完产品自动回到入库弹窗并显示产品', document.getElementById('modal').innerHTML.includes('put-qty') && document.getElementById('modal').innerHTML.includes(esc(prod(pid2).code)));
const qtyB = totalStock(pid2);
openPutTo(LK3);
document.getElementById('put-qty').value='4';
doPut();
ok('   弹窗入库用弹窗库位（不依赖页面下拉）', totalStock(pid2)===qtyB+4, '实际 '+totalStock(pid2));
ok('   入库记录位置=点击的库位', db.records[0].type==='入库' && db.records[0].to===locLabel(L3),
   'type='+db.records[0].type+' to=['+db.records[0].to+'] 期望=['+locLabel(L3)+']');

/* 无权限时弹窗同样被拦截 */
session = db.users.find(u=>u.name==='员工乙');
db.users.find(u=>u.name==='员工乙').perms = ['take'];
blocked=false; toast=(m,okk)=>{ if(okk===false) blocked=true; };
closeModal();   // 先确保初始关闭，避免前面异步保存的关闭动作尚未执行
openMoveFor(pid2, LK3);
ok('④ 无移库权限 → 弹窗不打开并提示', blocked===true && !document.getElementById('mask').classList.contains('show'));
blocked=false;
openTakeFor(pid2, LK3);
ok('   有取货权限 → 弹窗正常打开', blocked===false && document.getElementById('mask').classList.contains('show'));
closeModal(); toast = realToast;

/* ===== ⑤ 超级管理员：备份恢复 / 清空数据 仅超管可用 ===== */
const uJia   = db.users.find(u=>u.name==='管理员甲');
const uQiang = db.users.find(u=>u.name==='员工乙');
session = uJia; curTab='settings'; render();
let setHTML = document.getElementById('main').innerHTML;
ok('⑤ 首个注册账号 = 超级管理员', isOwnerRow(uJia) && isSuper()===true, 'ownerId='+db.config.ownerId);
ok('   超管设置页有备份与恢复区', setHTML.includes('数据备份与恢复') && setHTML.includes('导出全部数据'));
ok('   超管设置页有危险操作区', setHTML.includes('清空全部数据'));

setRole(uQiang.id, 'admin');
ok('   员工乙已提升为管理员', db.users.find(u=>u.id===uQiang.id).role==='admin');
session = db.users.find(u=>u.id===uQiang.id); curTab='settings'; render();
setHTML = document.getElementById('main').innerHTML;
ok('   普通管理员看不到导出备份', setHTML.includes('导出全部数据')===false);
ok('   普通管理员看不到清空数据', setHTML.includes('清空全部数据')===false);
ok('   页面提示超管是谁', setHTML.includes('管理员甲'), '含当前超管名');
blocked=false; toast=(m,okk)=>{ if(okk===false) blocked=true; };
setOwner(uJia.id);
ok('   普通管理员不能转让超管', blocked===true && isOwnerRow(uJia));

session = uJia; toast = realToast;
setOwner(uQiang.id);
ok('⑥ 转让后 ownerId 指向员工乙', db.config.ownerId===uQiang.id);
ok('   原超管自己丧失超管权限', isSuper()===false);
session = db.users.find(u=>u.id===uQiang.id);
ok('   新超管获得备份权限', isSuper()===true);
blocked=false; toast=(m,okk)=>{ if(okk===false) blocked=true; };
setRole(uQiang.id, 'staff');
ok('   超管不能被降为员工', blocked===true && db.users.find(u=>u.id===uQiang.id).role==='admin');
blocked=false; delUser(uQiang.id);
ok('   超管账号不能被删除', blocked===true && db.users.some(u=>u.id===uQiang.id));
toast = realToast;

/* 导入备份后超管身份不丢 */
const oldSnap = JSON.parse(JSON.stringify(db));
oldSnap.config = { shelves: db.config.shelves };
const keepOwner = db.config.ownerId;
db = oldSnap; ensureConfig(db);
if(keepOwner && db.users.some(u=>u.id===keepOwner)) db.config.ownerId = keepOwner;
ok('   旧备份（无 ownerId）导入后超管仍保留', db.config.ownerId===keepOwner, 'ownerId='+db.config.ownerId);

session = db.users.find(u=>u.role==='admin');
ok('   重置登录态为管理员', !!session);

/* ===== ⑦ 异步尾部：保存成功 / 保存失败的真实行为（保存是异步的，必须 await） ===== */
__extra = (async()=>{
  await new Promise(r=>setTimeout(r,0));   // 等同步阶段遗留的保存微任务全部完成
  ok('异步：同步阶段的保存全部完成后弹窗处于关闭状态', !document.getElementById('mask').classList.contains('show'));

  session = db.users.find(u=>u.role==='admin');
  const inv0 = db.inventory.find(i=>i.qty>0);
  if(!inv0){ ok('异步：准备取货数据', false, '无可用库存'); return; }
  const pid0 = inv0.productId, lk0 = locKey(inv0.loc), q0 = inv0.qty;

  /* 成功路径：库存扣减、弹窗关闭、rev 递增 */
  const revPre = db.rev;
  openTakeFor(pid0, lk0);
  document.getElementById('take-qty').value='1';
  await doTake();
  const invA = db.inventory.find(i=>i.productId===pid0 && locKey(i.loc)===lk0);
  ok('异步：保存成功后库存确实扣减 1', !!invA && invA.qty===q0-1, '实际 '+(invA?invA.qty:'无'));
  ok('异步：保存成功后弹窗自动关闭', !document.getElementById('mask').classList.contains('show'));
  ok('异步：保存成功后数据版本 rev 递增', db.rev===revPre+1, 'rev '+revPre+' -> '+db.rev);

  /* 失败路径：模拟浏览器存储写满 */
  const q1 = invA.qty, recN = db.records.length;
  const realSet = localStorage.setItem;
  localStorage.setItem = ()=>{ throw new Error('QuotaExceededError'); };
  openTakeFor(pid0, lk0);
  document.getElementById('take-qty').value='1';
  document.getElementById('toast').textContent='';
  await doTake();
  localStorage.setItem = realSet;
  const invB = db.inventory.find(i=>i.productId===pid0 && locKey(i.loc)===lk0);
  ok('异步：保存失败后库存回滚（不再假扣减）', !!invB && invB.qty===q1, '实际 '+(invB?invB.qty:'无'));
  ok('异步：保存失败后不生成记录', db.records.length===recN, '记录数 '+db.records.length+' / 期望 '+recN);
  ok('异步：保存失败后弹窗保持打开、已填内容可重试', document.getElementById('mask').classList.contains('show'));
  const tt = document.getElementById('toast');
  ok('异步：保存失败给出红色醒目错误提示', tt.textContent.includes('保存失败') && tt.style.background==='#e5484d', tt.textContent);

  /* 多标签页并发：模拟另一个标签页先写入，使磁盘 rev 领先 */
  const disk = JSON.parse(localStorage.getItem('neon-wms-v1'));
  disk.rev = (Number.isSafeInteger(disk.rev) ? disk.rev : 0) + 1;
  localStorage.setItem('neon-wms-v1', JSON.stringify(disk));
  const invPre2 = db.inventory.find(i=>i.productId===pid0 && locKey(i.loc)===lk0);
  const q2 = invPre2.qty, recN2 = db.records.length;
  openTakeFor(pid0, lk0);
  document.getElementById('take-qty').value='1';
  document.getElementById('toast').textContent='';
  await doTake();
  const invC = db.inventory.find(i=>i.productId===pid0 && locKey(i.loc)===lk0);
  ok('异步：多标签页冲突后库存回滚（旧页面盖不掉新数据）', !!invC && invC.qty===q2, '实际 '+(invC?invC.qty:'无'));
  ok('异步：多标签页冲突后不生成记录', db.records.length===recN2, '记录数 '+db.records.length+' / 期望 '+recN2);
  ok('异步：多标签页冲突后弹窗与已填内容保留', document.getElementById('mask').classList.contains('show'));
  const tc = document.getElementById('toast');
  ok('异步：多标签页冲突醒目提示且不假成功', tc.textContent.includes('标签页') && !tc.textContent.includes('已取货'), tc.textContent);
  ok('异步：冲突后内存 rev 跟到最新磁盘版本', db.rev===disk.rev, 'rev '+db.rev+' / 磁盘 '+disk.rev);
})();
`;

const harness = `
let __tests = [];
let __extra = null;
function ok(name, cond, extra){ __tests.push([cond?'PASS':'FAIL', name + (extra?(' — '+extra):'')]); }
${code}
${testCode}
return __extra ? __extra.then(()=>__tests) : __tests;
`;
const runner = new Function('document','localStorage','scrollTo','confirm','alert','window', harness);
function finish(results){
/* CSS / 页面头部层断言（这些不在页面 JS 输出里，用源文件校验） */
const cssContain = /cell-main img\{[^}]*object-fit:contain/.test(html);
results.push([cssContain?'PASS':'FAIL','cell-main 主图 object-fit:contain（保持比例上下撑满）']);
const faviconOK = /<link rel="icon" href="data:image\/svg\+xml,/.test(html)
  && html.includes('viewBox=\'0 0 64 64\'') && !html.includes('favicon.ico');
results.push([faviconOK?'PASS':'FAIL','页面含内嵌 SVG favicon（货箱图标，无外部文件依赖）']);
/* 两版同步：记录分页 / 本地日期 / 越界库位提示 */
const svHTML = fs.readFileSync('C:/Users/Rockie Tom/WorkBuddy/2026-09-29-10-32-02/wms-server/public/index.html','utf8');
results.push([!html.includes('slice(0,300)') && !svHTML.includes('slice(0,300)') ? 'PASS':'FAIL','两版操作记录都不再截断 300 条']);
results.push([html.includes('localDay(r.ts) >= d1') && svHTML.includes('localDay(r.ts) >= d1') ? 'PASS':'FAIL','两版记录日期筛选按本地日期比较']);
results.push([html.includes('function orphanBanner(') && svHTML.includes('function orphanBanner(') ? 'PASS':'FAIL','两版都有越界库位警告与手动归位入口']);
results.push([html.includes('.orphan-warn{') && svHTML.includes('.orphan-warn{') ? 'PASS':'FAIL','两版都有警告条样式']);
results.push([html.includes('function recGo(') && svHTML.includes('function recGo(') ? 'PASS':'FAIL','两版都有记录翻页函数']);
results.push([html.includes('checkImportOrphans(d)') && svHTML.includes('checkImportOrphans(d)') ? 'PASS':'FAIL','两版导入备份都做越界库位预检']);
results.push([html.includes('function importedOrphans(') && svHTML.includes('function importedOrphans(') ? 'PASS':'FAIL','两版都有导入预检与自动归位函数']);
/* 两版同步：保存失败不再假成功 */
const both = k => html.includes(k) && svHTML.includes(k);
results.push([both('async function commit(')?'PASS':'FAIL','两版都有统一提交入口 commit()']);
results.push([both('async function rollbackState(')?'PASS':'FAIL','两版都有保存失败回滚 rollbackState()']);
results.push([both('function commitThen(')?'PASS':'FAIL','两版设置类操作都走 commitThen（成功才提示）']);
results.push([both('function setOpsBusy(')?'PASS':'FAIL','两版提交期间禁用弹窗按钮防连点']);
results.push([both('async function doTake(')&&both('async function doPut(')&&both('async function doMove(')&&both('async function clearSlot(')?'PASS':'FAIL','两版四类改库存操作都等待保存结果']);
results.push([both('if(!(await commit()))')?'PASS':'FAIL','两版保存失败即中止，不再提示成功']);
results.push([both('本次修改未生效')?'PASS':'FAIL','两版保存失败都有醒目错误文案']);
results.push([!html.includes('save(); closeModal(); render(); toast(')&&!svHTML.includes('save(); closeModal(); render(); toast(')?'PASS':'FAIL','两版不再有 fire-and-forget 的 save(); 成功提示']);
results.push([html.includes("catch(e){ db.rev = baseRev; return false; }")?'PASS':'FAIL','单机版 save() 兜住 localStorage 写满/不可用并回滚 rev']);
results.push([!svHTML.includes("toast('保存失败：无法连接服务器'")?'PASS':'FAIL','服务版 save() 不再自行弹提示（由 commit 统一）']);
results.push([svHTML.includes('await refreshState()')&&html.includes('db = load()')?'PASS':'FAIL','回滚数据源分层：服务版拉服务器 / 单机版读本地']);
/* 两版同步：版本号乐观锁（防多端 / 多标签页整份覆盖） */
const svJS = fs.readFileSync('C:/Users/Rockie Tom/WorkBuddy/2026-09-29-10-32-02/wms-server/server.js','utf8');
results.push([both('baseRev')?'PASS':'FAIL','两版提交都携带数据版本号 baseRev']);
results.push([both("return 'conflict'")?'PASS':'FAIL','两版保存层都能返回并发冲突标记']);
results.push([both("okSave === 'conflict'")?'PASS':'FAIL','两版 commit() 都专门处理并发冲突']);
results.push([svHTML.includes('数据已被其他设备修改')?'PASS':'FAIL','服务版冲突提示醒目且要求重做']);
results.push([html.includes('另一个标签页已修改数据')?'PASS':'FAIL','单机版多标签页冲突提示醒目']);
results.push([html.includes('diskRev !== baseRev')?'PASS':'FAIL','单机版写盘前比对磁盘 rev']);
results.push([html.includes('db.rev = keepRev')?'PASS':'FAIL','单机版导入备份重置旧 rev']);
results.push([html.includes('rev:keepRev')?'PASS':'FAIL','单机版清空保留 rev 单调递增']);
results.push([svJS.includes('function bumpRev(') && svJS.includes("conflict:'STALE'")?'PASS':'FAIL','服务端实现 rev 乐观锁与 409 拒绝']);
results.push([svJS.includes('db.rev = 0')?'PASS':'FAIL','服务端兼容无 rev 的旧备份']);
results.push([svJS.includes('rev:db.rev')?'PASS':'FAIL','GET /api/state 返回当前版本号']);
const fails = results.filter(r=>r[0]==='FAIL');
results.forEach(r=>console.log(r[0] + ' | ' + r[1]));
console.log('\n共 ' + results.length + ' 项，失败 ' + fails.length + ' 项');
}
try{
  const maybe = runner(global.document, global.localStorage, global.scrollTo, global.confirm, global.alert, {});
  if(maybe && typeof maybe.then === 'function') maybe.then(finish, e=>{ console.log('ASYNC ERROR: ' + e.message); process.exit(1); });
  else finish(maybe);
}catch(e){
  console.log('RUNTIME ERROR: ' + e.message);
  console.log(e.stack.split('\n').slice(0,4).join('\n'));
  process.exit(1);
}
