/* ============================================================
   恋爱测试 · 解锁码核销云函数（腾讯云开发）
   使用方法：在腾讯云开发控制台新建云函数，把本文件全部内容粘贴进去
   函数名建议：redeem    运行环境：Nodejs
   环境变量：ADMIN_PASSWORD = 你自己定的管理密码（admin.html 上传码表时用）
   ============================================================ */
const tcb = require('@cloudbase/node-sdk');
const app = tcb.init({ env: tcb.SYMBOL_CURRENT_ENV });
const db = app.database();
const COLL = 'unlock_codes';

/* 确保集合存在（已存在则忽略报错） */
async function ensureCollection() {
  try { await db.createCollection(COLL); } catch (e) { /* 已存在 */ }
}

exports.main = async (event) => {
  // HTTP 访问服务可能把 body 作为字符串传入，做兼容解析
  let data = event;
  if (typeof event.body === 'string') {
    try { data = JSON.parse(event.body); } catch (e) { data = {}; }
  } else if (event.body && typeof event.body === 'object') {
    data = event.body;
  }
  const action = data.action;

  /* ---------- 核销解锁码（买家调用，公开） ---------- */
  if (action === 'redeem') {
    const code = String(data.code || '').trim().toUpperCase();
    if (!code) return { ok: false, reason: 'invalid' };
    try {
      await ensureCollection();
      // 原子更新：只有 used=false 的行会被更新，updated 数量 > 0 即核销成功
      const res = await db.collection(COLL)
        .where({ code, used: false })
        .update({ used: true, usedAt: new Date() });
      if (res.updated > 0) return { ok: true, reason: 'ok' };
      // 核销失败：区分"码不存在"还是"已被用过"
      const check = await db.collection(COLL).where({ code }).get();
      if (check.data.length > 0) return { ok: false, reason: 'used' };
      return { ok: false, reason: 'invalid' };
    } catch (e) {
      return { ok: false, reason: 'error', msg: String(e.message || e) };
    }
  }

  /* ---------- 以下操作需要管理密码 ---------- */
  const password = String(data.password || '');
  const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
  if (!ADMIN_PASSWORD || password !== ADMIN_PASSWORD) {
    return { ok: false, reason: 'auth', msg: '管理密码错误' };
  }

  /* 上传码表（卖家用）：批量插入新码 */
  if (action === 'addCodes') {
    const codes = Array.isArray(data.codes) ? data.codes.map(c => String(c).trim().toUpperCase()).filter(Boolean) : [];
    if (!codes.length) return { ok: false, reason: 'empty' };
    try {
      await ensureCollection();
      // 过滤掉已存在的码（防止重复插入）
      const exist = await db.collection(COLL).where({ code: db.command.in(codes) }).get();
      const existSet = new Set(exist.data.map(d => d.code));
      const fresh = [...new Set(codes)].filter(c => !existSet.has(c));
      if (fresh.length) {
        await db.collection(COLL).add(fresh.map(c => ({ code: c, used: false, createdAt: new Date() })));
      }
      return { ok: true, added: fresh.length, skipped: codes.length - fresh.length };
    } catch (e) {
      return { ok: false, reason: 'error', msg: String(e.message || e) };
    }
  }

  /* 重置某个码（卖家用）：买家换设备丢失解锁时，重置后可再次使用 */
  if (action === 'reset') {
    const code = String(data.code || '').trim().toUpperCase();
    if (!code) return { ok: false, reason: 'invalid' };
    try {
      const res = await db.collection(COLL).where({ code }).update({ used: false, usedAt: null });
      if (res.updated > 0) return { ok: true, reason: 'reset' };
      return { ok: false, reason: 'invalid', msg: '该码不存在' };
    } catch (e) {
      return { ok: false, reason: 'error', msg: String(e.message || e) };
    }
  }

  /* 查看码表状态（卖家用）：返回总数/已用数 */
  if (action === 'stats') {
    try {
      const all = await db.collection(COLL).limit(1000).get();
      const total = all.data.length;
      const used = all.data.filter(d => d.used).length;
      return { ok: true, total, used, left: total - used };
    } catch (e) {
      return { ok: false, reason: 'error', msg: String(e.message || e) };
    }
  }

  return { ok: false, reason: 'unknown' };
};
