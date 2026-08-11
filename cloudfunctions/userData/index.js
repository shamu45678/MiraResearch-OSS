// userData —— 用户数据服务云函数（收藏 / 历史 / 个人资料）
//
// 用户标识：云函数上下文自动携带 openid，作为用户主键；
//          昵称/头像由前端 getUserProfile 授权后通过 saveProfile 落库。
//
// action:
//   'whoami'         返回 { openid }
//   'saveProfile'    入参 { profile:{nickName,avatarUrl} }     落库个人资料
//   'getProfile'     返回 { openid, profile }
//   'addFavorite'    入参 { kind, key, title, summary, payload } 收藏（按 key 去重）
//   'listFavorites'  入参 { kind? }                            收藏列表
//   'removeFavorite' 入参 { id }                               取消收藏
//   'isFavorite'     入参 { kind, key }                        是否已收藏
//   'addHistory'     入参 { kind, title, summary, payload, key? }        记单条历史（自动截顶 200 条）
//                    或 { kind, records:[{title,summary,payload,key}] }  一次记多条（同批写入，只截顶一次）
//                    带 key 时全局去重：同 kind 同 key 若已存在则更新那条（刷新内容并置顶），否则新增
//   'listHistory'    入参 { kind?, limit? }                    历史列表
//   'removeHistory'  入参 { id }                               删除单条历史
//   'clearHistory'   清空历史
//   'addFeedback'    入参 { category, content, contact?, images? } 提交反馈（落库 feedback 集合；images 为云存储 fileID，最多 3 张）
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const C_USERS = 'users'
const C_FAV = 'favorites'
const C_HIS = 'history'
const C_FB = 'feedback'
const HISTORY_CAP = 200

const ok = (data) => ({ success: true, data })
const fail = (error) => ({ success: false, error })

async function saveProfile(openid, event) {
  const profile = event.profile || {}
  await db.collection(C_USERS).doc(openid).set({
    data: {
      nickName: profile.nickName || '',
      avatarUrl: profile.avatarUrl || '',
      updated_at: Date.now()
    }
  })
  return { saved: true }
}

async function getProfile(openid) {
  const r = await db.collection(C_USERS).where({ _id: openid }).limit(1).get()
  return { openid, profile: r.data[0] || null }
}

async function addFavorite(openid, event) {
  const { kind, key, title = '', summary = '', payload = {} } = event
  if (!kind || !key) throw new Error('缺少 kind 或 key')
  // 去重：同一用户同 kind 同 key 只存一条
  const exist = await db.collection(C_FAV).where({ _openid: openid, kind, key }).limit(1).get()
  if (exist.data.length) return { id: exist.data[0]._id, duplicated: true }
  const res = await db.collection(C_FAV).add({
    data: { _openid: openid, kind, key, title, summary, payload, created_at: Date.now() }
  })
  return { id: res._id, duplicated: false }
}

async function listFavorites(openid, event) {
  const where = { _openid: openid }
  if (event.kind) where.kind = event.kind
  const r = await db.collection(C_FAV).where(where).orderBy('created_at', 'desc').limit(100).get()
  return { list: r.data }
}

async function removeFavorite(openid, event) {
  if (!event.id) throw new Error('缺少 id')
  // 仅允许删除本人收藏
  const doc = await db.collection(C_FAV).where({ _id: event.id, _openid: openid }).limit(1).get()
  if (!doc.data.length) throw new Error('收藏不存在或无权限')
  await db.collection(C_FAV).doc(event.id).remove()
  return { removed: true }
}

async function isFavorite(openid, event) {
  const { kind, key } = event
  if (!kind || !key) return { favorited: false }
  const r = await db.collection(C_FAV).where({ _openid: openid, kind, key }).limit(1).get()
  return { favorited: r.data.length > 0, id: r.data[0] ? r.data[0]._id : null }
}

// 按 key 全局去重写入一条历史：同一用户同 kind 同 key 已存在则更新那条（刷新内容+时间，置顶），否则新增
async function upsertHistory(openid, kind, r, createdAt) {
  if (r.key) {
    const exist = await db.collection(C_HIS)
      .where({ _openid: openid, kind, key: r.key })
      .limit(1)
      .get()
    if (exist.data.length) {
      await db.collection(C_HIS).doc(exist.data[0]._id).update({
        data: {
          title: r.title || '',
          summary: r.summary || '',
          payload: r.payload || {},
          created_at: createdAt
        }
      })
      return
    }
  }
  await db.collection(C_HIS).add({
    data: {
      _openid: openid,
      kind,
      title: r.title || '',
      summary: r.summary || '',
      payload: r.payload || {},
      key: r.key || '',
      created_at: createdAt
    }
  })
}

