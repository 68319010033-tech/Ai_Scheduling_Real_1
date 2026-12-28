import { parseStrictInt } from './datasetService.js';
import { AppError } from './errors.js';
import { validateSchedule } from './validator.js';

export const MAX_EDIT_HISTORY = 10;

export function enrichAndFilterEntries(tables, entries, filters = {}) {
  const teacherMap = new Map((tables.teachers || []).map((t) => [String(t.teacher_id).trim(), t]));
  const roomMap = new Map((tables.rooms || []).map((r) => [String(r.room_id).trim(), r]));
  const sectionMap = new Map((tables.sections || []).map((s) => [String(s.section_id).trim(), s]));
  const dayOrder = new Map();
  const timeBySlot = new Map();
  for (const ts of tables.timeslots || []) {
    const d = String(ts.day || '').trim();
    const p = parseStrictInt(ts.period).value;
    const ord = parseStrictInt(ts.day_order).value;
    if (d && ord !== null && !dayOrder.has(d)) dayOrder.set(d, ord);
    if (d && p !== null) timeBySlot.set(`${d}|${p}`, String(ts.time || '').trim());
  }

  // Optional student filter includes both student's home group AND their extra_enrollments!
  let studentGroupId = null;
  let studentExtraSections = null;
  if (filters.studentId) {
    const stid = String(filters.studentId).trim();
    const st = (tables.students || []).find((s) => String(s.student_id).trim() === stid);
    if (!st) {
      throw new AppError(404, 'STUDENT_NOT_FOUND', `Student "${stid}" not found in dataset`);
    }
    studentGroupId = String(st.group_id).trim();
    studentExtraSections = new Set(
      (tables.extra_enrollments || [])
        .filter((ex) => String(ex.student_id).trim() === stid)
        .map((ex) => String(ex.section_id).trim()),
    );
  }

  const enriched = [];
  for (const e of entries || []) {
    const sec = sectionMap.get(String(e.section_id).trim()) || {};
    const tid = String(sec.teacher_id || '').trim();
    const teacher = teacherMap.get(tid) || {};
    const room = roomMap.get(String(e.room_id || '').trim()) || {};
    const groupList = String(sec.group_ids || '')
      .split(';')
      .map((g) => g.trim())
      .filter(Boolean);

    const endP = Number(e.start_period) + Number(e.length) - 1;
    const startTime = (timeBySlot.get(`${e.day}|${e.start_period}`) || '').split('-')[0] || '';
    const endTime = (timeBySlot.get(`${e.day}|${endP}`) || '').split('-')[1] || '';

    const item = {
      section_id: e.section_id,
      meeting_no: e.meeting_no,
      day: e.day,
      day_order: dayOrder.get(e.day) ?? 99,
      start_period: e.start_period,
      end_period: endP,
      length: e.length,
      time_range: startTime && endTime ? `${startTime}-${endTime}` : null,
      room_id: e.room_id,
      room_name: room.room_name || null,
      room_type: room.room_type || null,
      room_capacity: room.capacity ?? null,
      subject_id: sec.subject_id || null,
      subject_name: sec.subject_name || null,
      teacher_id: tid || null,
      teacher_name: teacher.teacher_name || null,
      group_ids: groupList,
      total_students: sec.total_students ?? null,
      ...(e.originalBlockId ? { originalBlockId: e.originalBlockId } : {}),
      ...(e.splitGroupId ? { splitGroupId: e.splitGroupId } : {}),
      ...(e.stableBlockId ? { stableBlockId: e.stableBlockId } : {}),
    };

    if (filters.day && String(item.day) !== String(filters.day).trim()) continue;
    if (filters.groupId && !item.group_ids.includes(String(filters.groupId).trim())) continue;
    if (filters.teacherId && item.teacher_id !== String(filters.teacherId).trim()) continue;
    if (filters.roomId && item.room_id !== String(filters.roomId).trim()) continue;
    if (studentGroupId) {
      const inHome = item.group_ids.includes(studentGroupId);
      const inExtra = studentExtraSections.has(item.section_id);
      if (!inHome && !inExtra) continue;
    }

    enriched.push(item);
  }

  enriched.sort((a, b) => a.day_order - b.day_order || a.start_period - b.start_period || a.section_id.localeCompare(b.section_id));
  return enriched;
}

