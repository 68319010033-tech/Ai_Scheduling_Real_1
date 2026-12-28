import { parseStrictInt } from './datasetService.js';

function parseBlockPattern(raw) {
  if (raw === null || raw === undefined) return [];
  return String(raw)
    .trim()
    .split('+')
    .map((p) => Number(p.trim()))
    .filter((n) => Number.isSafeInteger(n) && n > 0);
}

/**
 * 100% Independent JavaScript Timetable Validator (H1-H12 + S1-S3 KPIs).
 * Runs independently of the Python worker before any schedule is saved or exported.
 *
 * @param {object} tables - Cleaned dataset tables
 * @param {Array<{ section_id: string, meeting_no: number, day: string, start_period: number, length: number, room_id: string }>} entries
 */
export function validateSchedule(tables, entries = []) {
  const violations = [];
  const countsByRule = {
    H1: 0,
    H2: 0,
    H3: 0,
    H4: 0,
    H5: 0,
    H6: 0,
    H7: 0,
    H8: 0,
    H9: 0,
    H10: 0,
    H11: 0,
    H12: 0,
  };

  const addViolation = (rule, message, context = {}) => {
    countsByRule[rule] = (countsByRule[rule] || 0) + 1;
    if (violations.length < 200) {
      violations.push({ rule, message, ...context });
    }
  };

  // Build lookups from dataset tables
  const slotMap = new Map(); // "day|period" -> is_available (0|1)
  const dayOrder = new Map();
  for (const ts of tables.timeslots || []) {
    const day = String(ts.day || '').trim();
    const p = parseStrictInt(ts.period).value;
    const av = parseStrictInt(ts.is_available).value;
    const ord = parseStrictInt(ts.day_order).value;
    if (day && p !== null) {
      slotMap.set(`${day}|${p}`, av);
      if (ord !== null && !dayOrder.has(day)) dayOrder.set(day, ord);
    }
  }
  const allDays = [...dayOrder.entries()].sort((a, b) => a[1] - b[1]).map(([d]) => d);

  const teacherMap = new Map();
  for (const t of tables.teachers || []) {
    teacherMap.set(String(t.teacher_id).trim(), {
      ...t,
      max_periods_per_day: parseStrictInt(t.max_periods_per_day).value ?? 8,
      max_periods_per_week: parseStrictInt(t.max_periods_per_week).value ?? 40,
    });
  }

  const unavailSet = new Set();
  for (const u of tables.teacher_unavailability || []) {
    const tid = String(u.teacher_id || '').trim();
    const day = String(u.day || '').trim();
    const p = parseStrictInt(u.period).value;
    if (tid && day && p !== null) unavailSet.add(`${tid}|${day}|${p}`);
  }

  const roomMap = new Map();
  for (const r of tables.rooms || []) {
    roomMap.set(String(r.room_id).trim(), {
      ...r,
      room_type: String(r.room_type || '').trim(),
      capacity: parseStrictInt(r.capacity).value ?? 0,
    });
  }

  const groupMap = new Map();
  for (const g of tables.groups || []) {
    groupMap.set(String(g.group_id).trim(), g);
  }

  const sectionMap = new Map();
  for (const s of tables.sections || []) {
    const sid = String(s.section_id).trim();
    const gids = String(s.group_ids || '')
      .split(';')
      .map((x) => x.trim())
      .filter(Boolean);
    sectionMap.set(sid, {
      ...s,
      section_id: sid,
      teacher_id: String(s.teacher_id || '').trim(),
      groupList: gids,
      total_students: parseStrictInt(s.total_students).value ?? 0,
      periods_per_week: parseStrictInt(s.periods_per_week).value ?? 0,
      required_room_type: String(s.required_room_type || '').trim(),
      expectedBlocks: parseBlockPattern(s.block_pattern),
    });
  }

  // Extra-enrolled students: student_id -> { homeGroup, extraSections: Set }
  const studentHomeGroup = new Map();
  for (const st of tables.students || []) {
    studentHomeGroup.set(String(st.student_id).trim(), String(st.group_id || '').trim());
  }
  const extraStudentsBySection = new Map(); // section_id -> Set<student_id>
  const extraStudentsByGroup = new Map(); // homeGroup -> Set<student_id> (only students who have extra enrollments!)
  for (const ex of tables.extra_enrollments || []) {
    const stid = String(ex.student_id || '').trim();
    const secId = String(ex.section_id || '').trim();
    if (!stid || !secId) continue;
    if (!extraStudentsBySection.has(secId)) extraStudentsBySection.set(secId, new Set());
    extraStudentsBySection.get(secId).add(stid);
    const hg = studentHomeGroup.get(stid);
    if (hg) {
      if (!extraStudentsByGroup.has(hg)) extraStudentsByGroup.set(hg, new Set());
      extraStudentsByGroup.get(hg).add(stid);
    }
  }

  // Occupancy maps for H1, H2, H3, H4
  const teacherOcc = new Map(); // "tid|day|p" -> section_id
  const roomOcc = new Map(); // "rid|day|p" -> section_id
  const groupOcc = new Map(); // "gid|day|p" -> section_id
  const studentOcc = new Map(); // "stid|day|p" -> section_id

  // Section tracking for H10, H12
  const sectionMeetings = new Map(); // secId -> Array<entry>

  // Daily/weekly trackers for H11 and S1-S3
  const teacherDayPeriods = new Map(); // "tid|day" -> Set<p>
  const teacherTotalPeriods = new Map(); // tid -> count
  const groupDayPeriods = new Map(); // "gid|day" -> Set<p>

  for (let idx = 0; idx < entries.length; idx += 1) {
    const e = entries[idx];
    const secId = String(e.section_id || '').trim();
    const day = String(e.day || '').trim();
    const startP = parseStrictInt(e.start_period).value;
    const len = parseStrictInt(e.length).value;
    const roomId = String(e.room_id || '').trim();
    const meetingNo = parseStrictInt(e.meeting_no).value;

    const sec = sectionMap.get(secId);
    if (!sec) {
      addViolation('H12', `Unknown section_id "${secId}" in schedule entry #${idx + 1}`, { section_id: secId });
      continue;
    }

    if (!sectionMeetings.has(secId)) sectionMeetings.set(secId, []);
    sectionMeetings.get(secId).push({ ...e, start_period: startP, length: len, meeting_no: meetingNo, day, room_id: roomId });

    if (startP === null || len === null || len <= 0) {
      addViolation('H9', `Invalid start_period (${e.start_period}) or length (${e.length}) for section ${secId}`, { section_id: secId });
      continue;
    }

    const endP = startP + len - 1;
    // H9: cannot cross lunch break (period 4 -> 5)
    if (startP <= 4 && endP >= 5) {
      addViolation('H9', `Section ${secId} meeting ${meetingNo} (${day} P${startP}-P${endP}) crosses lunch break (4->5)`, {
        section_id: secId,
        day,
        start_period: startP,
        length: len,
      });
    }

    // Room checks H5, H6
    const room = roomMap.get(roomId);
    if (!room) {
      addViolation('H5', `Section ${secId} assigned to unknown room "${roomId}"`, { section_id: secId, room_id: roomId });
    } else {
      if (room.room_type !== sec.required_room_type) {
        addViolation(
          'H5',
          `Section ${secId} requires "${sec.required_room_type}" but room ${roomId} is "${room.room_type}"`,
          { section_id: secId, room_id: roomId },
        );
      }
      if (room.capacity < sec.total_students) {
        addViolation(
          'H6',
          `Section ${secId} has ${sec.total_students} students > room ${roomId} capacity ${room.capacity}`,
          { section_id: secId, room_id: roomId },
        );
      }
    }

    // Determine involved extra-enrolled students for H4
    const affectedExtraStudents = new Set();
    for (const g of sec.groupList) {
      const stSet = extraStudentsByGroup.get(g);
      if (stSet) for (const stid of stSet) affectedExtraStudents.add(stid);
    }
    const directExtras = extraStudentsBySection.get(secId);
    if (directExtras) for (const stid of directExtras) affectedExtraStudents.add(stid);

    // Period-by-period checks
    for (let p = startP; p <= endP; p += 1) {
      const slotKey = `${day}|${p}`;
      // H8: slot exists and is_available === 1
      if (!slotMap.has(slotKey) || slotMap.get(slotKey) !== 1) {
        addViolation('H8', `Section ${secId} scheduled in unavailable/invalid slot (${day} P${p})`, {
          section_id: secId,
          day,
          period: p,
        });
      }

      // H7: teacher unavailability
      if (unavailSet.has(`${sec.teacher_id}|${day}|${p}`)) {
        addViolation('H7', `Teacher ${sec.teacher_id} is unavailable at (${day} P${p}) for section ${secId}`, {
          section_id: secId,
          teacher_id: sec.teacher_id,
          day,
          period: p,
        });
      }

      // H1: teacher clash
      const tKey = `${sec.teacher_id}|${day}|${p}`;
      if (teacherOcc.has(tKey)) {
        addViolation('H1', `Teacher ${sec.teacher_id} double-booked at (${day} P${p}): ${teacherOcc.get(tKey)} & ${secId}`, {
          teacher_id: sec.teacher_id,
          day,
          period: p,
          sections: [teacherOcc.get(tKey), secId],
        });
      } else {
        teacherOcc.set(tKey, secId);
      }

      // Track teacher loads (H11, S2)
      const tdKey = `${sec.teacher_id}|${day}`;
      if (!teacherDayPeriods.has(tdKey)) teacherDayPeriods.set(tdKey, new Set());
      teacherDayPeriods.get(tdKey).add(p);
      teacherTotalPeriods.set(sec.teacher_id, (teacherTotalPeriods.get(sec.teacher_id) || 0) + 1);

      // H2: room clash
      if (room) {
        const rKey = `${roomId}|${day}|${p}`;
        if (roomOcc.has(rKey)) {
          addViolation('H2', `Room ${roomId} double-booked at (${day} P${p}): ${roomOcc.get(rKey)} & ${secId}`, {
            room_id: roomId,
            day,
            period: p,
            sections: [roomOcc.get(rKey), secId],
          });
        } else {
          roomOcc.set(rKey, secId);
        }
      }

      // H3: group clash + S1/S3 tracking
      for (const g of sec.groupList) {
        const gKey = `${g}|${day}|${p}`;
        if (groupOcc.has(gKey)) {
          addViolation('H3', `Group ${g} double-booked at (${day} P${p}): ${groupOcc.get(gKey)} & ${secId}`, {
            group_id: g,
            day,
            period: p,
            sections: [groupOcc.get(gKey), secId],
          });
        } else {
          groupOcc.set(gKey, secId);
        }
        const gdKey = `${g}|${day}`;
        if (!groupDayPeriods.has(gdKey)) groupDayPeriods.set(gdKey, new Set());
        groupDayPeriods.get(gdKey).add(p);
      }

      // H4: extra-enrolled student clash
      for (const stid of affectedExtraStudents) {
        const sKey = `${stid}|${day}|${p}`;
        if (studentOcc.has(sKey)) {
          addViolation('H4', `Student ${stid} (extra_enrollment) has class clash at (${day} P${p}): ${studentOcc.get(sKey)} & ${secId}`, {
            student_id: stid,
            day,
            period: p,
            sections: [studentOcc.get(sKey), secId],
          });
        } else {
          studentOcc.set(sKey, secId);
        }
      }
    }
  }

  // H10 & H12: per-section completeness and different-days check
  let scheduledSectionCount = 0;
  for (const [secId, sec] of sectionMap.entries()) {
    const list = sectionMeetings.get(secId) || [];
    if (list.length === 0) {
      addViolation('H12', `Section ${secId} is not scheduled at all`, { section_id: secId });
      continue;
    }

    const totalScheduled = list.reduce((sum, m) => sum + (Number(m.length) || 0), 0);
    const hasSplitLineage = list.some((m) => Boolean(m.splitGroupId));
    // Collapse blocks sharing an explicit splitGroupId so splitting 4 -> 2+2 still preserves expected total & lineage
    const collapsedBlocks = hasSplitLineage
      ? (() => {
          const byGroup = new Map();
          const singles = [];
          for (const m of list) {
            if (m.splitGroupId) {
              byGroup.set(m.splitGroupId, (byGroup.get(m.splitGroupId) || 0) + m.length);
            } else {
              singles.push(m.length);
            }
          }
          return [...singles, ...byGroup.values()].sort((a, b) => b - a);
        })()
      : list.map((m) => m.length).sort((a, b) => b - a);
    const expectedBlocks = [...sec.expectedBlocks].sort((a, b) => b - a);

    if (
      totalScheduled !== sec.periods_per_week ||
      collapsedBlocks.length !== expectedBlocks.length ||
      collapsedBlocks.some((v, i) => v !== expectedBlocks[i])
    ) {
      addViolation(
        'H12',
        `Section ${secId} scheduled blocks [${collapsedBlocks.join('+')}] (total=${totalScheduled}) != expected [${expectedBlocks.join('+')}] (total=${sec.periods_per_week})`,
        { section_id: secId },
      );
    } else {
      scheduledSectionCount += 1;
    }

    // H10: multi-meeting sections must be on distinct days
    // (contiguous same-lineage split siblings on the same day without crossing lunch are allowed)
    const byDay = new Map();
    for (const m of list) {
      if (!byDay.has(m.day)) byDay.set(m.day, []);
      byDay.get(m.day).push(m);
    }
    for (const [day, dayItems] of byDay.entries()) {
      if (dayItems.length <= 1) continue;
      const sorted = [...dayItems].sort((a, b) => a.start_period - b.start_period);
      const firstGroup = sorted[0].splitGroupId || '';
      const allSameSplitGroup = Boolean(firstGroup) && sorted.every((item) => item.splitGroupId === firstGroup);
      const allContiguous = sorted.every(
        (item, i) =>
          i === 0 ||
          (sorted[i - 1].start_period + sorted[i - 1].length === item.start_period &&
            !(sorted[i - 1].start_period <= 4 && item.start_period + item.length - 1 >= 5)),
      );
      if (!allSameSplitGroup || !allContiguous) {
        addViolation('H10', `Section ${secId} has multiple meetings on the same day (${day})`, {
          section_id: secId,
          day,
        });
      }
    }
  }

  // H11: teacher daily & weekly max periods
  for (const [tid, t] of teacherMap.entries()) {
    const weekly = teacherTotalPeriods.get(tid) || 0;
    if (weekly > t.max_periods_per_week) {
      addViolation('H11', `Teacher ${tid} scheduled ${weekly} periods/week > max_periods_per_week (${t.max_periods_per_week})`, {
        teacher_id: tid,
      });
    }
    for (const day of allDays) {
      const daily = teacherDayPeriods.get(`${tid}|${day}`)?.size || 0;
      if (daily > t.max_periods_per_day) {
        addViolation('H11', `Teacher ${tid} scheduled ${daily} periods on ${day} > max_periods_per_day (${t.max_periods_per_day})`, {
          teacher_id: tid,
          day,
        });
      }
    }
  }

  // =========================================================================
  // SOFT QUALITY KPIs (S1, S2, S3)
  // =========================================================================
  // S1: Group mid-day idle gaps & S3: Group days > 7 periods
  let totalGroupGaps = 0;
  let groupOver7Days = 0;
  let maxGroupDailyPeriods = 0;
  for (const gid of groupMap.keys()) {
    for (const day of allDays) {
      const ps = groupDayPeriods.get(`${gid}|${day}`);
      if (!ps || ps.size === 0) continue;
      const arr = [...ps].sort((a, b) => a - b);
      const span = arr[arr.length - 1] - arr[0] + 1;
      totalGroupGaps += span - arr.length;
      if (arr.length > maxGroupDailyPeriods) maxGroupDailyPeriods = arr.length;
      if (arr.length > 7) groupOver7Days += 1;
    }
  }

  // S2: Teacher daily load balance across the 5 days
  let totalTeacherDailySpread = 0;
  let teacherVarianceSum = 0;
  let activeTeachers = 0;
  for (const tid of teacherMap.keys()) {
    const loads = allDays.map((day) => teacherDayPeriods.get(`${tid}|${day}`)?.size || 0);
    const total = loads.reduce((a, b) => a + b, 0);
    if (total === 0) continue;
    activeTeachers += 1;
    const minL = Math.min(...loads);
    const maxL = Math.max(...loads);
    totalTeacherDailySpread += maxL - minL;
    const mean = total / loads.length;
    const variance = loads.reduce((acc, x) => acc + (x - mean) ** 2, 0) / loads.length;
    teacherVarianceSum += variance;
  }
  const avgTeacherVariance = activeTeachers > 0 ? Math.round((teacherVarianceSum / activeTeachers) * 100) / 100 : 0;

  const totalHardViolations = Object.values(countsByRule).reduce((a, b) => a + b, 0);
  const softPenalty = Math.round((totalGroupGaps * 10 + totalTeacherDailySpread * 2 + groupOver7Days * 25) * 100) / 100;

  // Normalized quality score 0..100 (100 = 0 hard violations & near-ideal soft metrics)
  const scaleRef = Math.max(1, sectionMap.size);
  const penaltyPerSection = softPenalty / scaleRef;
  const qualityScore =
    totalHardViolations > 0
      ? 0
      : Math.max(0, Math.round((100 - Math.min(60, penaltyPerSection * 6)) * 10) / 10);

  return {
    valid: totalHardViolations === 0,
    totalHardViolations,
    countsByRule,
    violations,
    kpis: {
      totalSections: sectionMap.size,
      scheduledSections: scheduledSectionCount,
      totalMeetings: entries.length,
      s1_groupIdleGaps: totalGroupGaps,
      s2_teacherDailySpread: totalTeacherDailySpread,
      s2_avgTeacherDailyVariance: avgTeacherVariance,
      s3_groupDaysOver7: groupOver7Days,
      maxGroupDailyPeriods,
      softPenalty,
      qualityScore,
    },
  };
}
