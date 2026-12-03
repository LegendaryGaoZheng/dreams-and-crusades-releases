// priority: 120
// HYW × OPAC Stage A：把 HYW 的种族野兵折算成 OPAC 领地（只做地图/战争目标，不保护）
// 设计见 09-HYW与OPAC结合方案.md；依赖 OPAC 的 claim API。
var $OpenPACServerAPI = Java.loadClass('xaero.pac.common.server.api.OpenPACServerAPI')
var $ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation')
var $UUID = Java.loadClass('java.util.UUID')
var $Integer = Java.loadClass('java.lang.Integer')
var $Boolean = Java.loadClass('java.lang.Boolean')
var $CompoundTag = Java.loadClass('net.minecraft.nbt.CompoundTag')

var RADIUS = 1                 // 1 => 3x3 区块
var DECAY_MS = 10 * 60 * 1000  // 10 分钟
var SWEEP_TICKS = 400          // 20 秒一次（降低扫描开销）
var MAX_CLAIMS_PER_RACE = 200
var MAX_NEW_PER_SWEEP = 3      // 每轮最多新认领 3 块，避免一次性大量 claim 卡服
var SWEEP_COUNT = 0

var RACES = [
  { id: 'bandit',  name: '强盗',       uuid: 'de000000-0000-4000-8000-0000000ba001', color: 0x8B1A1A },
  { id: 'desert',  name: '沙漠掠袭者', uuid: 'de000000-0000-4000-8000-0000000de001', color: 0xC97B2E },
  { id: 'undead',  name: '亡灵',       uuid: 'de000000-0000-4000-8000-0000000ad001', color: 0x5B3A8E },
  { id: 'woodelf', name: '木精灵',     uuid: 'de000000-0000-4000-8000-0000000e1001', color: 0x2E7D4F }
]

var SERVER = null
var LAST_SWEEP = 0
var CONFIGURED = {}
var RACE_CLAIMS = {}
var LAST_LOG = 0

function dimId() { return $ResourceLocation.parse('minecraft:overworld') }

function raceById(id) {
  for (var i = 0; i < RACES.length; i++) if (RACES[i].id === id) return RACES[i]
  return null
}

function claimsOf(server) {
  var opac = $OpenPACServerAPI.get(server)
  return opac == null ? null : opac.getServerClaimsManager()
}

function opacOf(server) { return $OpenPACServerAPI.get(server) }

// "entity.hundred_years_war.bandit_soldier" / "hundred_years_war:bandit_soldier" -> race id
function raceOfEntity(entity) {
  var t = String(entity.getType().toString())
  var idx = t.indexOf(':')
  if (idx >= 0) t = t.substring(idx + 1)
  var dot = t.lastIndexOf('.')
  if (dot >= 0) t = t.substring(dot + 1)
  if (t.indexOf('bandit_') === 0) return 'bandit'
  if (t.indexOf('desert_raider') === 0) return 'desert'
  if (t.indexOf('hyw_zombie') === 0 || t.indexOf('hyw_fast_zombie') === 0
      || t.indexOf('hyw_skeleton') === 0 || t.indexOf('hyw_wither_skeleton') === 0
      || t.indexOf('hyw_giant') === 0) return 'undead'
  if (t.indexOf('wood_elf_') === 0) return 'woodelf'
  return null
}

function ensureOwnerConfig(server, race) {
  if (CONFIGURED[race.id]) return
  var opac = opacOf(server)
  if (opac == null) return
  var cfgs = opac.getPlayerConfigManager()
  var cfg = cfgs.getLoadedConfig($UUID.fromString(race.uuid))
  if (cfg == null) return
  try {
    cfg.tryToSet(cfgs.getOptionForId('claims.name'), race.name)
    cfg.tryToSet(cfgs.getOptionForId('claims.color'), $Integer.valueOf(race.color))
    var protect = cfgs.getOptionForId('claims.protectClaimedChunks')
    if (protect != null) cfg.tryToSet(protect, $Boolean.FALSE)
    CONFIGURED[race.id] = true
    console.info('[faction-territory] config ready for ' + race.id)
  } catch (e) {
    console.error('[faction-territory] config failed for ' + race.id + ': ' + e)
  }
}

