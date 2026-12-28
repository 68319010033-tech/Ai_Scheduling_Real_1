import assert from 'node:assert/strict';
import test from 'node:test';
import { applyManualEntryEdit } from '../src/lib/scheduleService.js';
import { validateSchedule } from '../src/lib/validator.js';

function createMinimalValidFixture() {
  const days = ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์'];
  const timeslots = [];
  days.forEach((day, dIdx) => {
    for (let p = 1; p <= 8; p += 1) {
      timeslots.push({
        day,
        day_order: dIdx + 1,
        period: p,
        time: `${String(p <= 4 ? 7 + p : 8 + p).padStart(2, '0')}:00-${String(p <= 4 ? 8 + p : 9 + p).padStart(2, '0')}:00`,
        is_available: 1,
        note: '',
      });
    }
  });
  const tables = {
    timeslots,
    teachers: [
      { teacher_id: 'T01', teacher_name: 'Teacher One', department: 'IT', max_periods_per_day: 6, max_periods_per_week: 20 },
    ],
    teacher_unavailability: [],
    rooms: [
      { room_id: 'CL01', room_name: 'Lab 1', room_type: 'computer_lab', capacity: 40, building: 'B1' },
    ],
    subjects: [
      { subject_id: 'SUB1', subject_name: 'Programming', department: 'IT', theory: 2, practice: 2, credits: 3, periods_per_week: 4, block_pattern: '4', room_type: 'computer_lab' },
    ],
    groups: [
      { group_id: 'G1', group_name: 'IT-1', department: 'IT', level: 'ปวส.1', size: 25 },
    ],
    sections: [
      {
        section_id: 'S001',
        subject_id: 'SUB1',
        subject_name: 'Programming',
        teacher_id: 'T01',
        group_ids: 'G1',
        total_students: 25,
        periods_per_week: 4,
        block_pattern: '4',
        required_room_type: 'computer_lab',
      },
    ],
    students: [{ student_id: 'ST01', student_name: 'Student One', group_id: 'G1' }],
    extra_enrollments: [],
  };
  const entries = [
    { section_id: 'S001', meeting_no: 1, day: 'จันทร์', start_period: 1, length: 4, room_id: 'CL01' },
  ];
  return { tables, entries };
}

test('Backend applyManualEntryEdit supports split, lineage tracking, move, and merge with H1-H12 validation', () => {
  const { tables, entries } = createMinimalValidFixture();
  assert.equal(validateSchedule(tables, entries).valid, true);

  // Split 4 -> 2 + 2
  const splitRes = applyManualEntryEdit({
    schedule: { entries },
    tables,
    patch: { operation: 'split', section_id: 'S001', meeting_no: 1, split_offset: 2 },
  });
  assert.equal(splitRes.validation.valid, true);
  assert.equal(splitRes.nextEntries.length, 2);
  assert.equal(splitRes.after[0].length, 2);
  assert.equal(splitRes.after[1].length, 2);
  assert.equal(splitRes.after[0].splitGroupId, splitRes.after[1].splitGroupId);

  // Move second half to Tuesday P1-2 (preserves lineage!)
  const movedRes = applyManualEntryEdit({
    schedule: { entries: splitRes.nextEntries },
    tables,
    patch: {
      operation: 'move',
      section_id: 'S001',
      meeting_no: splitRes.after[1].meeting_no,
      day: 'อังคาร',
      start_period: 1,
      room_id: 'CL01',
    },
  });
  assert.equal(movedRes.validation.valid, true);
  assert.equal(movedRes.after.splitGroupId, splitRes.after[0].splitGroupId);

  // Reject merging while on different days
  assert.throws(
    () =>
      applyManualEntryEdit({
        schedule: { entries: movedRes.nextEntries },
        tables,
        patch: {
          operation: 'merge',
          section_id: 'S001',
          left_meeting_no: splitRes.after[0].meeting_no,
          right_meeting_no: splitRes.after[1].meeting_no,
        },
      }),
    /same day/i,
  );

  // Merge original adjacent pair back -> 4 periods
  const mergeRes = applyManualEntryEdit({
    schedule: { entries: splitRes.nextEntries },
    tables,
    patch: {
      operation: 'merge',
      section_id: 'S001',
      left_meeting_no: splitRes.after[0].meeting_no,
      right_meeting_no: splitRes.after[1].meeting_no,
    },
  });
  assert.equal(mergeRes.validation.valid, true);
  assert.equal(mergeRes.nextEntries.length, 1);
  assert.equal(mergeRes.after.length, 4);
  assert.equal(mergeRes.after.start_period, 1);
  assert.equal(mergeRes.after.splitGroupId, undefined);
});
