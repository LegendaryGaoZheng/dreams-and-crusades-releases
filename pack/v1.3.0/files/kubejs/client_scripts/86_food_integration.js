// P31: retain registered legacy dough, expose only canonical new production.
RecipeViewerEvents.removeEntries('item', event => {
  event.remove('create:dough')
  event.remove('farm_and_charm:dough')
})
