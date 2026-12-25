import { validateDatasetTables } from './validate.js'

/**
 * Apply a single auto-fixable issue safely (recorded in Undo stack + cleansingLog).
 */
export function applySingleAutoFix(datasetStore, issue) {
  if (!issue?.autoFixable) return false
  if (issue.fixKind === 'delete_row') {
    return datasetStore.deleteRow(issue.tableKey, issue.rowIndex, 'auto-fix')
  }
  if (issue.suggestedValue !== undefined) {
    return datasetStore.updateCell(
      issue.tableKey,
      issue.rowIndex,
      issue.column,
      issue.suggestedValue,
      'auto-fix',
    )
  }
  return false
}

/**
 * Apply a selected subset of auto-fixable issues safely in deterministic order:
 * 1. Primary-key normalizations first
 * 2. Standard cell fixes next
 * 3. Row deletions bottom-up (highest rowIndex first)
 */
export function applySelectedAutoFixes(datasetStore, issues) {
  const fixable = (issues || []).filter((i) => i.autoFixable)
  if (fixable.length === 0) return { applied: 0 }

  datasetStore.pushBatchUndoSnapshot('selected-auto-fix')
  let applied = 0

  const pkFixes = fixable.filter((i) => i.fixKind !== 'delete_row' && i.isPrimaryKey)
  const cellFixes = fixable.filter((i) => i.fixKind !== 'delete_row' && !i.isPrimaryKey)
  const rowDeletes = fixable
    .filter((i) => i.fixKind === 'delete_row')
    .sort((a, b) => (b.rowIndex ?? -1) - (a.rowIndex ?? -1))

  const applyCellSilent = (issue) => {
    const table = datasetStore.tables[issue.tableKey]
    if (!table?.rows[issue.rowIndex]) return false
    const oldValue = table.rows[issue.rowIndex][issue.column] ?? ''
    if (String(oldValue) === String(issue.suggestedValue)) return false
    table.rows[issue.rowIndex][issue.column] = String(issue.suggestedValue)
    datasetStore.cleansingLog.unshift({
      timestamp: new Date().toISOString(),
      table: issue.tableKey,
      sourceFile: table.sourceName || issue.tableKey,
      row: issue.rowIndex + 2,
      column: issue.column,
      previousValue: String(oldValue),
      newValue: String(issue.suggestedValue),
      actor: 'auto-fix',
    })
    return true
  }

  for (const issue of [...pkFixes, ...cellFixes]) {
    if (applyCellSilent(issue)) applied += 1
  }

  // Deduplicate delete targets by tableKey + rowIndex before deleting bottom-up
  const seenDeletes = new Set()
  for (const issue of rowDeletes) {
    const key = `${issue.tableKey}::${issue.rowIndex}`
    if (seenDeletes.has(key)) continue
    seenDeletes.add(key)
    const table = datasetStore.tables[issue.tableKey]
    if (!table?.rows[issue.rowIndex]) continue
    const removed = { ...table.rows[issue.rowIndex] }
    table.rows.splice(issue.rowIndex, 1)
    datasetStore.cleansingLog.unshift({
      timestamp: new Date().toISOString(),
      table: issue.tableKey,
      sourceFile: table.sourceName || issue.tableKey,
      row: issue.rowIndex + 2,
      column: '(ทั้งแถว)',
      previousValue: JSON.stringify(removed),
      newValue: '(ลบแถวอัตโนมัติ)',
      actor: 'auto-fix',
    })
    applied += 1
  }

  datasetStore.datasetVersion += 1
  datasetStore.persistActive()
  return { applied }
}

/**
 * Multi-pass Safe Auto-Fix All loop (emerald-vue-frontend Module 2 order):
 * Pass 1: Primary-key normalization -> revalidate
 * Pass 2: Standard cell fixes -> revalidate
 * Pass 3: Bottom-up row deletions (blank rows & 100% exact duplicates) -> revalidate
 */
export function runSafeAutoFixAll(datasetStore) {
  const initial = validateDatasetTables(datasetStore.tables)
  const initialFixable = initial.errors.filter((e) => e.autoFixable)
  if (initialFixable.length === 0) {
    datasetStore.setValidationResult(initial)
    return { applied: 0, validation: initial }
  }

  datasetStore.pushBatchUndoSnapshot('auto-fix-all')
  let totalApplied = 0

  const applyCellPass = (predicate) => {
    const res = validateDatasetTables(datasetStore.tables)
    const targets = res.errors.filter((e) => e.autoFixable && e.fixKind !== 'delete_row' && predicate(e))
    for (const issue of targets) {
      const table = datasetStore.tables[issue.tableKey]
      if (!table?.rows[issue.rowIndex]) continue
      const oldVal = table.rows[issue.rowIndex][issue.column] ?? ''
      if (String(oldVal) === String(issue.suggestedValue)) continue
      table.rows[issue.rowIndex][issue.column] = String(issue.suggestedValue)
      datasetStore.cleansingLog.unshift({
        timestamp: new Date().toISOString(),
        table: issue.tableKey,
        sourceFile: table.sourceName || issue.tableKey,
        row: issue.rowIndex + 2,
        column: issue.column,
        previousValue: String(oldVal),
        newValue: String(issue.suggestedValue),
        actor: 'auto-fix',
      })
      totalApplied += 1
    }
  }

  // Pass 1: Primary keys first
  applyCellPass((e) => e.isPrimaryKey)
  // Pass 2: Standard cell normalization
  applyCellPass((e) => !e.isPrimaryKey)
  // Pass 3: Bottom-up row deletions
  const afterCells = validateDatasetTables(datasetStore.tables)
  const deletes = afterCells.errors
    .filter((e) => e.autoFixable && e.fixKind === 'delete_row')
    .sort((a, b) => (b.rowIndex ?? -1) - (a.rowIndex ?? -1))

  const seenDeletes = new Set()
  for (const issue of deletes) {
    const key = `${issue.tableKey}::${issue.rowIndex}`
    if (seenDeletes.has(key)) continue
    seenDeletes.add(key)
    const table = datasetStore.tables[issue.tableKey]
    if (!table?.rows[issue.rowIndex]) continue
    const removed = { ...table.rows[issue.rowIndex] }
    table.rows.splice(issue.rowIndex, 1)
    datasetStore.cleansingLog.unshift({
      timestamp: new Date().toISOString(),
      table: issue.tableKey,
      sourceFile: table.sourceName || issue.tableKey,
      row: issue.rowIndex + 2,
      column: '(ทั้งแถว)',
      previousValue: JSON.stringify(removed),
      newValue: '(ลบแถวอัตโนมัติ)',
      actor: 'auto-fix',
    })
    totalApplied += 1
  }

  const finalValidation = validateDatasetTables(datasetStore.tables)
  datasetStore.datasetVersion += 1
  datasetStore.setValidationResult(finalValidation)
  return { applied: totalApplied, validation: finalValidation }
}
