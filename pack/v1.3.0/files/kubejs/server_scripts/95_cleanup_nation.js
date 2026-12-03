// priority: 100
// 一次性清理（r22）：HYW 自带建筑/守军，我们不再需要 de_* 国家标签与相关存档数据。
// 跑完置 cleanup_nation 标记；确认无误后可删除本文件。
var DONE = false

ServerEvents.tick(function (event) {
  if (DONE) return
  var server = event.server
  if (server.tickCount < 100) return
  DONE = true
  try {
    var pd = server.persistentData
    if (pd.contains('cleanup_nation') && pd.getBoolean('cleanup_nation')) {
      console.info('[cleanup] already done')
      return
    }
    server.runCommandSilent('kill @e[tag=de_bandit]')
    server.runCommandSilent('kill @e[tag=de_pirate]')
    server.runCommandSilent('kill @e[tag=de_imperial]')
    if (pd.contains('nationCapitals')) pd.remove('nationCapitals')
    if (pd.contains('nationSieges')) pd.remove('nationSieges')
    pd.putBoolean('cleanup_nation', true)
    console.info('[cleanup] nation tags/units/persistent data cleared')
  } catch (e) {
    console.error('[cleanup] failed: ' + e)
  }
})
