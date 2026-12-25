import {
  CANONICAL_DAYS,
  CANONICAL_ROOM_TYPES,
  DAY_ALIASES,
  DAY_ORDER_MAP,
  parseBlockPattern,
  parseGroupIds,
  TABLE_SCHEMAS,
} from './schema.js'

const THAI_DIGITS = {
  '๐': '0',
  '๑': '1',
  '๒': '2',
  '๓': '3',
  '๔': '4',
  '๕': '5',
  '๖': '6',
  '๗': '7',
  '๘': '8',
  '๙': '9',
}

const INTEGER_COLUMNS = {
  timeslots: ['day_order', 'period', 'is_available'],
  teachers: ['max_periods_per_day', 'max_periods_per_week'],
  teacher_unavailability: ['period'],
  rooms: ['capacity'],
  subjects: ['theory', 'practice', 'credits', 'periods_per_week'],
  groups: ['size'],
  sections: ['total_students', 'periods_per_week'],
}

const CANONICAL_ROOM_MAP = Object.fromEntries(CANONICAL_ROOM_TYPES.map((t) => [t.toLowerCase(), t]))

function replaceThaiDigits(str) {
  return String(str || '').replace(/[๐-๙]/g, (ch) => THAI_DIGITS[ch] ?? ch)
}

function normalizeIntegerSuggestion(raw) {
  const trimmed = replaceThaiDigits(String(raw ?? '')).trim()
  if (!trimmed) return null
  // Unambiguous ".0" cleanup e.g. "40.0" -> "40"
  if (/^-?\d+\.0+$/.test(trimmed)) {
    return String(Number(trimmed))
  }
  if (/^-?\d+$/.test(trimmed) && trimmed !== String(raw)) {
    return trimmed
  }
  return null
}

function normalizeTimeRange(raw) {
  const s = replaceThaiDigits(String(raw ?? '')).trim()
  if (!s) return null
  // Match forms like "8.00-9.00", "8:00 - 9:00 น.", "08:00-09:00"
  const m = s.match(/^(\d{1,2})[:.](\d{2})\s*(?:น\.?)?\s*[-–]\s*(\d{1,2})[:.](\d{2})\s*(?:น\.?)?$/)
  if (!m) return null
  const h1 = Number(m[1])
  const m1 = Number(m[2])
  const h2 = Number(m[3])
  const m2 = Number(m[4])
  if (h1 > 23 || h2 > 23 || m1 > 59 || m2 > 59) return null
  const formatted = `${String(h1).padStart(2, '0')}:${String(m1).padStart(2, '0')}-${String(h2).padStart(2, '0')}:${String(m2).padStart(2, '0')}`
  return formatted !== raw ? formatted : null
}

function makeIssueId(parts) {
  return parts.join('::')
}

/**
 * Validate all 9 Vocational Scheduling tables.
 * Strictly separates:
 * - autoFixable: true  (100% deterministic: whitespace, blank rows, exact duplicates, canonical casing, unambiguous digits/time)
 * - autoFixable: false (manual review only: missing required values, unknown enums, broken FKs, conflicting PKs, H1-H12 infeasibility)
 */