export function applyManualEntryEdit({ schedule, tables, patch }) {
  const operation = String(patch.operation || 'move').trim().toLowerCase();
  const nextEntries = structuredClone(schedule.entries || []);

  if (operation === 'split') {
    const secId = String(patch.section_id || '').trim();
    const meetingNo = parseStrictInt(patch.meeting_no);
    const splitOffset = parseStrictInt(patch.split_offset);

    if (!secId || !meetingNo.ok || meetingNo.value < 1) {
      throw new AppError(400, 'INVALID_EDIT_TARGET', 'section_id and positive integer meeting_no are required');
    }
    const targetIdx = nextEntries.findIndex(
      (e) => String(e.section_id) === secId && Number(e.meeting_no) === meetingNo.value,
    );
    if (targetIdx === -1) {
      throw new AppError(404, 'MEETING_NOT_FOUND', `Meeting (${secId} #${meetingNo.value}) not found in schedule`);
    }

    const before = { ...nextEntries[targetIdx] };
    const len = Number(before.length) || 0;
    if (!splitOffset.ok || splitOffset.value < 1 || splitOffset.value >= len) {
      throw new AppError(400, 'INVALID_SPLIT_OFFSET', `split_offset must satisfy 1 <= offset < ${len}`);
    }

    const usedNos = new Set(
      nextEntries.filter((e) => String(e.section_id) === secId).map((e) => Number(e.meeting_no) || 0),
    );
    let newMeetingNo = Math.max(0, ...usedNos) + 1;
    while (usedNos.has(newMeetingNo)) newMeetingNo += 1;

    const originalBlockId = String(before.originalBlockId || before.splitGroupId || `${secId}#${before.meeting_no}`);
    const splitGroupId = String(before.splitGroupId || originalBlockId);
    const firstBlock = {
      ...before,
      length: splitOffset.value,
      originalBlockId,
      splitGroupId,
      stableBlockId: before.stableBlockId || `${secId}#${before.meeting_no}`,
    };
    const secondBlock = {
      section_id: secId,
      meeting_no: newMeetingNo,
      day: before.day,
      start_period: Number(before.start_period) + splitOffset.value,
      length: len - splitOffset.value,
      room_id: before.room_id,
      originalBlockId,
      splitGroupId,
      stableBlockId: `${originalBlockId}.m${newMeetingNo}`,
    };

    nextEntries.splice(targetIdx, 1, firstBlock, secondBlock);
    const validation = validateSchedule(tables, nextEntries);
    return { before, after: [firstBlock, secondBlock], nextEntries, validation };
  }

  if (operation === 'merge') {
    const secId = String(patch.section_id || '').trim();
    const leftNo = parseStrictInt(patch.left_meeting_no);
    const rightNo = parseStrictInt(patch.right_meeting_no);
    if (!secId || !leftNo.ok || !rightNo.ok || leftNo.value === rightNo.value) {
      throw new AppError(400, 'INVALID_MERGE_TARGET', 'section_id and distinct left_meeting_no / right_meeting_no are required');
    }

    const idxA = nextEntries.findIndex((e) => String(e.section_id) === secId && Number(e.meeting_no) === leftNo.value);
    const idxB = nextEntries.findIndex((e) => String(e.section_id) === secId && Number(e.meeting_no) === rightNo.value);
    if (idxA === -1 || idxB === -1) {
      throw new AppError(404, 'MEETING_NOT_FOUND', 'One or both blocks to merge were not found in schedule');
    }

    const a = nextEntries[idxA];
    const b = nextEntries[idxB];
    const left = Number(a.start_period) <= Number(b.start_period) ? a : b;
    const right = Number(a.start_period) <= Number(b.start_period) ? b : a;

    if (!left.splitGroupId || left.splitGroupId !== right.splitGroupId) {
      throw new AppError(422, 'INVALID_MERGE_LINEAGE', 'Only blocks split from the same original lesson can be merged');
    }
    if (left.day !== right.day || left.room_id !== right.room_id) {
      throw new AppError(422, 'INVALID_MERGE_TARGET', 'Blocks must be on the same day and in the same room');
    }
    if (Number(left.start_period) + Number(left.length) !== Number(right.start_period)) {
      throw new AppError(422, 'INVALID_MERGE_ADJACENCY', 'Blocks must be directly adjacent in time');
    }
    const mergedLen = Number(left.length) + Number(right.length);
    if (Number(left.start_period) <= 4 && Number(left.start_period) + mergedLen - 1 >= 5) {
      throw new AppError(422, 'INVALID_MERGE_LUNCH', 'Cannot merge blocks across lunch break');
    }

    const keepNo = Math.min(Number(left.meeting_no), Number(right.meeting_no));
    const hasOtherSibling = nextEntries.some(
      (e, i) => i !== idxA && i !== idxB && e.splitGroupId && e.splitGroupId === left.splitGroupId,
    );
    const merged = {
      section_id: secId,
      meeting_no: keepNo,
      day: left.day,
      start_period: Number(left.start_period),
      length: mergedLen,
      room_id: left.room_id,
      ...(left.originalBlockId ? { originalBlockId: left.originalBlockId } : {}),
      ...(hasOtherSibling ? { splitGroupId: left.splitGroupId } : {}),
      stableBlockId: left.stableBlockId || `${secId}#${keepNo}`,
    };

    const firstIdx = Math.min(idxA, idxB);
    const secondIdx = Math.max(idxA, idxB);
    nextEntries.splice(secondIdx, 1);
    nextEntries.splice(firstIdx, 1, merged);

    const validation = validateSchedule(tables, nextEntries);
    return { before: [left, right], after: merged, nextEntries, validation };
  }

  const secId = String(patch.section_id || '').trim();
  const meetingNo = parseStrictInt(patch.meeting_no);
  const day = String(patch.day || '').trim();
  const startPeriod = parseStrictInt(patch.start_period);
  const roomId = String(patch.room_id || '').trim();

  if (!secId || !meetingNo.ok || meetingNo.value < 1) {
    throw new AppError(400, 'INVALID_EDIT_TARGET', 'section_id and positive integer meeting_no are required');
  }
  if (!day || !startPeriod.ok || startPeriod.value < 1 || startPeriod.value > 8 || !roomId) {
    throw new AppError(400, 'INVALID_EDIT_VALUES', 'Valid day, start_period (1..8), and room_id are required');
  }

  const targetIdx = nextEntries.findIndex(
    (e) => String(e.section_id) === secId && Number(e.meeting_no) === meetingNo.value,
  );
  if (targetIdx === -1) {
    throw new AppError(404, 'MEETING_NOT_FOUND', `Meeting (${secId} #${meetingNo.value}) not found in schedule`);
  }

  const before = { ...nextEntries[targetIdx] };
  const after = {
    ...before,
    day,
    start_period: startPeriod.value,
    room_id: roomId,
  };
  nextEntries[targetIdx] = after;

  const validation = validateSchedule(tables, nextEntries);
  return {
    before,
    after,
    nextEntries,
    validation,
  };
}
