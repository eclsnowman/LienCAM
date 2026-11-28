// Main Home's shared libraries: Block library, Project templates and Recover autosaves.
const ui2HomeLibraries = {
  // rail
  blockLibrary: "Block library",
  projectTemplates: "Project templates",
  recoverAutosaves: "Recover autosaves",
  // Block library
  blocksIntro: "Blocks to reuse in any sketch: counterbores, logos, slots.",
  saveBlock: "Save selected block",
  saveBlockTip: "Keep the selected sketch block here",
  needBlock: "Select one block in a sketch",
  blockName: "Block name",
  noBlocks: "No blocks yet",
  insert: "Insert",
  insertTip: "Insert {{name}} into the open sketch",
  needSketch: "Open a sketch first",
  remove: "Remove",
  removeTip: "Remove {{name}} from this list",
  blockSaved: "Saved {{name}} to the Block library.",
  blockInserted: "Inserted {{name}} at the sketch origin.",
  notKept: "Kept for this session only: this browser would not store it.",
  // Project templates
  templatesIntro: "Start a new job with a machine, beds and stock already set.",
  saveTemplate: "Save this job as a template",
  saveTemplateTip: "Keeps the machine, beds and each setup's stock and origin",
  templateName: "Template name",
  noTemplates: "No templates yet",
  newFromTemplate: "New job",
  newFromTemplateTip: "Start a new job from {{name}}",
  templateMeta: "{{machine}} · {{beds}} · {{setups}}",
  bedCount_one: "{{count}} bed",
  bedCount_other: "{{count}} beds",
  setupCount_one: "{{count}} setup",
  setupCount_other: "{{count}} setups",
  templateSaved: "Saved {{name}} as a template.",
  // Machining recipes (P7-9)
  machiningRecipes: "Machining recipes",
  recipesIntro: "A setup's operations with their tools and settings, to apply to another part.",
  saveRecipe: "Save {{setup}} as a recipe",
  saveRecipePlain: "Save as a recipe",
  saveRecipeTip: "Keeps each operation's tool, heights, passes and feeds; not its picked geometry",
  recipeName: "Recipe name",
  needOps: "Add operations to a setup first",
  needSetup: "Open a job with a setup first",
  noRecipes: "No recipes yet",
  applyRecipe: "Apply",
  applyRecipeTip: "Add the operations of {{name}} to {{setup}}",
  recipeMeta: "{{ops}} · {{tools}} · {{when}}",
  opCount_one: "{{count}} operation",
  opCount_other: "{{count}} operations",
  toolCount_one: "{{count}} tool",
  toolCount_other: "{{count}} tools",
  recipeSaved: "Saved {{name}} as a recipe.",
  recipeApplied: "Added {{ops}} to {{setup}}. Pick the geometry for each.",
  recipeToolsAdded: "Added to the tool library: {{names}}.",
  recipeSkipped: "Left out (saved heights unreadable): {{names}}.",
  // Recover autosaves
  recoverIntro: "Jobs with model changes that never reached their file.",
  noRecoveries: "Nothing to recover",
  discardAll: "Discard all",
  discardAllTitle: "Discard all autosaves?",
  discardAllBody: "Discard all autosaved changes for closed projects on this computer? This cannot be undone. Saved project files and the open project are kept.",
  discardAllFailed: "Some autosaves could not be discarded. Try again.",
  cancel: "Cancel",
  looking: "Looking…",
  recoverMeta: "Last open {{when}}",
  restore: "Restore",
  restoreTip: "Open {{name}}; you choose to restore its changes there",
  openFileTip: "Pick the file of {{name}}; you choose to restore its changes there",
}

export default ui2HomeLibraries

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-home.libraries': typeof ui2HomeLibraries
  }
}
