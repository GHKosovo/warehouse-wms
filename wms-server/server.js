/* ============================================================
   立飞志仓库管理系统 - 服务端（零依赖，Node 18+ 可运行）
   - 账号/登录/会话（httpOnly Cookie，30 天保持登录）
   - 数据统一存储在 data/db.json（含库存、记录、货架配置、账号）
   ============================================================ */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 8223;
const DATA_DIR  = process.env.DATA_DIR  || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'db.json');
const IMG_DIR   = path.join(DATA_DIR, 'imgs');   // 产品原图（方案B：图片存文件，JSON 只存缩略图+链接）
const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_DAYS = 30;
try{ fs.mkdirSync(IMG_DIR, {recursive:true}); }catch(e){}

const ALL_PERMS = ['take','put','move','products','records','settings'];
const DEFAULT_STAFF_PERMS = ['take','put','records'];

function defaultShelves(){
  const CN = ['零','一','二','三','四','五','六','七','八','九','十'];
  return [1,2,3,4,5].map(n=>({
    id: crypto.randomBytes(6).toString('hex'),
    name:'货架'+CN[n], layers:5, rows:8
  }));
}

let db = null;
function loadDb(){
  try{ db = JSON.parse(fs.readFileSync(DATA_FILE,'utf8')); }catch(e){ db = null; }
  if(!db || typeof db !== 'object') db = {};
  db.products  = Array.isArray(db.products)  ? db.products  : [];
  db.inventory = Array.isArray(db.inventory) ? db.inventory : [];
  db.records   = Array.isArray(db.records)   ? db.records   : [];
  db.users     = Array.isArray(db.users)     ? db.users     : [];
  db.sessions  = (db.sessions && typeof db.sessions==='object') ? db.sessions : {};
  if(!db.config || !Array.isArray(db.config.shelves) || !db.config.shelves.length)
    db.config = { shelves: defaultShelves() };
  /* 超级管理员（owner）：首个注册的管理员账号。仅此账号可备份导入 / 清空数据 / 转让 */
  if(!db.config.ownerId || !db.users.some(u=>u.id===db.config.ownerId)){
    const byTime = (a,b)=>String(a.createdAt||'').localeCompare(String(b.createdAt||''));
    const admins = db.users.filter(u=>u.role==='admin').sort(byTime);
    const owner = admins[0] || db.users.slice().sort(byTime)[0];
    db.config.ownerId = owner ? owner.id : '';
  }
  /* 业务数据版本（乐观锁）：旧备份 / 首次启动一律从 0 起 */
  if(!Number.isSafeInteger(db.rev) || db.rev < 0) db.rev = 0;
}
function saveDb(){
  try{ fs.mkdirSync(DATA_DIR, {recursive:true}); }catch(e){}
  const now = Date.now();
  for(const t in db.sessions){ if(db.sessions[t].exp < now) delete db.sessions[t]; }
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DATA_FILE);   // 原子写入，断电不会损坏数据
}
/* 只有会改变 /api/state 覆盖范围（products/inventory/records/config）的写操作才递增 rev。
   登录/登出/注册/账号权限/图片上传不递增：它们不写这些字段，也不会被 state POST 覆盖。 */
function bumpRev(){ db.rev = (Number.isSafeInteger(db.rev) ? db.rev : 0) + 1; }
/* 客户端提交时回传它读到的 rev；不一致则 409 拒绝且不落盘。
   Node 单线程，从判断到写入之间没有 await，两个并发请求天然不会交错。 */
function rejectStale(res, body){
  if(!Number.isSafeInteger(body.baseRev)){
    json(res,409,{error:'页面版本过旧，请刷新页面后重试', conflict:'NO_REV', rev:db.rev});
    return true;
  }
  if(body.baseRev !== db.rev){
    json(res,409,{error:'数据已被其他人修改，本次操作未生效，请确认后重做一次', conflict:'STALE', rev:db.rev});
    return true;
  }
  return false;
}
loadDb();

const hash = (salt, pass) => crypto.createHash('sha256').update(salt + ':' + pass).digest('hex');
const isSuper = u => !!(u && db.config && db.config.ownerId === u.id);
const publicUser = u => ({id:u.id, name:u.name, role:u.role, super:isSuper(u), perms:(u.perms||[]).slice(), createdAt:u.createdAt});

