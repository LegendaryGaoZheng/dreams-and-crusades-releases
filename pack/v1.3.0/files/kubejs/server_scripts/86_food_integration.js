// priority: -100
// P31: canonical plain dough; preserve sweet dough and existing stored items.
ServerEvents.recipes(event => {
  ;['create:dough', 'farm_and_charm:dough'].forEach(id => {
    event.replaceInput({}, id, 'farmersdelight:wheat_dough')
  })
})