function ownerIsRace(claims, dim, cx, cz, race) {
  var claim = claims.get(dim, cx, cz)
  return claim != null && String(claim.getPlayerId()) === race.uuid
}

function touchOrClaim(server, claims, race, cx, cz, seen, now, allowNew) {
  var dim = dimId()
  var claim = claims.get(dim, cx, cz)
  var key = race.id + '|' + cx + '|' + cz
  if (claim != null) {
    // already ours: refresh the decay timer (also re-adopts claims whose key was lost)
    if (String(claim.getPlayerId()) === race.uuid) {
      seen.putLong(key, now)
      return false
    }
    return false
  }
  if (!allowNew) return false
  if ((RACE_CLAIMS[race.id] || 0) >= MAX_CLAIMS_PER_RACE) return false
  try {
    claims.claim(dim, $UUID.fromString(race.uuid), 0, cx, cz, false)
  } catch (e) {
    return false
  }
  seen.putLong(key, now)
  RACE_CLAIMS[race.id] = (RACE_CLAIMS[race.id] || 0) + 1
  ensureOwnerConfig(server, race)
  return true
}

// 接管"没有计时键"的孤儿 claim（脚本旧版本/手动 claim 遗留），给它们同样的衰减机会
function adoptOrphans(server, claims, seen, now) {
  var dim = dimId()
  var adopted = 0
  for (var i = 0; i < RACES.length; i++) {
    var race = RACES[i]
    try {
      var info = claims.getPlayerInfo($UUID.fromString(race.uuid))
      if (info == null) continue
      var dc = info.getDimension(dim)
      if (dc == null) continue
      var lists = dc.getStream().iterator()
      while (lists.hasNext()) {
        var list = lists.next()
        var it = list.getStream().iterator()
        while (it.hasNext()) {
          var pos = it.next()
          var key = race.id + '|' + pos.x + '|' + pos.z
          if (!seen.contains(key)) {
            seen.putLong(key, now)
            adopted++
          }
        }
      }
    } catch (e) {
      console.error('[faction-territory] orphan scan failed for ' + race.id + ': ' + e)
    }
  }
  return adopted
}

function grantCapture(server, uuid) {
  try {
    var p = server.getPlayerList().getPlayer(uuid)
    if (p == null) return
    var name = p.getName().getString()
    var pd = server.persistentData
    var key = 'captures_' + name
    var n = pd.getInt(key) + 1
    pd.putInt(key, n)
    server.runCommandSilent('advancement grant ' + name + ' only dream_expedition:first_capture')
    if (n >= 5) server.runCommandSilent('advancement grant ' + name + ' only dream_expedition:five_captures')
    console.info('[faction-territory] captured by ' + name + ' total=' + n)
  } catch (e) {
    console.error('[faction-territory] grantCapture failed: ' + e)
  }
}