function parseCookies(req){
  const out = {};
  (req.headers.cookie||'').split(';').forEach(p=>{
    const i = p.indexOf('=');
    if(i>0) out[p.slice(0,i).trim()] = decodeURIComponent(p.slice(i+1).trim());
  });
  return out;
}
function currentUser(req){
  const tok = parseCookies(req)['wms_sid'];
  if(!tok) return null;
  const s = db.sessions[tok];
  if(!s || s.exp < Date.now()) return null;
  return db.users.find(u=>u.id===s.uid) || null;
}
function json(res, code, obj, cookie){
  const headers = {'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store'};
  if(cookie) headers['Set-Cookie'] = cookie;
  res.writeHead(code, headers);
  res.end(JSON.stringify(obj));
}
function readBody(req){
  return new Promise((resolve,reject)=>{
    const chunks=[]; let size=0;
    req.on('data', c=>{
      size += c.length;
      if(size > 100*1024*1024){ reject(new Error('body too large')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', ()=>{
      try{ resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}')); }
      catch(e){ resolve(null); }
    });
    req.on('error', reject);
  });
}
const sessionCookie = tok => `wms_sid=${tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS*86400}`;
const CLEAR_COOKIE  = 'wms_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0';
function newSession(uid){
  const tok = crypto.randomBytes(24).toString('hex');
  db.sessions[tok] = { uid, exp: Date.now() + SESSION_DAYS*864e5 };
  return tok;
}

const MIME = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg',
  '.svg':'image/svg+xml','.ico':'image/x-icon','.webmanifest':'application/manifest+json','.webp':'image/webp'};

const server = http.createServer(async (req,res)=>{
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try{
    /* ================= API ================= */
    if(p.startsWith('/api/')){
      const body = (req.method==='POST') ? await readBody(req) : null;
      if(body === null && req.method==='POST') return json(res,400,{error:'请求格式错误'});

      /* ---- 注册 / 登录 / 登出 / 会话 ---- */
      if(p==='/api/register' && req.method==='POST'){
        const name = String(body.name||'').trim();
        const password = String(body.password||'');
        if(!name || !password) return json(res,400,{error:'请填写姓名和密码'});
        if(name.length>20) return json(res,400,{error:'姓名过长'});
        if(db.users.some(u=>u.name===name)) return json(res,400,{error:'该姓名已注册'});
        const first = db.users.length===0;
        const salt = crypto.randomBytes(8).toString('hex');
        const u = { id: crypto.randomBytes(8).toString('hex'), name, salt, pass: hash(salt,password),
          role: first?'admin':'staff',
          perms: first? ALL_PERMS.slice() : DEFAULT_STAFF_PERMS.slice(),
          createdAt: new Date().toISOString() };
        db.users.push(u);
        if(first) db.config.ownerId = u.id;   // 首个账号 = 超级管理员
        const tok = newSession(u.id); saveDb();
        return json(res,200,{user:publicUser(u), first}, sessionCookie(tok));
      }
      if(p==='/api/login' && req.method==='POST'){
        const u = db.users.find(u=>u.name===String(body.name||'').trim());
        if(!u || u.pass !== hash(u.salt, String(body.password||'')))
          return json(res,401,{error:'账号或密码错误'});
        const tok = newSession(u.id); saveDb();
        return json(res,200,{user:publicUser(u)}, sessionCookie(tok));
      }
      if(p==='/api/logout' && req.method==='POST'){
        const tok = parseCookies(req)['wms_sid'];
        if(tok) delete db.sessions[tok];
        saveDb();
        return json(res,200,{ok:true}, CLEAR_COOKIE);
      }
      if(p==='/api/me'){
        const u = currentUser(req);
        return json(res,200,{user: u? publicUser(u): null});
      }

      /* ---- 以下接口需要登录 ---- */
      const user = currentUser(req);
      if(!user) return json(res,401,{error:'请先登录'});

      /* 图片上传：登录后可传，原图存为 data/imgs/<随机名>.<ext>，返回 /img/... 地址 */
      if(p==='/api/img' && req.method==='POST'){
        const m = String(body.data||'').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
        if(!m) return json(res,400,{error:'仅支持 JPEG / PNG / WebP 图片'});
        const buf = Buffer.from(m[2], 'base64');
        if(buf.length < 50) return json(res,400,{error:'图片内容无效'});
        if(buf.length > 8*1024*1024) return json(res,413,{error:'图片超过 8MB'});
        const ext = m[1]==='image/png' ? '.png' : m[1]==='image/webp' ? '.webp' : '.jpg';
        const name = crypto.randomBytes(10).toString('hex') + ext;
        fs.writeFileSync(path.join(IMG_DIR, name), buf);
        return json(res,200,{url:'/img/'+name});
      }
      if(p==='/api/state' && req.method==='GET'){
        return json(res,200,{ rev:db.rev, products:db.products, inventory:db.inventory, records:db.records,
          config:db.config, users: db.users.map(publicUser) });
      }
      if(p==='/api/state' && req.method==='POST'){
        if(rejectStale(res, body)) return;
        const keepOwner = db.config && db.config.ownerId;
        for(const k of ['products','inventory','records'])
          if(body[k] !== undefined) db[k] = body[k];
        // 货架结构（config）仅管理员可改；ownerId 永远只由服务端维护
        if(body.config !== undefined && user.role==='admin') db.config = body.config;
        if(db.config && keepOwner && db.users.some(u=>u.id===keepOwner)) db.config.ownerId = keepOwner;
        bumpRev(); saveDb();
        return json(res,200,{ok:true, rev:db.rev});
      }
      if(p==='/api/import' && req.method==='POST'){
        if(!isSuper(user)) return json(res,403,{error:'仅超级管理员可导入备份'});
        if(rejectStale(res, body)) return;
        const keepOwner = db.config && db.config.ownerId;
        for(const k of ['products','inventory','records'])
          if(body[k] !== undefined) db[k] = body[k];
        if(body.config !== undefined) db.config = body.config;
        if(!db.config) db.config = { shelves: defaultShelves() };
        if(keepOwner && db.users.some(u=>u.id===keepOwner)) db.config.ownerId = keepOwner;
        bumpRev(); saveDb();
        return json(res,200,{ok:true, rev:db.rev});
      }
      if(p==='/api/wipe' && req.method==='POST'){
        if(!isSuper(user)) return json(res,403,{error:'仅超级管理员可清空数据'});
        if(rejectStale(res, body)) return;
        const keepOwner = db.config && db.config.ownerId;
        db.products=[]; db.inventory=[]; db.records=[];
        db.config = { shelves: defaultShelves(), ownerId: keepOwner };
        bumpRev(); saveDb();
        return json(res,200,{ok:true, rev:db.rev});
      }
      if(p==='/api/users/update' && req.method==='POST'){
        if(user.role!=='admin') return json(res,403,{error:'仅管理员可修改账号'});
        const u = db.users.find(x=>x.id===body.id);
        if(!u) return json(res,404,{error:'账号不存在'});
        if(Array.isArray(body.perms)) u.perms = body.perms.filter(x=>ALL_PERMS.includes(x));
        if(body.role==='admin' || body.role==='staff'){
          if(isSuper(u) && body.role==='staff')
            return json(res,400,{error:'超级管理员不能降为员工'});
          if(body.role==='staff' && u.role==='admin' && db.users.filter(x=>x.role==='admin').length<=1)
            return json(res,400,{error:'至少保留一名管理员'});
          u.role = body.role;
          if(body.role==='admin') u.perms = ALL_PERMS.slice();
        }
        if(body.password){
          const s = crypto.randomBytes(8).toString('hex');
          u.salt = s; u.pass = hash(s, String(body.password));
          for(const t in db.sessions){ if(db.sessions[t].uid===u.id) delete db.sessions[t]; } // 改密后强制重新登录
        }
        saveDb();
        return json(res,200,{users: db.users.map(publicUser)});
      }
      if(p==='/api/users/delete' && req.method==='POST'){
        if(user.role!=='admin') return json(res,403,{error:'仅管理员可删除账号'});
        const u = db.users.find(x=>x.id===body.id);
        if(!u) return json(res,404,{error:'账号不存在'});
        if(isSuper(u)) return json(res,400,{error:'超级管理员账号不能删除，请先转让超级管理员'});
        if(u.role==='admin' && db.users.filter(x=>x.role==='admin').length<=1)
          return json(res,400,{error:'至少保留一名管理员'});
        db.users = db.users.filter(x=>x.id!==body.id);
        for(const t in db.sessions){ if(db.sessions[t].uid===body.id) delete db.sessions[t]; }
        saveDb();
        return json(res,200,{users: db.users.map(publicUser)});
      }
      /* 转让超级管理员（仅当前超级管理员可操作） */
      if(p==='/api/users/owner' && req.method==='POST'){
        if(!isSuper(user)) return json(res,403,{error:'仅超级管理员可转让'});
        const u = db.users.find(x=>x.id===body.id);
        if(!u) return json(res,404,{error:'账号不存在'});
        if(u.role!=='admin'){ u.role='admin'; u.perms=ALL_PERMS.slice(); }
        db.config.ownerId = u.id;
        saveDb();
        return json(res,200,{users: db.users.map(publicUser), me: publicUser(user)});
      }
      return json(res,404,{error:'接口不存在'});
    }

    /* ================= 产品原图（独立文件，长缓存） ================= */
    if(p.startsWith('/img/')){
      const full = path.join(IMG_DIR, path.normalize(p.slice(5)));
      if(!(full === IMG_DIR || full.startsWith(IMG_DIR + path.sep))){ res.writeHead(403); return res.end('Forbidden'); }
      fs.readFile(full, (err, data)=>{
        if(err){ res.writeHead(404, {'Content-Type':'text/plain; charset=utf-8'}); return res.end('404 Not Found'); }
        res.writeHead(200, {'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
          'Cache-Control':'public, max-age=31536000, immutable'});
        res.end(data);
      });
      return;
    }

    /* ================= 静态文件 ================= */
    let file = p==='/' ? '/index.html' : p;
    file = path.normalize(file);
    const full = path.join(PUBLIC_DIR, file);
    if(!full.startsWith(PUBLIC_DIR)){ res.writeHead(403); return res.end('Forbidden'); }
    fs.readFile(full, (err, data)=>{
      if(err){ res.writeHead(404, {'Content-Type':'text/plain; charset=utf-8'}); return res.end('404 Not Found'); }
      res.writeHead(200, {'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream'});
      res.end(data);
    });
  }catch(e){
    try{ json(res,500,{error:'服务器内部错误'}); }catch(_){}
  }
});

server.listen(PORT, '0.0.0.0', ()=>{
  console.log(`[立飞志WMS] 已启动: http://0.0.0.0:${PORT}  (数据文件: ${DATA_FILE})`);
});