export function validateDatasetTables(tables) {
  const errors = []
  const warnings = []

  const pushIssue = (severity, issue) => {
    const id = makeIssueId([
      severity,
      issue.tableKey,
      issue.rowIndex ?? 'table',
      issue.column || 'row',
      issue.code,
    ])
    const entry = {
      id,
      severity,
      autoFixable: Boolean(issue.autoFixable),
      fixKind: issue.fixKind || (issue.autoFixable ? 'cell' : 'manual'),
      isPrimaryKey: Boolean(issue.isPrimaryKey),
      ...issue,
    }
    if (severity === 'error') errors.push(entry)
    else warnings.push(entry)
  }

  // 1. Table presence & empty checks
  for (const schema of TABLE_SCHEMAS) {
    const t = tables[schema.key]
    if (!t?.loaded) {
      pushIssue('error', {
        code: 'MISSING_TABLE',
        tableKey: schema.key,
        rowIndex: null,
        column: '',
        autoFixable: false,
        titleTh: `ยังไม่ได้นำเข้าตาราง ${schema.key}`,
        titleEn: `Missing required table ${schema.key}`,
        reasonTh: `กรุณากลับไปอัปโหลดตาราง ${schema.key} ให้ครบทั้ง 9 ตาราง`,
        reasonEn: `Please upload table ${schema.key} so all 9 tables are loaded.`,
      })
      continue
    }
    if (!schema.allowEmpty && t.rows.length === 0) {
      pushIssue('error', {
        code: 'EMPTY_TABLE',
        tableKey: schema.key,
        rowIndex: null,
        column: '',
        autoFixable: false,
        titleTh: `ตาราง ${schema.key} ไม่มีแถวข้อมูล`,
        titleEn: `Table ${schema.key} has 0 rows`,
        reasonTh: `ตาราง ${schema.key} ต้องมีข้อมูลอย่างน้อย 1 แถว`,
        reasonEn: `Table ${schema.key} must contain at least 1 row.`,
      })
    }
  }

  // 2. Per-table row checks: blank rows, exact duplicates, whitespace, enums, integers, primary keys
  for (const schema of TABLE_SCHEMAS) {
    const t = tables[schema.key]
    if (!t?.loaded) continue

    const seenExactRows = new Map()
    const seenPrimaryKeys = new Map()
    const intCols = INTEGER_COLUMNS[schema.key] || []

    t.rows.forEach((row, rowIndex) => {
      // 2a. Completely blank row (Auto-Fixable: delete row)
      const isBlank = schema.columns.every((col) => String(row[col] ?? '').trim() === '')
      if (isBlank) {
        pushIssue('error', {
          code: 'BLANK_ROW',
          tableKey: schema.key,
          rowIndex,
          column: schema.columns[0],
          originalValue: '(แถวว่าง)',
          suggestedValue: '(ลบแถวว่าง)',
          autoFixable: true,
          fixKind: 'delete_row',
          titleTh: 'พบแถวว่างทั้งแถว',
          titleEn: 'Completely blank row',
          reasonTh: 'สามารถลบแถวว่างออกได้อัตโนมัติอย่างปลอดภัย',
          reasonEn: 'Safe to remove blank row automatically.',
        })
        return
      }

      // 2b. 100% Exact duplicate row (Auto-Fixable: delete duplicate row)
      const signature = JSON.stringify(schema.columns.map((c) => String(row[c] ?? '').trim()))
      if (seenExactRows.has(signature)) {
        const firstIdx = seenExactRows.get(signature)
        pushIssue('error', {
          code: 'EXACT_DUPLICATE_ROW',
          tableKey: schema.key,
          rowIndex,
          column: schema.columns[0],
          originalValue: `ซ้ำกับแถวที่ ${firstIdx + 2}`,
          suggestedValue: '(ลบแถวที่ซ้ำ)',
          autoFixable: true,
          fixKind: 'delete_row',
          titleTh: 'พบแถวข้อมูลซ้ำกัน 100%',
          titleEn: '100% exact duplicate row',
          reasonTh: `ข้อมูลทุกช่องซ้ำกับแถวที่ ${firstIdx + 2} สามารถลบแถวซ้ำได้อัตโนมัติ`,
          reasonEn: `Identical to row ${firstIdx + 2}; safe to remove duplicate automatically.`,
        })
        return
      }
      seenExactRows.set(signature, rowIndex)

      // 2c. Cell-level checks
      for (const col of schema.columns) {
        const raw = row[col] ?? ''
        const str = String(raw)
        const trimmed = str.trim()
        const isPk = schema.primaryKey.includes(col)

        // Leading/trailing whitespace (Auto-Fixable)
        if (str !== trimmed) {
          pushIssue('error', {
            code: 'WHITESPACE',
            tableKey: schema.key,
            rowIndex,
            column: col,
            originalValue: str,
            suggestedValue: trimmed,
            autoFixable: true,
            isPrimaryKey: isPk,
            titleTh: `มีช่องว่างหัว-ท้ายในคอลัมน์ ${col}`,
            titleEn: `Leading/trailing whitespace in ${col}`,
            reasonTh: 'ตัดช่องว่างหัว-ท้ายอัตโนมัติเพื่อให้การอ้างอิงตรงกัน',
            reasonEn: 'Trim extra whitespace so IDs and values match cleanly.',
          })
        }

        // Required field check (Manual Review)
        if (schema.requiredColumns.includes(col) && trimmed === '') {
          pushIssue('error', {
            code: 'MISSING_REQUIRED',
            tableKey: schema.key,
            rowIndex,
            column: col,
            originalValue: '',
            autoFixable: false,
            titleTh: `คอลัมน์จำเป็น ${col} ว่างเปล่า`,
            titleEn: `Required field ${col} is empty`,
            reasonTh: 'ต้องกรอกค่าให้ครบด้วยตนเอง ระบบไม่เดาข้อมูลแทน',
            reasonEn: 'Required field cannot be guessed; please enter manually.',
          })
          continue
        }

        if (trimmed === '') continue

        // Integer columns
        if (intCols.includes(col)) {
          const autoInt = normalizeIntegerSuggestion(str)
          if (autoInt !== null && autoInt !== str) {
            pushIssue('error', {
              code: 'INT_FORMAT',
              tableKey: schema.key,
              rowIndex,
              column: col,
              originalValue: str,
              suggestedValue: autoInt,
              autoFixable: true,
              isPrimaryKey: isPk,
              titleTh: `รูปแบบตัวเลขในคอลัมน์ ${col} ไม่มาตรฐาน`,
              titleEn: `Non-standard integer format in ${col}`,
              reasonTh: `แปลงเป็นจำนวนเต็มมาตรฐาน '${autoInt}' ได้อย่างปลอดภัย`,
              reasonEn: `Safely normalize to integer '${autoInt}'.`,
            })
          } else if (!/^-?\d+$/.test(trimmed)) {
            pushIssue('error', {
              code: 'INVALID_INTEGER',
              tableKey: schema.key,
              rowIndex,
              column: col,
              originalValue: str,
              autoFixable: false,
              titleTh: `ค่าในคอลัมน์ ${col} ไม่ใช่จำนวนเต็ม`,
              titleEn: `Invalid integer in ${col}`,
              reasonTh: `พบค่า '${trimmed}' กรุณาแก้ไขเป็นตัวเลขจำนวนเต็ม`,
              reasonEn: `Found '${trimmed}'; please enter a valid integer.`,
            })
          } else {
            const num = Number(trimmed)
            if (col === 'is_available') {
              if (num !== 0 && num !== 1) {
                pushIssue('error', {
                  code: 'INVALID_AVAILABILITY',
                  tableKey: schema.key,
                  rowIndex,
                  column: col,
                  originalValue: str,
                  autoFixable: false,
                  titleTh: 'is_available ต้องเป็น 0 หรือ 1',
                  titleEn: 'is_available must be 0 or 1',
                  reasonTh: `พบค่า '${trimmed}' (1 = จัดสอนได้, 0 = ห้ามจัดสอน)`,
                  reasonEn: `Found '${trimmed}' (1 = available, 0 = blocked).`,
                })
              }
            } else if (['theory', 'practice'].includes(col)) {
              if (num < 0) {
                pushIssue('error', {
                  code: 'NEGATIVE_NUMBER',
                  tableKey: schema.key,
                  rowIndex,
                  column: col,
                  originalValue: str,
                  autoFixable: false,
                  titleTh: `คอลัมน์ ${col} ห้ามติดลบ`,
                  titleEn: `${col} cannot be negative`,
                  reasonTh: `พบค่าติดลบ '${trimmed}'`,
                  reasonEn: `Found negative number '${trimmed}'.`,
                })
              }
            } else if (num <= 0) {
              pushIssue('error', {
                code: 'NON_POSITIVE_NUMBER',
                tableKey: schema.key,
                rowIndex,
                column: col,
                originalValue: str,
                autoFixable: false,
                titleTh: `คอลัมน์ ${col} ต้องมากกว่า 0`,
                titleEn: `${col} must be greater than 0`,
                reasonTh: `พบค่า '${trimmed}' ซึ่งต้องเป็นจำนวนเต็มบวก`,
                reasonEn: `Found '${trimmed}'; must be a positive integer.`,
              })
            }
          }
        }

        // Canonical day check
        if (col === 'day') {
          const aliasKey = trimmed.toLowerCase()
          const canonical = DAY_ALIASES[trimmed] || DAY_ALIASES[aliasKey]
          if (canonical && canonical !== trimmed) {
            pushIssue('error', {
              code: 'DAY_CANONICAL',
              tableKey: schema.key,
              rowIndex,
              column: col,
              originalValue: str,
              suggestedValue: canonical,
              autoFixable: true,
              isPrimaryKey: isPk,
              titleTh: `ปรับชื่อวัน '${trimmed}' ให้ตรงมาตรฐาน`,
              titleEn: `Normalize day '${trimmed}'`,
              reasonTh: `แปลงเป็น '${canonical}' ตามชื่อวันมาตรฐานในระบบ`,
              reasonEn: `Normalize to canonical day '${canonical}'.`,
            })
          } else if (!canonical) {
            pushIssue('error', {
              code: 'UNKNOWN_DAY',
              tableKey: schema.key,
              rowIndex,
              column: col,
              originalValue: str,
              autoFixable: false,
              titleTh: `ไม่รู้จักชื่อวัน '${trimmed}'`,
              titleEn: `Unknown day '${trimmed}'`,
              reasonTh: `ต้องเป็นหนึ่งใน: ${CANONICAL_DAYS.join(', ')}`,
              reasonEn: `Must be one of: ${CANONICAL_DAYS.join(', ')}.`,
            })
          }
        }

        // Time format check in timeslots
        if (schema.key === 'timeslots' && col === 'time') {
          const normTime = normalizeTimeRange(str)
          if (normTime) {
            pushIssue('error', {
              code: 'TIME_FORMAT',
              tableKey: schema.key,
              rowIndex,
              column: col,
              originalValue: str,
              suggestedValue: normTime,
              autoFixable: true,
              titleTh: 'รูปแบบช่วงเวลาไม่มาตรฐาน',
              titleEn: 'Non-standard time range',
              reasonTh: `ปรับเป็น '${normTime}' อัตโนมัติ`,
              reasonEn: `Normalize time range to '${normTime}'.`,
            })
          }
        }

        // Canonical room_type / required_room_type check
        if (col === 'room_type' || col === 'required_room_type') {
          const lower = trimmed.toLowerCase()
          const canonical = CANONICAL_ROOM_MAP[lower]
          if (canonical && canonical !== trimmed) {
            pushIssue('error', {
              code: 'ROOM_TYPE_CASING',
              tableKey: schema.key,
              rowIndex,
              column: col,
              originalValue: str,
              suggestedValue: canonical,
              autoFixable: true,
              titleTh: `ปรับตัวพิมพ์ประเภทห้อง '${trimmed}'`,
              titleEn: `Normalize room type casing '${trimmed}'`,
              reasonTh: `ปรับเป็น '${canonical}' ให้ตรงค่ามาตรฐาน`,
              reasonEn: `Normalize to canonical room type '${canonical}'.`,
            })
          } else if (!canonical) {
            pushIssue('error', {
              code: 'UNKNOWN_ROOM_TYPE',
              tableKey: schema.key,
              rowIndex,
              column: col,
              originalValue: str,
              autoFixable: false,
              titleTh: `ประเภทห้อง '${trimmed}' ไม่อยู่ในรายการมาตรฐาน`,
              titleEn: `Unknown room type '${trimmed}'`,
              reasonTh: `กรุณาเลือกจาก: ${CANONICAL_ROOM_TYPES.join(', ')}`,
              reasonEn: `Must be one of: ${CANONICAL_ROOM_TYPES.join(', ')}.`,
            })
          }
        }

        // group_ids whitespace cleanup in sections
        if (schema.key === 'sections' && col === 'group_ids') {
          const cleanedGroups = parseGroupIds(trimmed).join(';')
          if (cleanedGroups && cleanedGroups !== trimmed) {
            pushIssue('error', {
              code: 'GROUP_IDS_FORMAT',
              tableKey: schema.key,
              rowIndex,
              column: col,
              originalValue: str,
              suggestedValue: cleanedGroups,
              autoFixable: true,
              titleTh: 'จัดรูปแบบตัวคั่น group_ids',
              titleEn: 'Normalize group_ids separator',
              reasonTh: `ปรับเป็น '${cleanedGroups}' (คั่นด้วย ; ไม่มีช่องว่าง)`,
              reasonEn: `Normalize to '${cleanedGroups}'.`,
            })
          }
        }

        // block_pattern format check
        if (col === 'block_pattern') {
          const compact = replaceThaiDigits(trimmed).replace(/\s+/g, '')
          if (compact !== trimmed && parseBlockPattern(compact).length > 0) {
            pushIssue('error', {
              code: 'BLOCK_PATTERN_FORMAT',
              tableKey: schema.key,
              rowIndex,
              column: col,
              originalValue: str,
              suggestedValue: compact,
              autoFixable: true,
              titleTh: 'จัดรูปแบบ block_pattern',
              titleEn: 'Normalize block_pattern formatting',
              reasonTh: `ปรับเป็น '${compact}'`,
              reasonEn: `Normalize to '${compact}'.`,
            })
          } else {
            const blocks = parseBlockPattern(compact)
            if (blocks.length === 0) {
              pushIssue('error', {
                code: 'INVALID_BLOCK_PATTERN',
                tableKey: schema.key,
                rowIndex,
                column: col,
                originalValue: str,
                autoFixable: false,
                titleTh: `รูปแบบ block_pattern '${trimmed}' ไม่ถูกต้อง`,
                titleEn: `Invalid block_pattern '${trimmed}'`,
                reasonTh: 'ต้องเป็นตัวเลขบวก เช่น 2, 3, 4 หรือ 2+2',
                reasonEn: 'Use positive integers separated by +, e.g. 2, 3, 4, or 2+2.',
              })
            } else {
              const sum = blocks.reduce((a, b) => a + b, 0)
              const ppw = Number(row.periods_per_week)
              if (Number.isInteger(ppw) && ppw > 0 && sum !== ppw) {
                pushIssue('error', {
                  code: 'BLOCK_SUM_MISMATCH',
                  tableKey: schema.key,
                  rowIndex,
                  column: col,
                  originalValue: str,
                  autoFixable: false,
                  titleTh: `ผลรวม block_pattern (${sum}) ไม่เท่ากับ periods_per_week (${ppw})`,
                  titleEn: `block_pattern sum (${sum}) != periods_per_week (${ppw})`,
                  reasonTh: 'กรุณาปรับ block_pattern หรือ periods_per_week ให้สอดคล้องกัน (H12)',
                  reasonEn: 'Adjust block_pattern or periods_per_week so they match (H12).',
                })
              }
              if (blocks.some((b) => b > 4)) {
                pushIssue('error', {
                  code: 'BLOCK_EXCEEDS_HALF_DAY',
                  tableKey: schema.key,
                  rowIndex,
                  column: col,
                  originalValue: str,
                  autoFixable: false,
                  titleTh: `ช่วงคาบใน block_pattern เกิน 4 คาบติดกัน`,
                  titleEn: 'Block length exceeds 4 consecutive periods',
                  reasonTh: 'ช่วงเช้ามี 4 คาบ (1–4) และบ่ายมี 4 คาบ (5–8) ไม่สามารถจัดเกิน 4 คาบติดกันโดยไม่คร่อมพักเที่ยง (H9)',
                  reasonEn: 'Morning (P1–P4) and afternoon (P5–P8) have 4 periods each; >4 cannot fit without crossing lunch (H9).',
                })
              }
            }
          }
        }
      }

      // 2d. day_order mismatch with canonical day in timeslots
      if (schema.key === 'timeslots') {
        const canonicalDay = DAY_ALIASES[String(row.day ?? '').trim()]
        const expectedOrder = canonicalDay ? String(DAY_ORDER_MAP[canonicalDay]) : ''
        if (expectedOrder && String(row.day_order ?? '').trim() !== expectedOrder) {
          pushIssue('error', {
            code: 'DAY_ORDER_MISMATCH',
            tableKey: 'timeslots',
            rowIndex,
            column: 'day_order',
            originalValue: String(row.day_order ?? ''),
            suggestedValue: expectedOrder,
            autoFixable: true,
            titleTh: `ลำดับวัน day_order ไม่ตรงกับวัน ${canonicalDay}`,
            titleEn: `day_order mismatch for ${canonicalDay}`,
            reasonTh: `วัน ${canonicalDay} ควรมี day_order = ${expectedOrder}`,
            reasonEn: `${canonicalDay} should have day_order = ${expectedOrder}.`,
          })
        }
      }

      // 2e. Conflicting duplicate primary key (Manual Review — never auto-deleted)
      const pkVal = schema.primaryKey.map((k) => String(row[k] ?? '').trim()).join('|')
      if (pkVal && !pkVal.split('|').includes('')) {
        if (seenPrimaryKeys.has(pkVal)) {
          const prevRow = seenPrimaryKeys.get(pkVal)
          pushIssue('error', {
            code: 'CONFLICTING_DUPLICATE_PK',
            tableKey: schema.key,
            rowIndex,
            column: schema.primaryKey[0],
            originalValue: pkVal,
            autoFixable: false,
            titleTh: `รหัสหลักซ้ำกันแบบข้อมูลขัดแย้ง (${pkVal})`,
            titleEn: `Conflicting duplicate primary key (${pkVal})`,
            reasonTh: `ซ้ำกับแถวที่ ${prevRow + 2} แต่รายละเอียดช่องอื่นไม่เหมือนกัน ต้องตรวจสอบด้วยตนเอง`,
            reasonEn: `Conflicts with row ${prevRow + 2} with different fields; manual review required.`,
          })
        } else {
          seenPrimaryKeys.set(pkVal, rowIndex)
        }
      }
    })
  }

  // 3. Cross-table Foreign Keys & H1-H12 Feasibility Checks
  const teacherIds = new Set((tables.teachers?.rows || []).map((r) => String(r.teacher_id ?? '').trim()).filter(Boolean))
  const roomRows = tables.rooms?.rows || []
  const subjectMap = new Map((tables.subjects?.rows || []).map((r) => [String(r.subject_id ?? '').trim(), r]))
  const groupMap = new Map((tables.groups?.rows || []).map((r) => [String(r.group_id ?? '').trim(), r]))
  const sectionMap = new Map((tables.sections?.rows || []).map((r) => [String(r.section_id ?? '').trim(), r]))
  const studentSet = new Set((tables.students?.rows || []).map((r) => String(r.student_id ?? '').trim()).filter(Boolean))
  const timeslotKeySet = new Set(
    (tables.timeslots?.rows || []).map((r) => `${String(r.day ?? '').trim()}|${String(r.period ?? '').trim()}`),
  )
  const availableSlotsCount = (tables.timeslots?.rows || []).filter((r) => String(r.is_available ?? '').trim() === '1').length

  // teacher_unavailability FK checks
  if (tables.teacher_unavailability?.loaded) {
    tables.teacher_unavailability.rows.forEach((row, rowIndex) => {
      const tid = String(row.teacher_id ?? '').trim()
      if (tid && teacherIds.size > 0 && !teacherIds.has(tid)) {
        pushIssue('error', {
          code: 'FK_TEACHER_MISSING',
          tableKey: 'teacher_unavailability',
          rowIndex,
          column: 'teacher_id',
          originalValue: tid,
          autoFixable: false,
          titleTh: `ไม่พบรหัสครู '${tid}' ในตาราง teachers`,
          titleEn: `Unknown teacher_id '${tid}'`,
          reasonTh: 'กรุณาเลือกรหัสครูที่มีอยู่จริงในตาราง teachers',
          reasonEn: 'Select an existing teacher_id from teachers table.',
        })
      }
      const d = String(row.day ?? '').trim()
      const p = String(row.period ?? '').trim()
      if (d && p && timeslotKeySet.size > 0 && !timeslotKeySet.has(`${d}|${p}`)) {
        pushIssue('warning', {
          code: 'UNAVAIL_SLOT_NOT_FOUND',
          tableKey: 'teacher_unavailability',
          rowIndex,
          column: 'period',
          originalValue: `${d} คาบ ${p}`,
          autoFixable: false,
          titleTh: `ไม่พบช่วงเวลา ${d} คาบ ${p} ในตาราง timeslots`,
          titleEn: `Timeslot ${d} P${p} not in timeslots`,
          reasonTh: 'ตรวจสอบชื่อวันและหมายเลขคาบให้ตรงกับตาราง timeslots',
          reasonEn: 'Verify day and period exist in timeslots.',
        })
      }
    })
  }

  // students FK checks
  if (tables.students?.loaded && groupMap.size > 0) {
    tables.students.rows.forEach((row, rowIndex) => {
      const gid = String(row.group_id ?? '').trim()
      if (gid && !groupMap.has(gid)) {
        pushIssue('error', {
          code: 'FK_GROUP_MISSING',
          tableKey: 'students',
          rowIndex,
          column: 'group_id',
          originalValue: gid,
          autoFixable: false,
          titleTh: `ไม่พบกลุ่มเรียน '${gid}' ในตาราง groups`,
          titleEn: `Unknown group_id '${gid}'`,
          reasonTh: 'รหัสกลุ่มเรียนของนักศึกษาไม่ตรงกับตาราง groups',
          reasonEn: 'Student group_id does not exist in groups table.',
        })
      }
    })
  }

  // extra_enrollments FK checks (H4)
  if (tables.extra_enrollments?.loaded) {
    tables.extra_enrollments.rows.forEach((row, rowIndex) => {
      const sid = String(row.student_id ?? '').trim()
      const secId = String(row.section_id ?? '').trim()
      const subjId = String(row.subject_id ?? '').trim()
      if (sid && studentSet.size > 0 && !studentSet.has(sid)) {
        pushIssue('error', {
          code: 'FK_STUDENT_MISSING',
          tableKey: 'extra_enrollments',
          rowIndex,
          column: 'student_id',
          originalValue: sid,
          autoFixable: false,
          titleTh: `ไม่พบรหัสนักศึกษา '${sid}' ในตาราง students`,
          titleEn: `Unknown student_id '${sid}'`,
          reasonTh: 'ต้องมีรหัสนักศึกษาอยู่ในตาราง students เพื่อตรวจสอบกฎ H4',
          reasonEn: 'student_id must exist in students table for H4 checking.',
        })
      }
      if (secId && sectionMap.size > 0 && !sectionMap.has(secId)) {
        pushIssue('error', {
          code: 'FK_SECTION_MISSING',
          tableKey: 'extra_enrollments',
          rowIndex,
          column: 'section_id',
          originalValue: secId,
          autoFixable: false,
          titleTh: `ไม่พบรหัสตอนเรียน '${secId}' ในตาราง sections`,
          titleEn: `Unknown section_id '${secId}'`,
          reasonTh: 'รหัสตอนเรียนที่ลงข้ามกลุ่มไม่มีอยู่ในตาราง sections',
          reasonEn: 'Referenced section_id does not exist in sections table.',
        })
      } else if (secId && subjId && sectionMap.has(secId)) {
        const secSubj = String(sectionMap.get(secId).subject_id ?? '').trim()
        if (secSubj && secSubj !== subjId) {
          pushIssue('warning', {
            code: 'EXTRA_SUBJECT_MISMATCH',
            tableKey: 'extra_enrollments',
            rowIndex,
            column: 'subject_id',
            originalValue: subjId,
            autoFixable: false,
            titleTh: `รหัสวิชา '${subjId}' ไม่ตรงกับตอนเรียน ${secId} (${secSubj})`,
            titleEn: `subject_id '${subjId}' mismatches section ${secId} (${secSubj})`,
            reasonTh: 'ตรวจสอบรหัสวิชาใน extra_enrollments ให้ตรงกับตาราง sections',
            reasonEn: 'Ensure subject_id matches the referenced section.',
          })
        }
      }
    })
  }

  // sections FK & Capacity / Workload checks (H5, H6, H11)
  const teacherLoadMap = new Map()
  const groupLoadMap = new Map()

  if (tables.sections?.loaded) {
    tables.sections.rows.forEach((row, rowIndex) => {
      const subjId = String(row.subject_id ?? '').trim()
      const tid = String(row.teacher_id ?? '').trim()
      const gids = parseGroupIds(row.group_ids)
      const reqType = String(row.required_room_type ?? '').trim()
      const totalStudents = Number(row.total_students) || 0
      const ppw = Number(row.periods_per_week) || 0

      if (subjId && subjectMap.size > 0 && !subjectMap.has(subjId)) {
        pushIssue('error', {
          code: 'FK_SUBJECT_MISSING',
          tableKey: 'sections',
          rowIndex,
          column: 'subject_id',
          originalValue: subjId,
          autoFixable: false,
          titleTh: `ไม่พบรหัสวิชา '${subjId}' ในตาราง subjects`,
          titleEn: `Unknown subject_id '${subjId}'`,
          reasonTh: 'รหัสวิชาในตอนเรียนไม่มีอยู่ในตาราง subjects',
          reasonEn: 'Referenced subject_id not found in subjects table.',
        })
      }

      if (tid && teacherIds.size > 0 && !teacherIds.has(tid)) {
        pushIssue('error', {
          code: 'FK_TEACHER_MISSING',
          tableKey: 'sections',
          rowIndex,
          column: 'teacher_id',
          originalValue: tid,
          autoFixable: false,
          titleTh: `ไม่พบรหัสครู '${tid}' ในตาราง teachers`,
          titleEn: `Unknown teacher_id '${tid}'`,
          reasonTh: 'กรุณาเลือกรหัสครูผู้สอนที่มีอยู่จริงในตาราง teachers',
          reasonEn: 'Select an existing teacher_id from teachers table.',
        })
      }

      for (const gid of gids) {
        if (groupMap.size > 0 && !groupMap.has(gid)) {
          pushIssue('error', {
            code: 'FK_GROUP_MISSING',
            tableKey: 'sections',
            rowIndex,
            column: 'group_ids',
            originalValue: gid,
            autoFixable: false,
            titleTh: `ไม่พบกลุ่มเรียน '${gid}' ในตาราง groups`,
            titleEn: `Unknown group_id '${gid}'`,
            reasonTh: 'ตรวจสอบรหัสกลุ่มเรียนในคอลัมน์ group_ids (คั่นด้วย ;)',
            reasonEn: 'Check group_id values in group_ids (;-separated).',
          })
        }
        groupLoadMap.set(gid, (groupLoadMap.get(gid) || 0) + ppw)
      }

      if (tid) {
        teacherLoadMap.set(tid, (teacherLoadMap.get(tid) || 0) + ppw)
      }

      // H5 + H6: Must have at least one room matching type & capacity
      if (reqType && CANONICAL_ROOM_TYPES.includes(reqType) && roomRows.length > 0 && totalStudents > 0) {
        const matchingRooms = roomRows.filter((rm) => String(rm.room_type ?? '').trim() === reqType)
        if (matchingRooms.length === 0) {
          pushIssue('error', {
            code: 'NO_MATCHING_ROOM_TYPE',
            tableKey: 'sections',
            rowIndex,
            column: 'required_room_type',
            originalValue: reqType,
            autoFixable: false,
            titleTh: `ไม่มีห้องประเภท '${reqType}' ในตาราง rooms (H5)`,
            titleEn: `No room of type '${reqType}' exists (H5)`,
            reasonTh: 'ตอนเรียนนี้ไม่สามารถจัดห้องได้ตามกฎ H5',
            reasonEn: 'No room matches required_room_type (H5).',
          })
        } else {
          const maxCap = Math.max(...matchingRooms.map((rm) => Number(rm.capacity) || 0))
          if (totalStudents > maxCap) {
            pushIssue('error', {
              code: 'ROOM_CAPACITY_EXCEEDED',
              tableKey: 'sections',
              rowIndex,
              column: 'total_students',
              originalValue: String(totalStudents),
              autoFixable: false,
              titleTh: `จำนวน นศ. (${totalStudents}) เกินความจุสูงสุดของห้อง '${reqType}' (${maxCap}) (H6)`,
              titleEn: `total_students (${totalStudents}) exceeds max '${reqType}' capacity (${maxCap}) (H6)`,
              reasonTh: 'ต้องเพิ่มความจุห้องหรือเปลี่ยน required_room_type เป็น hall ที่มีที่นั่งเพียงพอ',
              reasonEn: 'Increase room capacity or assign a larger room type (e.g. hall).',
            })
          }
        }
      }
    })
  }

  // H11: Teacher weekly workload exceeds max_periods_per_week
  if (tables.teachers?.loaded) {
    tables.teachers.rows.forEach((row, rowIndex) => {
      const tid = String(row.teacher_id ?? '').trim()
      const maxWeek = Number(row.max_periods_per_week) || 0
      const assigned = teacherLoadMap.get(tid) || 0
      if (tid && maxWeek > 0 && assigned > maxWeek) {
        pushIssue('error', {
          code: 'TEACHER_WEEKLY_OVERLOAD',
          tableKey: 'teachers',
          rowIndex,
          column: 'max_periods_per_week',
          originalValue: `${assigned}/${maxWeek}`,
          autoFixable: false,
          titleTh: `ครู ${tid} มีภาระสอนรวม ${assigned} คาบ เกินเพดาน ${maxWeek} คาบ/สัปดาห์ (H11)`,
          titleEn: `Teacher ${tid} assigned ${assigned} periods > cap ${maxWeek}/week (H11)`,
          reasonTh: 'กรุณาปรับ max_periods_per_week หรือโอนบางตอนเรียนให้ครูท่านอื่น',
          reasonEn: 'Increase max_periods_per_week or reassign sections to another teacher.',
        })
      }
    })
  }

  // Group weekly load > available slots
  if (tables.groups?.loaded && availableSlotsCount > 0) {
    tables.groups.rows.forEach((row, rowIndex) => {
      const gid = String(row.group_id ?? '').trim()
      const assigned = groupLoadMap.get(gid) || 0
      if (gid && assigned > availableSlotsCount) {
        pushIssue('error', {
          code: 'GROUP_SLOTS_EXCEEDED',
          tableKey: 'groups',
          rowIndex,
          column: 'group_id',
          originalValue: `${assigned}/${availableSlotsCount}`,
          autoFixable: false,
          titleTh: `กลุ่ม ${gid} มีคาบเรียนรวม ${assigned} คาบ เกินคาบที่เปิดสอนได้ (${availableSlotsCount})`,
          titleEn: `Group ${gid} has ${assigned} periods > ${availableSlotsCount} available slots`,
          reasonTh: 'ไม่สามารถจัดครบทุกคาบโดยไม่ชนกันได้ (H3/H8/H12)',
          reasonEn: 'Exceeds total available timeslots in the week.',
        })
      }
    })
  }

  const autoFixableCount = errors.filter((e) => e.autoFixable).length
  const manualCount = errors.length - autoFixableCount

  return {
    errors,
    warnings,
    autoFixableCount,
    manualCount,
    passed: errors.length === 0,
  }
}