function sweep(server) {
  var claims = claimsOf(server)
  if (claims == null) return
  var level = server.getLevel('minecraft:overworld')
  if (level == null) return
  var pd = server.persistentData
  var seen = pd.contains('factionSeen') ? pd.getCompound('factionSeen') : new $CompoundTag()
  var now = Date.now()
  var dim = dimId()

  // 1) 按现存单位刷新/认领（也把丢失 key 的同族 claim 重新接管）
  RACE_CLAIMS = {}
  var claimed = 0
  var skippedOwned = 0
  var encounterSkipped = 0
  var seenNow = {}
  var it = level.getAllEntities().iterator()
  while (it.hasNext()) {
    var e = it.next()
    var raceId = raceOfEntity(e)
    if (raceId == null) continue
    // P37: temporary encounter units must not expand NPC claims.
    if (e.getTags().contains('dsh_hyw_encounter') || e.getPersistentData().hasUUID('dsh_hyw_encounter')) { encounterSkipped++; continue }
    // 玩家招募/卷轴召唤的单位有 owner UUID，不参与领地扩张（修复亡灵被招募后仍占地）
    var owner = null
    try { owner = e.getOwnerUUID() } catch (err) { owner = null }
    if (owner != null) { skippedOwned++; continue }
    var race = raceById(raceId)
    var ecx = Math.floor(e.x) >> 4
    var ecz = Math.floor(e.z) >> 4
    for (var dx = -RADIUS; dx <= RADIUS; dx++) {
      for (var dz = -RADIUS; dz <= RADIUS; dz++) {
        var cx = ecx + dx
        var cz = ecz + dz
        var k = race.id + '|' + cx + '|' + cz
        if (seenNow[k]) continue
        seenNow[k] = true
        if (touchOrClaim(server, claims, race, cx, cz, seen, now, claimed < MAX_NEW_PER_SWEEP)) claimed++
      }
    }
  }

  // 2) 统计 + 衰减（只处理本脚本记录的 key）
  // 孤儿接管每 10 轮才做一次，避免频繁遍历所有 claim
  SWEEP_COUNT++
  var adopted = 0
  if (SWEEP_COUNT % 10 === 0) adopted = adoptOrphans(server, claims, seen, now)

  var expired = []
  var kit = seen.getAllKeys().iterator()
  while (kit.hasNext()) {
    var key = String(kit.next())
    var parts = key.split('|')
    if (parts.length !== 3) { expired.push(key); continue }
    var race2 = raceById(parts[0])
    var cx2 = parseInt(parts[1], 10)
    var cz2 = parseInt(parts[2], 10)
    if (race2 == null || isNaN(cx2) || isNaN(cz2)) { expired.push(key); continue }
    if (!ownerIsRace(claims, dim, cx2, cz2, race2)) {
      // 区块从种族 owner 变成了玩家 → 视为占领，发成就
      var capturedClaim = claims.get(dim, cx2, cz2)
      if (capturedClaim != null) {
        var ownerId = String(capturedClaim.getPlayerId())
        if (ownerId !== race2.uuid && ownerId !== '00000000-0000-0000-0000-000000000000') {
          grantCapture(server, capturedClaim.getPlayerId())
        }
      }
      expired.push(key)
      continue
    }
    RACE_CLAIMS[race2.id] = (RACE_CLAIMS[race2.id] || 0) + 1
    if (now - seen.getLong(key) > DECAY_MS) {
      claims.unclaim(dim, cx2, cz2)
      expired.push(key)
    }
  }
  for (var i = 0; i < expired.length; i++) seen.remove(expired[i])
  pd.put('factionSeen', seen)

  if (server.tickCount - LAST_LOG >= 6000) {
    LAST_LOG = server.tickCount
    var summary = ''
    for (var r = 0; r < RACES.length; r++) summary += RACES[r].id + '=' + (RACE_CLAIMS[RACES[r].id] || 0) + ' '
    console.info('[faction-territory] claims ' + summary + 'new=' + claimed + ' encounterSkipped=' + encounterSkipped + ' ownedSkipped=' + skippedOwned + ' adopted=' + adopted + ' expired=' + expired.length)
  }
}

ServerEvents.loaded(function (event) {
  SERVER = event.server
  console.info('[faction-territory] loaded (Stage A)')
})

ServerEvents.tick(function (event) {
  if (SERVER == null) return
  var server = event.server
  if (server.tickCount - LAST_SWEEP < SWEEP_TICKS) return
  LAST_SWEEP = server.tickCount
  try {
    sweep(server)
  } catch (e) {
    console.error('[faction-territory] sweep failed: ' + e)
  }
})
