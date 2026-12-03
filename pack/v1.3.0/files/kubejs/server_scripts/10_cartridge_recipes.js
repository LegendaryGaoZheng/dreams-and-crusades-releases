// priority: 10
// 梦想与远征 — 补齐 cbcmodernwarfare 中口径炮弹壳链路
// 背景：mw 0.0.6m 没有随包提供 recipe 数据，"有弹头、有弹壳物品，但合不出来"
// 注意：mw 的 apcr_mediumcannon_cartridge 物品未注册（有模型/翻译但无物品），故排除

ServerEvents.recipes(event => {
  // 已确认可用的 9 种弹头（apcr 缺失，跳过）
  const types = ['ap', 'apds', 'apfsds', 'aphe', 'canister', 'he', 'hef', 'heap', 'smoke']
  let ok = 0

  types.forEach(t => {
    event.shapeless(`cbcmodernwarfare:${t}_mediumcannon_cartridge`, [
      'cbcmodernwarfare:empty_mediumcannon_cartridge',
      `cbcmodernwarfare:${t}_mediumcannon_round`
    ]).id(`dsh:cartridge_${t}`)
    ok++
  })

  // 弹壳冲压片 -> 空弹壳（1 张换 4 个）
  event.shapeless('4x cbcmodernwarfare:empty_mediumcannon_cartridge', [
    'cbcmodernwarfare:mediumcannon_cartridge_sheet'
  ]).id('dsh:empty_cartridge_from_sheet')
  ok++

  console.info(`[梦想与远征] 中口径弹壳配方已注册 ${ok} 条（apcr 因 mw 未注册物品而跳过）`)
})