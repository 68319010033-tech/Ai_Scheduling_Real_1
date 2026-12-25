import { KNOWN_TABLES } from './uploadIngestor.js';

export const TABLE_SCHEMAS = {
  timeslots: {
    columns: ['day', 'day_order', 'period', 'time', 'is_available', 'note'],
    numericColumns: ['day_order', 'period', 'is_available'],
  },
  teachers: {
    columns: ['teacher_id', 'teacher_name', 'department', 'max_periods_per_day', 'max_periods_per_week'],
    numericColumns: ['max_periods_per_day', 'max_periods_per_week'],
  },
  teacher_unavailability: {
    columns: ['teacher_id', 'day', 'period', 'reason'],
    numericColumns: ['period'],
  },
  rooms: {
    columns: ['room_id', 'room_name', 'room_type', 'capacity', 'building'],
    numericColumns: ['capacity'],
  },
  subjects: {
    columns: [
      'subject_id',
      'subject_name',
      'department',
      'theory',
      'practice',
      'credits',
      'periods_per_week',
      'block_pattern',
      'room_type',
    ],
    numericColumns: ['theory', 'practice', 'credits', 'periods_per_week'],
  },
  groups: {
    columns: ['group_id', 'group_name', 'department', 'level', 'size'],
    numericColumns: ['size'],
  },
  sections: {
    columns: [
      'section_id',
      'subject_id',
      'subject_name',
      'teacher_id',
      'group_ids',
      'total_students',
      'periods_per_week',
      'block_pattern',
      'required_room_type',
    ],
    numericColumns: ['total_students', 'periods_per_week'],
  },
  students: {
    columns: ['student_id', 'student_name', 'group_id'],
    numericColumns: [],
  },
  extra_enrollments: {
    columns: ['student_id', 'section_id', 'subject_id', 'note'],
    numericColumns: [],
  },
};

const DAY_NORMALIZATION_MAP = new Map([
  ['monday', 'จันทร์'],
  ['mon', 'จันทร์'],
  ['วันจันทร์', 'จันทร์'],
  ['จันทร์', 'จันทร์'],
  ['tuesday', 'อังคาร'],
  ['tue', 'อังคาร'],
  ['tues', 'อังคาร'],
  ['วันอังคาร', 'อังคาร'],
  ['อังคาร', 'อังคาร'],
  ['wednesday', 'พุธ'],
  ['wed', 'พุธ'],
  ['วันพุธ', 'พุธ'],
  ['พุธ', 'พุธ'],
  ['thursday', 'พฤหัสบดี'],
  ['thu', 'พฤหัสบดี'],
  ['thur', 'พฤหัสบดี'],
  ['thurs', 'พฤหัสบดี'],
  ['วันพฤหัสบดี', 'พฤหัสบดี'],
  ['พฤหัสบดี', 'พฤหัสบดี'],
  ['พฤหัส', 'พฤหัสบดี'],
  ['friday', 'ศุกร์'],
  ['fri', 'ศุกร์'],
  ['วันศุกร์', 'ศุกร์'],
  ['ศุกร์', 'ศุกร์'],
  ['saturday', 'เสาร์'],
  ['sat', 'เสาร์'],
  ['วันเสาร์', 'เสาร์'],
  ['เสาร์', 'เสาร์'],
  ['sunday', 'อาทิตย์'],
  ['sun', 'อาทิตย์'],
  ['วันอาทิตย์', 'อาทิตย์'],
  ['อาทิตย์', 'อาทิตย์'],
]);

const HIDDEN_UNICODE_RE = /[\u200B-\u200D\uFEFF\u00A0]/g;

/**
 * Strict integer parser that rejects JS coercion traps ("", "   ", booleans, NaN, floats).
 */
export function parseStrictInt(raw) {
  if (raw === null || raw === undefined || typeof raw === 'boolean') {
    return { ok: false, value: null, wasString: false };
  }
  if (typeof raw === 'number') {
    if (Number.isSafeInteger(raw)) {
      return { ok: true, value: raw, wasString: false };
    }
    return { ok: false, value: null, wasString: false };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.replace(HIDDEN_UNICODE_RE, '').trim();
    if (!/^-?\d+$/.test(trimmed)) {
      return { ok: false, value: null, wasString: true };
    }
    const num = Number(trimmed);
    if (!Number.isSafeInteger(num)) {
      return { ok: false, value: null, wasString: true };
    }
    return { ok: true, value: num, wasString: true };
  }
  return { ok: false, value: null, wasString: false };
}

function cleanStringValue(raw) {
  if (raw === null || raw === undefined) return { value: null, changed: false };
  const s = String(raw);
  const cleaned = s.replace(HIDDEN_UNICODE_RE, ' ').replace(/\s+/g, ' ').trim();
  return {
    value: cleaned === '' ? null : cleaned,
    changed: cleaned !== s,
  };
}

function parseBlockPattern(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const parts = s.split('+').map((p) => p.trim());
  if (parts.some((p) => !/^\d+$/.test(p))) return null;
  const nums = parts.map(Number);
  if (nums.some((n) => n <= 0)) return null;
  return nums;
}

function synthesizeBlockPattern(periodsPerWeek) {
  if (!Number.isSafeInteger(periodsPerWeek) || periodsPerWeek <= 0) return null;
  if (periodsPerWeek <= 4) return String(periodsPerWeek);
  const blocks = [];
  let rem = periodsPerWeek;
  while (rem > 4) {
    if (rem === 5) {
      blocks.push(3, 2);
      rem = 0;
    } else if (rem === 6) {
      blocks.push(3, 3);
      rem = 0;
    } else {
      blocks.push(4);
      rem -= 4;
    }
  }
  if (rem > 0) blocks.push(rem);
  return blocks.join('+');
}