async function addHistory(openid, event) {
  const { kind } = event
  if (!kind) throw new Error('缺少 kind')

  // 支持批量：records 为数组时一次写多条；否则按单条字段写一条
  const records = (Array.isArray(event.records) && event.records.length)
    ? event.records
    : [{ title: event.title, summary: event.summary, payload: event.payload, key: event.key }]

  const now = Date.now()
  // 同批内 records[0] 的 created_at 最大，列表里按输入顺序自上而下；带 key 命中已有则更新那条并置顶
  for (let i = 0; i < records.length; i++) {
    await upsertHistory(openid, kind, records[i] || {}, now + (records.length - 1 - i))
  }

  // 截顶：超过上限则删除最旧的（整批写完只截一次）
  const total = (await db.collection(C_HIS).where({ _openid: openid }).count()).total
  if (total > HISTORY_CAP) {
    const old = await db.collection(C_HIS)
      .where({ _openid: openid })
      .orderBy('created_at', 'asc')
      .limit(total - HISTORY_CAP)
      .get()
    for (const d of old.data) await db.collection(C_HIS).doc(d._id).remove()
  }
  return { saved: records.length }
}

async function listHistory(openid, event) {
  const where = { _openid: openid }
  if (event.kind) where.kind = event.kind
  const limit = Math.min(Math.max(Number(event.limit) || 50, 1), 100)
  const r = await db.collection(C_HIS).where(where).orderBy('created_at', 'desc').limit(limit).get()
  return { list: r.data }
}

async function removeHistory(openid, event) {
  if (!event.id) throw new Error('缺少 id')
  // 仅允许删除本人历史
  const doc = await db.collection(C_HIS).where({ _id: event.id, _openid: openid }).limit(1).get()
  if (!doc.data.length) throw new Error('历史不存在或无权限')
  await db.collection(C_HIS).doc(event.id).remove()
  return { removed: true }
}

async function clearHistory(openid) {
  while (true) {
    const docs = (await db.collection(C_HIS).where({ _openid: openid }).limit(100).get()).data
    if (!docs.length) break
    for (const d of docs) await db.collection(C_HIS).doc(d._id).remove()
  }
  return { cleared: true }
}

async function addFeedback(openid, event) {
  const content = String(event.content || '').trim()
  if (!content) throw new Error('反馈内容不能为空')
  const images = (Array.isArray(event.images) ? event.images : [])
    .map((f) => String(f || '').slice(0, 200))
    .filter(Boolean)
    .slice(0, 3)
  const res = await db.collection(C_FB).add({
    data: {
      _openid: openid,
      category: String(event.category || '').slice(0, 40),
      content: content.slice(0, 1000),
      contact: String(event.contact || '').slice(0, 100),
      images,
      created_at: Date.now()
    }
  })
  return { id: res._id }
}

exports.main = async (event = {}) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return fail('无法获取用户身份（openid）')
  const action = event.action
  try {
    switch (action) {
      case 'whoami': return ok({ openid: OPENID })
      case 'saveProfile': return ok(await saveProfile(OPENID, event))
      case 'getProfile': return ok(await getProfile(OPENID))
      case 'addFavorite': return ok(await addFavorite(OPENID, event))
      case 'listFavorites': return ok(await listFavorites(OPENID, event))
      case 'removeFavorite': return ok(await removeFavorite(OPENID, event))
      case 'isFavorite': return ok(await isFavorite(OPENID, event))
      case 'addHistory': return ok(await addHistory(OPENID, event))
      case 'listHistory': return ok(await listHistory(OPENID, event))
      case 'removeHistory': return ok(await removeHistory(OPENID, event))
      case 'clearHistory': return ok(await clearHistory(OPENID))
      case 'addFeedback': return ok(await addFeedback(OPENID, event))
      default: return fail(`未知 action：${action}`)
    }
  } catch (e) {
    return fail(e && e.message ? e.message : String(e))
  }
}
