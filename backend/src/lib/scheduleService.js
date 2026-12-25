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

  const nextEntries = structuredClone(schedule.entries || []);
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