function medianInt(nums) {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * Core Dataset Auditor + Auto-Cleaner.
 *
 * @param {{ tables: Record<string, { headers: string[], rows: Array<{ _rowNum: number, data: Record<string, any> }> }>, meta?: object }} ingested
 * @param {{ autoClean?: boolean }} options
 */
export function auditAndCleanDataset(ingested, options = {}) {
  const autoClean = Boolean(options.autoClean);
  const overrides = options.overrides && typeof options.overrides === 'object' ? options.overrides : {};
  const meta = ingested.meta || {};
  const rawTables = ingested.tables || {};

  const errors = [];
  const warnings = [];
  const info = [];
  const cleansingLog = [];
  const suggestedFixes = [];

  const addError = (sheet, row, field, code, message, suggestedFix = null) => {
    errors.push({ severity: 'error', sheet, row, field, code, message });
    if (suggestedFix) {
      suggestedFixes.push({ sheet, row, field, code, ...suggestedFix });
    }
  };

  const addWarning = (sheet, row, field, code, message, suggestedFix = null) => {
    warnings.push({ severity: 'warning', sheet, row, field, code, message });
    if (suggestedFix) {
      suggestedFixes.push({ sheet, row, field, code, ...suggestedFix });
    }
  };

  const addInfo = (sheet, row, field, code, message) => {
    info.push({ severity: 'info', sheet, row, field, code, message });
  };

  const logFix = (sheet, row, field, code, before, after, confidence, reason, extra = null) => {
    cleansingLog.push({ sheet, row, field, code, before, after, confidence, reason, ...(extra || {}) });
  };

  // 0. Check workbook-level sheet presence
  if (meta.sourceFormat && meta.sourceFormat.includes('xlsx') && meta.hasReadme === false) {
    addInfo('WORKBOOK', null, null, 'MISSING_README_SHEET', 'Workbook does not include a README sheet (optional; will be generated on clean export)');
  }
  for (const extraSheet of meta.unexpectedSheets || []) {
    addWarning('WORKBOOK', null, null, 'UNEXPECTED_SHEET', `Ignored unrecognized worksheet "${extraSheet}"`);
  }

  for (const tbl of KNOWN_TABLES) {
    if (!rawTables[tbl]) {
      addError(tbl, null, null, 'MISSING_TABLE', `Required table/sheet "${tbl}" is missing`);
    }
  }

  // Deep-clone rows for non-destructive processing & basic string/number normalization
  const working = {};
  for (const tbl of KNOWN_TABLES) {
    const schema = TABLE_SCHEMAS[tbl];
    const sourceRows = rawTables[tbl]?.rows || [];
    const textNumCounters = {};

    working[tbl] = sourceRows.map((entry) => {
      const rowNum = entry._rowNum;
      const cleanObj = {};

      for (const col of schema.columns) {
        const rawVal = entry.data[col] === undefined ? null : entry.data[col];

        if (schema.numericColumns.includes(col)) {
          const parsed = parseStrictInt(rawVal);
          if (parsed.ok) {
            if (parsed.wasString) {
              textNumCounters[col] = (textNumCounters[col] || 0) + 1;
            }
            cleanObj[col] = autoClean ? parsed.value : rawVal;
          } else {
            // Keep cleaned string or null for downstream domain validation
            cleanObj[col] = typeof rawVal === 'string' ? cleanStringValue(rawVal).value : rawVal;
          }
        } else {
          if (typeof rawVal === 'string') {
            const { value, changed } = cleanStringValue(rawVal);
            if (changed) {
              if (autoClean) {
                logFix(tbl, rowNum, col, 'WHITESPACE_TRIMMED', rawVal, value, 'exact', 'Removed leading/trailing/duplicate spaces or invisible Unicode characters');
                cleanObj[col] = value;
              } else {
                addWarning(tbl, rowNum, col, 'DIRTY_WHITESPACE', `Cell contains leading/trailing/extra spaces: ${JSON.stringify(rawVal)}`, {
                  action: 'TRIM_WHITESPACE',
                  before: rawVal,
                  after: value,
                  confidence: 'exact',
                });
                cleanObj[col] = rawVal;
              }
            } else {
              cleanObj[col] = value;
            }
          } else if (typeof rawVal === 'number' && !schema.numericColumns.includes(col)) {
            // IDs / block_pattern like 2 or 4 stored as Excel number -> stringify cleanly
            cleanObj[col] = String(rawVal);
          } else {
            cleanObj[col] = rawVal;
          }
        }
      }

      return { _rowNum: rowNum, data: cleanObj };
    });

    // Summarize text-encoded numeric columns cleanly instead of spamming 300 entries
    for (const [col, count] of Object.entries(textNumCounters)) {
      if (autoClean) {
        logFix(
          tbl,
          null,
          col,
          'TYPE_COERCED',
          `${count} text-typed number cell(s)`,
          `${count} strict integer cell(s)`,
          'exact',
          `Converted text-formatted numbers in ${tbl}.${col} to integers`,
        );
      } else {
        addWarning(
          tbl,
          null,
          col,
          'NUMERIC_STORED_AS_TEXT',
          `Column "${col}" has ${count} numeric value(s) stored as text strings instead of numbers`,
          {
            action: 'COERCE_TO_INTEGER',
            before: `${count} text values`,
            after: `${count} integers`,
            confidence: 'exact',
          },
        );
      }
    }
  }

  // Helper to safely read an int from a row (whether already coerced or still raw string in audit mode)
  const getInt = (val) => {
    const p = parseStrictInt(val);
    return p.ok ? p.value : null;
  };
  const getStr = (val) => (val === null || val === undefined ? '' : String(val).trim());

  // Apply explicit user overrides BEFORE domain auto-clean heuristics so user choices always win
  const applyFieldOverrides = (tbl, pkField, mapObj) => {
    if (!mapObj || typeof mapObj !== 'object' || Array.isArray(mapObj)) return;
    const schema = TABLE_SCHEMAS[tbl];
    for (const row of working[tbl] || []) {
      const pk = getStr(row.data[pkField]);
      if (!pk || !(pk in mapObj)) continue;
      const patch = mapObj[pk];
      if (!patch || typeof patch !== 'object') continue;
      for (const [col, nextVal] of Object.entries(patch)) {
        if (!schema.columns.includes(col)) continue;
        const coerced = schema.numericColumns.includes(col)
          ? (parseStrictInt(nextVal).ok ? parseStrictInt(nextVal).value : nextVal)
          : nextVal;
        const prevVal = row.data[col];
        if (prevVal !== coerced) {
          row.data[col] = coerced;
          logFix(tbl, row._rowNum, col, 'USER_OVERRIDE', prevVal, coerced, 'user_override', `Applied user override on ${tbl}[${pk}].${col}`);
        }
      }
    }
  };
  applyFieldOverrides('rooms', 'room_id', overrides.rooms);
  applyFieldOverrides('groups', 'group_id', overrides.groups);
  applyFieldOverrides('sections', 'section_id', overrides.sections);
  applyFieldOverrides('teachers', 'teacher_id', overrides.teachers);
  if (Array.isArray(overrides.teacher_unavailability)) {
    for (const item of overrides.teacher_unavailability) {
      if (!item || typeof item !== 'object') continue;
      const targetRow = parseStrictInt(item.row);
      if (!targetRow.ok) continue;
      const row = working.teacher_unavailability.find((r) => r._rowNum === targetRow.value);
      if (!row) continue;
      for (const col of ['day', 'period', 'reason']) {
        if (!(col in item)) continue;
        const nextVal = col === 'period' && parseStrictInt(item[col]).ok ? parseStrictInt(item[col]).value : item[col];
        if (row.data[col] !== nextVal) {
          logFix('teacher_unavailability', row._rowNum, col, 'USER_OVERRIDE', row.data[col], nextVal, 'user_override', `Applied user override on teacher_unavailability row ${row._rowNum}.${col}`);
          row.data[col] = nextVal;
        }
      }
    }
  }

  // =========================================================================
  // 1. TIMESLOTS
  // =========================================================================
  const validDays = new Set();
  const validDayPeriods = new Map(); // "day|period" -> is_available (0|1)
  const availPeriodsByDay = new Map();
  const seenTimeslots = new Set();
  const cleanTimeslots = [];

  for (const row of working.timeslots) {
    const d = row.data;
    const rawDay = getStr(d.day);
    const normDay = DAY_NORMALIZATION_MAP.get(rawDay.toLowerCase()) || rawDay;
    if (rawDay && normDay !== rawDay) {
      if (autoClean) {
        logFix('timeslots', row._rowNum, 'day', 'NORMALIZED_DAY_NAME', d.day, normDay, 'exact', `Normalized day "${rawDay}" -> "${normDay}"`);
        d.day = normDay;
      } else {
        addError('timeslots', row._rowNum, 'day', 'INVALID_DAY_NAME', `Non-standard day name "${rawDay}"`, {
          action: 'NORMALIZE_DAY_NAME',
          before: rawDay,
          after: normDay,
          confidence: 'exact',
        });
      }
    }
    const day = autoClean ? normDay : rawDay;
    const dayOrder = getInt(d.day_order);
    const period = getInt(d.period);
    const isAvail = getInt(d.is_available);

    if (!day || dayOrder === null || period === null || (isAvail !== 0 && isAvail !== 1)) {
      addError('timeslots', row._rowNum, null, 'INVALID_TIMESLOT', `Invalid timeslot row (day=${d.day}, day_order=${d.day_order}, period=${d.period}, is_available=${d.is_available})`);
      cleanTimeslots.push(row);
      continue;
    }

    const key = `${day}|${period}`;
    if (seenTimeslots.has(key)) {
      if (autoClean) {
        logFix('timeslots', row._rowNum, 'day,period', 'DROPPED_DUPLICATE_ROW', { ...d }, null, 'exact', `Dropped duplicate timeslot (${day}, period ${period})`);
        continue;
      }
      addError('timeslots', row._rowNum, 'day,period', 'DUPLICATE_PRIMARY_KEY', `Duplicate timeslot (${day}, period ${period})`, {
        action: 'DROP_DUPLICATE_ROW',
        before: { ...d },
        after: null,
        confidence: 'exact',
      });
    } else {
      seenTimeslots.add(key);
      validDays.add(day);
      validDayPeriods.set(key, isAvail);
      if (isAvail === 1) {
        if (!availPeriodsByDay.has(day)) availPeriodsByDay.set(day, []);
        availPeriodsByDay.get(day).push(period);
      }
    }
    cleanTimeslots.push(row);
  }
  working.timeslots = cleanTimeslots;

  // =========================================================================
  // 2. TEACHERS (deduplicate teacher_id + bounds check)
  // =========================================================================
  const teacherMap = new Map();
  const cleanTeachers = [];

  for (const row of working.teachers) {
    const d = row.data;
    const tid = getStr(d.teacher_id);
    if (!tid) {
      addError('teachers', row._rowNum, 'teacher_id', 'MISSING_PRIMARY_KEY', 'Missing teacher_id');
      cleanTeachers.push(row);
      continue;
    }
    if (teacherMap.has(tid)) {
      if (autoClean) {
        logFix('teachers', row._rowNum, 'teacher_id', 'DROPPED_DUPLICATE_ROW', { ...d }, null, 'exact', `Removed duplicate teacher_id "${tid}" (kept first record: ${teacherMap.get(tid).teacher_name})`);
        continue;
      }
      addError('teachers', row._rowNum, 'teacher_id', 'DUPLICATE_PRIMARY_KEY', `Duplicate teacher_id "${tid}" (${d.teacher_name || 'unnamed'})`, {
        action: 'DROP_DUPLICATE_ROW',
        before: { ...d },
        after: null,
        confidence: 'exact',
      });
      cleanTeachers.push(row);
      continue;
    }

    if (!getStr(d.teacher_name)) {
      addError('teachers', row._rowNum, 'teacher_name', 'MISSING_REQUIRED_FIELD', `Teacher "${tid}" is missing teacher_name`);
    }
    if (!getStr(d.department)) {
      addError('teachers', row._rowNum, 'department', 'MISSING_REQUIRED_FIELD', `Teacher "${tid}" is missing department`);
    }
    const mpd = getInt(d.max_periods_per_day);
    const mpw = getInt(d.max_periods_per_week);
    if (mpd === null || mpd <= 0 || mpd > 12) {
      addError('teachers', row._rowNum, 'max_periods_per_day', 'INVALID_BOUNDS', `Teacher "${tid}" has invalid max_periods_per_day=${JSON.stringify(d.max_periods_per_day)}`);
    }
    if (mpw === null || mpw <= 0 || mpw > 50) {
      addError('teachers', row._rowNum, 'max_periods_per_week', 'INVALID_BOUNDS', `Teacher "${tid}" has invalid max_periods_per_week=${JSON.stringify(d.max_periods_per_week)}`);
    }

    teacherMap.set(tid, d);
    cleanTeachers.push(row);
  }
  working.teachers = cleanTeachers;

  // =========================================================================
  // 3. TEACHER_UNAVAILABILITY (day normalization + FK + dedupe)
  // =========================================================================
  const seenUnavail = new Set();
  const unavailByTeacher = new Map();
  const cleanUnavail = [];

  for (const row of working.teacher_unavailability) {
    const d = row.data;
    const tid = getStr(d.teacher_id);
    const rawDay = getStr(d.day);
    const period = getInt(d.period);

    if (!teacherMap.has(tid)) {
      if (autoClean) {
        logFix('teacher_unavailability', row._rowNum, 'teacher_id', 'DROPPED_ORPHAN_UNAVAILABILITY', { ...d }, null, 'exact', `Removed unavailability row referencing unknown teacher_id "${tid}"`);
        continue;
      }
      addError('teacher_unavailability', row._rowNum, 'teacher_id', 'ORPHAN_TEACHER_FK', `Unknown teacher_id "${tid}" in teacher_unavailability`);
    }

    let day = rawDay;
    const mappedDay = DAY_NORMALIZATION_MAP.get(rawDay.toLowerCase()) || null;
    if (rawDay && !validDays.has(rawDay)) {
      if (mappedDay && validDays.has(mappedDay)) {
        if (autoClean) {
          logFix(
            'teacher_unavailability',
            row._rowNum,
            'day',
            'NORMALIZED_DAY_NAME',
            rawDay,
            mappedDay,
            'inferred',
            `Normalized non-standard day "${rawDay}" -> "${mappedDay}" (please confirm intended day for ${tid} period ${period})`,
          );
          addWarning(
            'teacher_unavailability',
            row._rowNum,
            'day',
            'REVIEW_NORMALIZED_DAY',
            `Auto-normalized "${rawDay}" -> "${mappedDay}" for ${tid} period ${period}; confirm this matches the teacher's actual schedule`,
          );
          d.day = mappedDay;
          day = mappedDay;
        } else {
          addError('teacher_unavailability', row._rowNum, 'day', 'INVALID_DAY_NAME', `Invalid day "${rawDay}" for ${tid} period ${d.period} (expected one of: ${[...validDays].join(', ')})`, {
            action: 'NORMALIZE_DAY_NAME',
            before: rawDay,
            after: mappedDay,
            confidence: 'inferred',
          });
        }
      } else {
        addError('teacher_unavailability', row._rowNum, 'day', 'INVALID_DAY_NAME', `Unrecognized day "${rawDay}" for ${tid}`);
      }
    }

    if (period === null || (validDays.has(day) && !validDayPeriods.has(`${day}|${period}`))) {
      addError('teacher_unavailability', row._rowNum, 'period', 'INVALID_TIMESLOT_REF', `Invalid (day=${day}, period=${d.period}) for ${tid}`);
    }

    const key = `${tid}|${day}|${period}`;
    if (seenUnavail.has(key)) {
      if (autoClean) {
        logFix('teacher_unavailability', row._rowNum, 'teacher_id,day,period', 'DROPPED_DUPLICATE_ROW', { ...d }, null, 'exact', `Removed duplicate unavailability (${tid}, ${day}, period ${period})`);
        continue;
      }
      addError('teacher_unavailability', row._rowNum, 'teacher_id,day,period', 'DUPLICATE_RECORD', `Duplicate unavailability record (${tid}, ${day}, period ${period})`, {
        action: 'DROP_DUPLICATE_ROW',
        before: { ...d },
        after: null,
        confidence: 'exact',
      });
    } else {
      seenUnavail.add(key);
      if (!unavailByTeacher.has(tid)) unavailByTeacher.set(tid, new Set());
      unavailByTeacher.get(tid).add(`${day}|${period}`);
    }
    cleanUnavail.push(row);
  }
  working.teacher_unavailability = cleanUnavail;

  // =========================================================================
  // 4. ROOMS (dedupe + missing/invalid capacity imputation)
  // =========================================================================
  const roomMap = new Map();
  const roomTypes = new Set();
  const validCapsByType = new Map();
  const cleanRooms = [];

  // First pass: collect valid capacities per room_type for median imputation
  for (const row of working.rooms) {
    const d = row.data;
    const rt = getStr(d.room_type);
    const cap = getInt(d.capacity);
    if (rt) roomTypes.add(rt);
    if (rt && cap !== null && cap > 0) {
      if (!validCapsByType.has(rt)) validCapsByType.set(rt, []);
      validCapsByType.get(rt).push(cap);
    }
  }

  for (const row of working.rooms) {
    const d = row.data;
    const rid = getStr(d.room_id);
    if (!rid) {
      addError('rooms', row._rowNum, 'room_id', 'MISSING_PRIMARY_KEY', 'Missing room_id');
      cleanRooms.push(row);
      continue;
    }
    if (roomMap.has(rid)) {
      if (autoClean) {
        logFix('rooms', row._rowNum, 'room_id', 'DROPPED_DUPLICATE_ROW', { ...d }, null, 'exact', `Removed duplicate room_id "${rid}"`);
        continue;
      }
      addError('rooms', row._rowNum, 'room_id', 'DUPLICATE_PRIMARY_KEY', `Duplicate room_id "${rid}"`, {
        action: 'DROP_DUPLICATE_ROW',
        before: { ...d },
        after: null,
        confidence: 'exact',
      });
      cleanRooms.push(row);
      continue;
    }

    const rt = getStr(d.room_type);
    if (!rt) {
      addError('rooms', row._rowNum, 'room_type', 'MISSING_REQUIRED_FIELD', `Room "${rid}" is missing room_type`);
    }
    if (!getStr(d.room_name)) {
      addError('rooms', row._rowNum, 'room_name', 'MISSING_REQUIRED_FIELD', `Room "${rid}" is missing room_name`);
    }

    const cap = getInt(d.capacity);
    if (cap === null || cap <= 0) {
      const sameTypeCaps = validCapsByType.get(rt) || [];
      const imputed = medianInt(sameTypeCaps) || 40;
      if (autoClean) {
        logFix(
          'rooms',
          row._rowNum,
          'capacity',
          'IMPUTED_ROOM_CAPACITY',
          d.capacity,
          imputed,
          'estimated',
          `Imputed missing/invalid capacity for ${rid} using median of "${rt || 'default'}" rooms (${sameTypeCaps.length ? sameTypeCaps.join(', ') : 'default 40'} -> ${imputed})`,
        );
        addWarning(
          'rooms',
          row._rowNum,
          'capacity',
          'REVIEW_IMPUTED_CAPACITY',
          `Room ${rid} had missing/invalid capacity; auto-filled with ${imputed} (median of ${rt} rooms). Verify physical room capacity.`,
        );
        d.capacity = imputed;
      } else {
        addError('rooms', row._rowNum, 'capacity', 'MISSING_ROOM_CAPACITY', `Room "${rid}" has missing or invalid capacity=${JSON.stringify(d.capacity)} (breaks H6 capacity check)`, {
          action: 'IMPUTE_MEDIAN_CAPACITY',
          before: d.capacity,
          after: imputed,
          confidence: 'estimated',
        });
      }
    }

    roomMap.set(rid, d);
    cleanRooms.push(row);
  }
  working.rooms = cleanRooms;

  // =========================================================================
  // 5. SUBJECTS (dedupe + theory+practice == periods_per_week + block_pattern)
  // =========================================================================
  const subjectMap = new Map();
  const cleanSubjects = [];

  for (const row of working.subjects) {
    const d = row.data;
    const sid = getStr(d.subject_id);
    if (!sid) {
      addError('subjects', row._rowNum, 'subject_id', 'MISSING_PRIMARY_KEY', 'Missing subject_id');
      cleanSubjects.push(row);
      continue;
    }
    if (subjectMap.has(sid)) {
      if (autoClean) {
        logFix('subjects', row._rowNum, 'subject_id', 'DROPPED_DUPLICATE_ROW', { ...d }, null, 'exact', `Removed duplicate subject_id "${sid}"`);
        continue;
      }
      addError('subjects', row._rowNum, 'subject_id', 'DUPLICATE_PRIMARY_KEY', `Duplicate subject_id "${sid}"`, {
        action: 'DROP_DUPLICATE_ROW',
        before: { ...d },
        after: null,
        confidence: 'exact',
      });
      cleanSubjects.push(row);
      continue;
    }

    const th = getInt(d.theory);
    const pr = getInt(d.practice);
    const cr = getInt(d.credits);
    let ppw = getInt(d.periods_per_week);

    if (th === null || pr === null || th < 0 || pr < 0) {
      addError('subjects', row._rowNum, 'theory,practice', 'INVALID_BOUNDS', `Subject "${sid}" has invalid theory=${d.theory} or practice=${d.practice}`);
    } else if (ppw !== th + pr) {
      if (autoClean) {
        logFix('subjects', row._rowNum, 'periods_per_week', 'RECOMPUTED_PERIODS_PER_WEEK', d.periods_per_week, th + pr, 'exact', `Recomputed periods_per_week = theory(${th}) + practice(${pr}) = ${th + pr}`);
        d.periods_per_week = th + pr;
        ppw = th + pr;
      } else {
        addError('subjects', row._rowNum, 'periods_per_week', 'PERIODS_MISMATCH', `Subject "${sid}": theory(${th}) + practice(${pr}) != periods_per_week(${d.periods_per_week})`, {
          action: 'RECOMPUTE_PERIODS_PER_WEEK',
          before: d.periods_per_week,
          after: th + pr,
          confidence: 'exact',
        });
      }
    }

    if (cr === null || cr <= 0) {
      addError('subjects', row._rowNum, 'credits', 'INVALID_BOUNDS', `Subject "${sid}" has invalid credits=${JSON.stringify(d.credits)}`);
    }

    const bpNums = parseBlockPattern(d.block_pattern);
    if (!bpNums || (ppw !== null && bpNums.reduce((a, b) => a + b, 0) !== ppw) || bpNums.some((b) => b > 4)) {
      const synth = synthesizeBlockPattern(ppw);
      if (autoClean && synth) {
        logFix('subjects', row._rowNum, 'block_pattern', 'REPAIRED_BLOCK_PATTERN', d.block_pattern, synth, 'exact', `Repaired invalid block_pattern "${d.block_pattern}" -> "${synth}" to match periods_per_week=${ppw}`);
        d.block_pattern = synth;
      } else {
        addError('subjects', row._rowNum, 'block_pattern', 'INVALID_BLOCK_PATTERN', `Subject "${sid}" has invalid block_pattern=${JSON.stringify(d.block_pattern)} for periods_per_week=${ppw}`);
      }
    }

    const rt = getStr(d.room_type);
    if (!rt || !roomTypes.has(rt)) {
      addError('subjects', row._rowNum, 'room_type', 'UNKNOWN_ROOM_TYPE', `Subject "${sid}" uses unknown room_type="${rt}"`);
    }

    subjectMap.set(sid, d);
    cleanSubjects.push(row);
  }
  working.subjects = cleanSubjects;

  // =========================================================================
  // 6 & 7. GROUPS + STUDENTS (count actual students per group first!)
  // =========================================================================
  const groupMap = new Map();
  const cleanGroups = [];
  for (const row of working.groups) {
    const d = row.data;
    const gid = getStr(d.group_id);
    if (!gid) {
      addError('groups', row._rowNum, 'group_id', 'MISSING_PRIMARY_KEY', 'Missing group_id');
      cleanGroups.push(row);
      continue;
    }
    if (groupMap.has(gid)) {
      if (autoClean) {
        logFix('groups', row._rowNum, 'group_id', 'DROPPED_DUPLICATE_ROW', { ...d }, null, 'exact', `Removed duplicate group_id "${gid}"`);
        continue;
      }
      addError('groups', row._rowNum, 'group_id', 'DUPLICATE_PRIMARY_KEY', `Duplicate group_id "${gid}"`, {
        action: 'DROP_DUPLICATE_ROW',
        before: { ...d },
        after: null,
        confidence: 'exact',
      });
      cleanGroups.push(row);
      continue;
    }
    groupMap.set(gid, d);
    cleanGroups.push(row);
  }
  working.groups = cleanGroups;

  const studentMap = new Map();
  const studentCountByGroup = new Map();
  const cleanStudents = [];

  for (const row of working.students) {
    const d = row.data;
    const stid = getStr(d.student_id);
    const gid = getStr(d.group_id);
    if (!stid) {
      addError('students', row._rowNum, 'student_id', 'MISSING_PRIMARY_KEY', 'Missing student_id');
      cleanStudents.push(row);
      continue;
    }
    if (studentMap.has(stid)) {
      if (autoClean) {
        logFix('students', row._rowNum, 'student_id', 'DROPPED_DUPLICATE_ROW', { ...d }, null, 'exact', `Removed duplicate student_id "${stid}"`);
        continue;
      }
      addError('students', row._rowNum, 'student_id', 'DUPLICATE_PRIMARY_KEY', `Duplicate student_id "${stid}"`, {
        action: 'DROP_DUPLICATE_ROW',
        before: { ...d },
        after: null,
        confidence: 'exact',
      });
      cleanStudents.push(row);
      continue;
    }
    if (!groupMap.has(gid)) {
      addError('students', row._rowNum, 'group_id', 'ORPHAN_GROUP_FK', `Student "${stid}" references unknown group_id "${gid}"`);
    } else {
      studentCountByGroup.set(gid, (studentCountByGroup.get(gid) || 0) + 1);
    }
    studentMap.set(stid, d);
    cleanStudents.push(row);
  }
  working.students = cleanStudents;

  // Validate / repair group.size against actual student counts
  for (const row of working.groups) {
    const d = row.data;
    const gid = getStr(d.group_id);
    if (!gid) continue;
    const sz = getInt(d.size);
    const actualCount = studentCountByGroup.get(gid) || 0;

    if (sz === null || sz <= 0 || (actualCount > 0 && sz !== actualCount)) {
      if (autoClean && actualCount > 0) {
        logFix(
          'groups',
          row._rowNum,
          'size',
          'RECOMPUTED_GROUP_SIZE',
          d.size,
          actualCount,
          'exact',
          `Recomputed group "${gid}" size from students sheet (${d.size} -> ${actualCount})`,
        );
        d.size = actualCount;
      } else {
        const code = sz === null || sz <= 0 ? 'INVALID_GROUP_SIZE' : 'GROUP_SIZE_MISMATCH';
        addError(
          'groups',
          row._rowNum,
          'size',
          code,
          `Group "${gid}" has size=${JSON.stringify(d.size)} (actual student count in students sheet is ${actualCount})`,
          actualCount > 0
            ? { action: 'RECOMPUTE_FROM_STUDENTS', before: d.size, after: actualCount, confidence: 'exact' }
            : null,
        );
      }
    }
  }

  // =========================================================================
  // 8. EXTRA_ENROLLMENTS (pre-count per section so sections.total_students can verify!)
  // =========================================================================
  const rawSectionIds = new Set(working.sections.map((r) => getStr(r.data.section_id)).filter(Boolean));
  const extraCountBySection = new Map();
  const seenExtra = new Set();
  const cleanExtra = [];

  for (const row of working.extra_enrollments) {
    const d = row.data;
    const stid = getStr(d.student_id);
    const secId = getStr(d.section_id);
    const subId = getStr(d.subject_id);
    const key = `${stid}|${secId}`;

    if (seenExtra.has(key)) {
      if (autoClean) {
        logFix('extra_enrollments', row._rowNum, 'student_id,section_id', 'DROPPED_DUPLICATE_ROW', { ...d }, null, 'exact', `Removed duplicate extra_enrollment (${stid}, ${secId})`);
        continue;
      }
      addError('extra_enrollments', row._rowNum, 'student_id,section_id', 'DUPLICATE_RECORD', `Duplicate extra_enrollment (${stid}, ${secId})`, {
        action: 'DROP_DUPLICATE_ROW',
        before: { ...d },
        after: null,
        confidence: 'exact',
      });
      cleanExtra.push(row);
      continue;
    }
    seenExtra.add(key);

    if (!studentMap.has(stid)) {
      addError('extra_enrollments', row._rowNum, 'student_id', 'ORPHAN_STUDENT_FK', `Unknown student_id "${stid}" in extra_enrollments`);
    }
    if (!rawSectionIds.has(secId)) {
      addError('extra_enrollments', row._rowNum, 'section_id', 'ORPHAN_SECTION_FK', `Unknown section_id "${secId}" in extra_enrollments`);
    } else {
      extraCountBySection.set(secId, (extraCountBySection.get(secId) || 0) + 1);
    }
    if (!subjectMap.has(subId)) {
      addError('extra_enrollments', row._rowNum, 'subject_id', 'ORPHAN_SUBJECT_FK', `Unknown subject_id "${subId}" in extra_enrollments`);
    }
    cleanExtra.push(row);
  }
  working.extra_enrollments = cleanExtra;

  // =========================================================================
  // 9. SECTIONS (dedupe, FK checks, block_pattern, total_students, smart orphan teacher repair)
  // =========================================================================
  // Pre-compute known valid teacher loads & subject->department affinity for smart orphan FK resolution
  const knownTeacherLoad = new Map();
  const subjectDepartments = new Map(); // subject_id -> Set<teacher.department>
  for (const row of working.sections) {
    const d = row.data;
    const tid = getStr(d.teacher_id);
    const subId = getStr(d.subject_id);
    const ppw = getInt(d.periods_per_week) || getInt(subjectMap.get(subId)?.periods_per_week) || 0;
    if (teacherMap.has(tid)) {
      knownTeacherLoad.set(tid, (knownTeacherLoad.get(tid) || 0) + ppw);
      const dept = getStr(teacherMap.get(tid).department);
      if (subId && dept) {
        if (!subjectDepartments.has(subId)) subjectDepartments.set(subId, new Set());
        subjectDepartments.get(subId).add(dept);
      }
    }
  }

  function findBestReplacementTeacher(subId, ppw) {
    const preferredDepts = subjectDepartments.get(subId) || new Set();
    const subjDept = getStr(subjectMap.get(subId)?.department);
    const candidates = [];

    for (const [tid, t] of teacherMap.entries()) {
      const mpw = getInt(t.max_periods_per_week) || 20;
      const curLoad = knownTeacherLoad.get(tid) || 0;
      if (curLoad + ppw > mpw) continue;
      const tDept = getStr(t.department);
      let tier = 3;
      if (preferredDepts.has(tDept)) tier = 1; // Exact department of sibling section for same subject
      else if (subjDept && tDept.includes(subjDept)) tier = 2; // Same department prefix
      candidates.push({ tid, name: t.teacher_name, department: tDept, curLoad, mpw, tier });
    }

    candidates.sort((a, b) => a.tier - b.tier || a.curLoad - b.curLoad || a.tid.localeCompare(b.tid));
    return candidates;
  }

  const sectionMap = new Map();
  const cleanSections = [];

  for (const row of working.sections) {
    const d = row.data;
    const secId = getStr(d.section_id);
    if (!secId) {
      addError('sections', row._rowNum, 'section_id', 'MISSING_PRIMARY_KEY', 'Missing section_id');
      cleanSections.push(row);
      continue;
    }
    if (sectionMap.has(secId)) {
      if (autoClean) {
        logFix('sections', row._rowNum, 'section_id', 'DROPPED_DUPLICATE_ROW', { ...d }, null, 'exact', `Removed duplicate section_id "${secId}"`);
        continue;
      }
      addError('sections', row._rowNum, 'section_id', 'DUPLICATE_PRIMARY_KEY', `Duplicate section_id "${secId}"`, {
        action: 'DROP_DUPLICATE_ROW',
        before: { ...d },
        after: null,
        confidence: 'exact',
      });
      cleanSections.push(row);
      continue;
    }

    // Subject FK & sync
    const subId = getStr(d.subject_id);
    const refSub = subjectMap.get(subId) || null;
    if (!refSub) {
      addError('sections', row._rowNum, 'subject_id', 'ORPHAN_SUBJECT_FK', `Section "${secId}" references unknown subject_id "${subId}"`);
    } else {
      if (getStr(d.subject_name) !== getStr(refSub.subject_name)) {
        if (autoClean) {
          logFix('sections', row._rowNum, 'subject_name', 'SYNCED_SUBJECT_NAME', d.subject_name, refSub.subject_name, 'exact', `Synced subject_name with subjects sheet for ${subId}`);
          d.subject_name = refSub.subject_name;
        } else {
          addWarning('sections', row._rowNum, 'subject_name', 'SUBJECT_NAME_MISMATCH', `Section "${secId}" subject_name differs from subjects sheet`);
        }
      }
    }

    // periods_per_week
    let ppw = getInt(d.periods_per_week);
    const refPpw = refSub ? getInt(refSub.periods_per_week) : null;
    if (ppw === null || ppw <= 0 || (refPpw !== null && ppw !== refPpw)) {
      if (autoClean && refPpw !== null) {
        logFix('sections', row._rowNum, 'periods_per_week', 'SYNCED_PERIODS_PER_WEEK', d.periods_per_week, refPpw, 'exact', `Synced periods_per_week with subjects sheet (${refPpw})`);
        d.periods_per_week = refPpw;
        ppw = refPpw;
      } else {
        addError('sections', row._rowNum, 'periods_per_week', 'INVALID_PERIODS_PER_WEEK', `Section "${secId}" has periods_per_week=${JSON.stringify(d.periods_per_week)} (expected ${refPpw})`);
      }
    }

    // block_pattern
    const bpRaw = getStr(d.block_pattern);
    const bpNums = parseBlockPattern(bpRaw);
    const bpSum = bpNums ? bpNums.reduce((a, b) => a + b, 0) : null;
    const refBp = refSub ? getStr(refSub.block_pattern) : null;
    const bpInvalid = !bpNums || (ppw !== null && bpSum !== ppw) || bpNums.some((b) => b > 4);
    const bpDiffersFromSubject = Boolean(refBp && bpRaw !== refBp);

    if (bpInvalid || bpDiffersFromSubject) {
      const targetBp = refBp && parseBlockPattern(refBp)?.reduce((a, b) => a + b, 0) === ppw
        ? refBp
        : synthesizeBlockPattern(ppw);
      if (autoClean && targetBp) {
        logFix(
          'sections',
          row._rowNum,
          'block_pattern',
          'REPAIRED_BLOCK_PATTERN',
          d.block_pattern,
          targetBp,
          'exact',
          `Repaired section "${secId}" block_pattern "${bpRaw}" -> "${targetBp}" (matches periods_per_week=${ppw} & subjects sheet)`,
        );
        d.block_pattern = targetBp;
      } else {
        addError(
          'sections',
          row._rowNum,
          'block_pattern',
          'INVALID_BLOCK_PATTERN',
          `Section "${secId}" block_pattern="${bpRaw}" (sum=${bpSum ?? 'invalid'}) does not match periods_per_week=${ppw} / subject pattern "${refBp}" (violates H9/H12)`,
          targetBp ? { action: 'REPAIR_FROM_SUBJECT', before: bpRaw, after: targetBp, confidence: 'exact' } : null,
        );
      }
    }

    // group_ids delimiter & FK
    let rawGids = getStr(d.group_ids);
    if (rawGids.includes(',') && !rawGids.includes(';')) {
      const fixedGids = rawGids.split(',').map((g) => g.trim()).filter(Boolean).join(';');
      if (autoClean) {
        logFix('sections', row._rowNum, 'group_ids', 'NORMALIZED_DELIMITER', d.group_ids, fixedGids, 'exact', 'Normalized comma delimiter to semicolon in group_ids');
        d.group_ids = fixedGids;
        rawGids = fixedGids;
      } else {
        addError('sections', row._rowNum, 'group_ids', 'INVALID_DELIMITER', `Section "${secId}" uses comma instead of semicolon in group_ids="${rawGids}"`, {
          action: 'REPLACE_COMMA_WITH_SEMICOLON',
          before: rawGids,
          after: fixedGids,
          confidence: 'exact',
        });
      }
    }

    const gids = rawGids ? rawGids.split(';').map((g) => g.trim()).filter(Boolean) : [];
    if (gids.length === 0) {
      addError('sections', row._rowNum, 'group_ids', 'MISSING_REQUIRED_FIELD', `Section "${secId}" has no group_ids`);
    }
    const validGids = [];
    for (const g of gids) {
      if (!groupMap.has(g)) {
        addError('sections', row._rowNum, 'group_ids', 'ORPHAN_GROUP_FK', `Section "${secId}" references unknown group_id "${g}"`);
      } else {
        validGids.push(g);
      }
    }

    // required_room_type
    const reqRt = getStr(d.required_room_type);
    if (!reqRt || !roomTypes.has(reqRt)) {
      addError('sections', row._rowNum, 'required_room_type', 'UNKNOWN_ROOM_TYPE', `Section "${secId}" requires unknown room_type="${reqRt}"`);
    }

    // total_students vs actual (group sizes + extra enrollments) AND room capacity H6
    let totStu = getInt(d.total_students);
    const expectedStu =
      validGids.reduce((sum, g) => sum + (studentCountByGroup.get(g) || getInt(groupMap.get(g)?.size) || 0), 0) +
      (extraCountBySection.get(secId) || 0);

    if (totStu === null || totStu <= 0 || (expectedStu > 0 && totStu !== expectedStu)) {
      if (autoClean && expectedStu > 0) {
        logFix(
          'sections',
          row._rowNum,
          'total_students',
          'RECOMPUTED_SECTION_STUDENTS',
          d.total_students,
          expectedStu,
          'exact',
          `Recomputed section "${secId}" total_students from groups (${validGids.join('+')}) + extra_enrollments (${extraCountBySection.get(secId) || 0}): ${d.total_students} -> ${expectedStu}`,
        );
        d.total_students = expectedStu;
        totStu = expectedStu;
      } else {
        addError(
          'sections',
          row._rowNum,
          'total_students',
          'SECTION_STUDENTS_MISMATCH',
          `Section "${secId}" has total_students=${JSON.stringify(d.total_students)}, but actual students in [${validGids.join(';')}] + extra_enrollments = ${expectedStu}`,
          expectedStu > 0
            ? { action: 'RECOMPUTE_SECTION_STUDENTS', before: d.total_students, after: expectedStu, confidence: 'exact' }
            : null,
        );
      }
    }

    // Check H6 room capacity fit AFTER potential auto-clean
    const matchingRoomCaps = [...roomMap.values()]
      .filter((rm) => getStr(rm.room_type) === reqRt)
      .map((rm) => getInt(rm.capacity))
      .filter((c) => c !== null && c > 0);
    if (totStu !== null && matchingRoomCaps.length > 0 && totStu > Math.max(...matchingRoomCaps)) {
      addError(
        'sections',
        row._rowNum,
        'total_students',
        'ROOM_CAPACITY_EXCEEDED',
        `Section "${secId}" total_students (${totStu}) exceeds max capacity (${Math.max(...matchingRoomCaps)}) of room_type "${reqRt}" (violates H6)`,
      );
    }

    // Teacher FK + smart orphan teacher resolution (with candidate list for UI dropdown!)
    const tid = getStr(d.teacher_id);
    if (!teacherMap.has(tid)) {
      const candidates = findBestReplacementTeacher(subId, ppw || 0);
      const topCandidates = candidates.slice(0, 5).map((c) => ({
        teacher_id: c.tid,
        teacher_name: c.name,
        department: c.department,
        currentLoad: c.curLoad,
        maxPeriodsPerWeek: c.mpw,
      }));
      const best = candidates[0] || null;
      if (autoClean && best) {
        logFix(
          'sections',
          row._rowNum,
          'teacher_id',
          'REASSIGNED_ORPHAN_TEACHER',
          d.teacher_id,
          best.tid,
          'inferred',
          `Replaced unknown teacher_id "${tid}" with "${best.tid}" (${best.name}, ${best.department}; lowest load ${best.curLoad}/${best.mpw} in matching department)`,
          { candidates: topCandidates },
        );
        addWarning(
          'sections',
          row._rowNum,
          'teacher_id',
          'REVIEW_REASSIGNED_TEACHER',
          `Section "${secId}" had unknown teacher_id "${tid}"; auto-reassigned to ${best.tid} (${best.name}). Please confirm on UI.`,
        );
        d.teacher_id = best.tid;
        knownTeacherLoad.set(best.tid, (knownTeacherLoad.get(best.tid) || 0) + (ppw || 0));
      } else {
        addError(
          'sections',
          row._rowNum,
          'teacher_id',
          'ORPHAN_TEACHER_FK',
          `Section "${secId}" references unknown teacher_id "${tid}" (not found in teachers sheet)`,
          best
            ? {
                action: 'REASSIGN_MATCHING_TEACHER',
                before: tid,
                after: best.tid,
                candidateName: best.name,
                candidateDepartment: best.department,
                candidates: topCandidates,
                confidence: 'inferred',
              }
            : null,
        );
      }
    }

    sectionMap.set(secId, d);
    cleanSections.push(row);
  }
  working.sections = cleanSections;

  // Cross-check extra_enrollments subject_id against section.subject_id
  for (const row of working.extra_enrollments) {
    const d = row.data;
    const secId = getStr(d.section_id);
    const sec = sectionMap.get(secId);
    if (sec && getStr(d.subject_id) !== getStr(sec.subject_id)) {
      if (autoClean) {
        logFix('extra_enrollments', row._rowNum, 'subject_id', 'SYNCED_SUBJECT_ID', d.subject_id, sec.subject_id, 'exact', `Synced extra_enrollment subject_id with section "${secId}"`);
        d.subject_id = sec.subject_id;
      } else {
        addError('extra_enrollments', row._rowNum, 'subject_id', 'SUBJECT_MISMATCH', `Extra enrollment subject_id="${d.subject_id}" != section "${secId}" subject_id="${sec.subject_id}"`);
      }
    }
  }

  // =========================================================================
  // 10. FEASIBILITY & BOTTLENECK PRE-CHECK (H1-H12 readiness)
  // =========================================================================
  const totalAvailableSlots = [...validDayPeriods.values()].filter((v) => v === 1).length;
  const teacherLoad = new Map();
  const groupLoad = new Map();
  const roomTypeDemand = new Map();
  const roomTypeRooms = new Map();

  for (const rm of roomMap.values()) {
    const rt = getStr(rm.room_type);
    if (rt) roomTypeRooms.set(rt, (roomTypeRooms.get(rt) || 0) + 1);
  }

  for (const sec of sectionMap.values()) {
    const ppw = getInt(sec.periods_per_week) || 0;
    const tid = getStr(sec.teacher_id);
    if (teacherMap.has(tid)) {
      teacherLoad.set(tid, (teacherLoad.get(tid) || 0) + ppw);
    }
    const gids = getStr(sec.group_ids).split(';').map((g) => g.trim()).filter(Boolean);
    for (const g of gids) {
      if (groupMap.has(g)) groupLoad.set(g, (groupLoad.get(g) || 0) + ppw);
    }
    const rt = getStr(sec.required_room_type);
    if (rt) roomTypeDemand.set(rt, (roomTypeDemand.get(rt) || 0) + ppw);
  }

  const overloadedTeachers = [];
  for (const [tid, load] of teacherLoad.entries()) {
    const t = teacherMap.get(tid);
    const mpw = getInt(t.max_periods_per_week);
    const mpd = getInt(t.max_periods_per_day);
    const unavailSet = unavailByTeacher.get(tid) || new Set();
    let maxDailyCapacity = 0;
    for (const [day, periods] of availPeriodsByDay.entries()) {
      const free = periods.filter((p) => !unavailSet.has(`${day}|${p}`)).length;
      maxDailyCapacity += mpd !== null ? Math.min(mpd, free) : free;
    }
    if ((mpw !== null && load > mpw) || load > maxDailyCapacity) {
      overloadedTeachers.push({ teacher_id: tid, assigned: load, max_periods_per_week: mpw, maxDailyCapacity });
      addError('teachers', null, 'max_periods_per_week', 'TEACHER_OVERLOADED', `Teacher "${tid}" assigned ${load} periods/week exceeds limit (max_week=${mpw}, available_cap=${maxDailyCapacity})`);
    }
  }

  const overloadedGroups = [];
  for (const [gid, load] of groupLoad.entries()) {
    if (totalAvailableSlots > 0 && load > totalAvailableSlots) {
      overloadedGroups.push({ group_id: gid, assigned: load, totalAvailableSlots });
      addError('groups', null, null, 'GROUP_OVERLOADED', `Group "${gid}" assigned ${load} periods/week exceeds total available slots (${totalAvailableSlots})`);
    }
  }

  const roomUtilization = {};
  for (const rt of new Set([...roomTypeRooms.keys(), ...roomTypeDemand.keys()])) {
    const roomsCount = roomTypeRooms.get(rt) || 0;
    const supply = roomsCount * totalAvailableSlots;
    const demand = roomTypeDemand.get(rt) || 0;
    const pct = supply > 0 ? Math.round((demand / supply) * 1000) / 10 : 0;
    roomUtilization[rt] = { rooms: roomsCount, demandPeriods: demand, supplyPeriods: supply, utilizationPct: pct };
    if (supply > 0 && demand > supply) {
      addError('rooms', null, null, 'ROOM_TYPE_OVERBOOKED', `Room type "${rt}" demand (${demand}) exceeds total supply (${supply})`);
    }
  }

  // Final normalized tables (plain arrays of clean objects)
  const finalTables = {};
  const counts = {};
  for (const tbl of KNOWN_TABLES) {
    finalTables[tbl] = working[tbl].map((r) => r.data);
    counts[tbl] = finalTables[tbl].length;
  }

  const fixesByConfidence = { exact: 0, inferred: 0, estimated: 0, user_override: 0 };
  for (const f of cleansingLog) {
    if (f.confidence in fixesByConfidence) fixesByConfidence[f.confidence] += 1;
  }

  const isClean = errors.length === 0;
  const status = isClean ? (cleansingLog.length > 0 ? 'cleaned' : 'clean') : 'dirty';

  return {
    isClean,
    autoCleanApplied: autoClean,
    status,
    summary: {
      totalErrors: errors.length,
      totalWarnings: warnings.length,
      totalInfo: info.length,
      totalFixesApplied: cleansingLog.length,
      fixesByConfidence,
      counts,
    },
    errors,
    warnings,
    info,
    cleansingLog,
    suggestedFixes,
    feasibilityAudit: {
      totalAvailableSlots,
      overloadedTeachers,
      overloadedGroups,
      roomUtilization,
    },
    tables: finalTables,
  };
}
