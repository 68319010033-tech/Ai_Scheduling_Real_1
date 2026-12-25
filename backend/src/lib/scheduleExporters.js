import ExcelJS from 'exceljs';
import { serializeCsv } from './csv.js';
import { enrichAndFilterEntries } from './scheduleService.js';

export const COMPETITION_CSV_COLUMNS = [
  'section_id',
  'meeting_no',
  'day',
  'start_period',
  'length',
  'room_id',
];

export function buildCompetitionCsv(entries) {
  const sorted = [...(entries || [])].sort(
    (a, b) => String(a.section_id).localeCompare(String(b.section_id)) || Number(a.meeting_no) - Number(b.meeting_no),
  );
  return serializeCsv(COMPETITION_CSV_COLUMNS, sorted);
}

function styleHeader(row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
  row.alignment = { vertical: 'middle', horizontal: 'center' };
}

export async function buildScheduleXlsxBuffer(schedule, tables, filters = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'AI Scheduling Backend';
  wb.created = new Date();

  const enriched = enrichAndFilterEntries(tables, schedule.entries, filters);
  const val = schedule.validation || {};
  const kpis = val.kpis || {};

  // 1. SUMMARY sheet
  const sumWs = wb.addWorksheet('SUMMARY');
  sumWs.columns = [{ width: 32 }, { width: 42 }];
  sumWs.addRow(['Metric', 'Value']);
  styleHeader(sumWs.getRow(1));
  sumWs.addRows([
    ['Schedule Name', schedule.name],
    ['Dataset', `${schedule.datasetName} (v${schedule.datasetVersion})`],
    ['Strategy / Seed', `${schedule.strategy} (seed=${schedule.seed})`],
    ['Solver Status', schedule.solverStatus],
    ['Solve Time (ms)', schedule.solveTimeMs],
    ['Valid (H1-H12 = 0)', val.valid ? 'PASS (0 violations)' : `FAIL (${val.totalHardViolations} violations)`],
    ['Scheduled Sections', `${kpis.scheduledSections ?? 0} / ${kpis.totalSections ?? 0}`],
    ['S1 — Group Idle Gaps', kpis.s1_groupIdleGaps ?? 0],
    ['S2 — Teacher Daily Spread', kpis.s2_teacherDailySpread ?? 0],
    ['S3 — Group Days > 7 Periods', kpis.s3_groupDaysOver7 ?? 0],
    ['Quality Score (0-100)', kpis.qualityScore ?? 0],
  ]);

  // 2. COMPETITION_CSV exact 6-column sheet
  const compWs = wb.addWorksheet('COMPETITION_CSV');
  compWs.columns = COMPETITION_CSV_COLUMNS.map((c) => ({ header: c, key: c, width: 16 }));
  styleHeader(compWs.getRow(1));
  for (const e of [...(schedule.entries || [])].sort(
    (a, b) => String(a.section_id).localeCompare(String(b.section_id)) || Number(a.meeting_no) - Number(b.meeting_no),
  )) {
    compWs.addRow({
      section_id: e.section_id,
      meeting_no: Number(e.meeting_no),
      day: e.day,
      start_period: Number(e.start_period),
      length: Number(e.length),
      room_id: e.room_id,
    });
  }

  // 3. SCHEDULE (enriched table)
  const detWs = wb.addWorksheet('SCHEDULE');
  detWs.columns = [
    { header: 'day', key: 'day', width: 12 },
    { header: 'start_period', key: 'start_period', width: 13 },
    { header: 'end_period', key: 'end_period', width: 12 },
    { header: 'time_range', key: 'time_range', width: 14 },
    { header: 'section_id', key: 'section_id', width: 12 },
    { header: 'subject_id', key: 'subject_id', width: 14 },
    { header: 'subject_name', key: 'subject_name', width: 34 },
    { header: 'teacher_id', key: 'teacher_id', width: 12 },
    { header: 'teacher_name', key: 'teacher_name', width: 24 },
    { header: 'group_ids', key: 'group_ids', width: 20 },
    { header: 'room_id', key: 'room_id', width: 10 },
    { header: 'room_type', key: 'room_type', width: 15 },
    { header: 'total_students', key: 'total_students', width: 14 },
  ];
  styleHeader(detWs.getRow(1));
  for (const row of enriched) {
    detWs.addRow({ ...row, group_ids: row.group_ids.join(';') });
  }

  // 4. GROUP_GRIDS (visual day x period 1-8 timetable per group)
  const gridWs = wb.addWorksheet('GROUP_GRIDS');
  gridWs.columns = [
    { width: 14 },
    ...Array.from({ length: 8 }, () => ({ width: 22 })),
  ];
  const days = ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์'];
  const groups = (tables.groups || []).map((g) => g.group_id);
  const filterGroups = filters.groupId ? groups.filter((g) => g === filters.groupId) : groups;

  for (const gid of filterGroups) {
    const titleRow = gridWs.addRow([`Group: ${gid}`]);
    titleRow.font = { bold: true, size: 12 };
    const hdr = gridWs.addRow(['Day \\ Period', 'P1 (08-09)', 'P2 (09-10)', 'P3 (10-11)', 'P4 (11-12)', 'P5 (13-14)', 'P6 (14-15)', 'P7 (15-16)', 'P8 (16-17)']);
    styleHeader(hdr);

    const gEntries = enriched.filter((e) => e.group_ids.includes(gid));
    for (const day of days) {
      const cells = [day, '', '', '', '', '', '', '', ''];
      for (const e of gEntries.filter((x) => x.day === day)) {
        const label = `${e.subject_id}\n${e.room_id} | ${e.teacher_id}`;
        for (let p = e.start_period; p <= e.end_period; p += 1) {
          cells[p] = label;
        }
      }
      const r = gridWs.addRow(cells);
      r.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
      r.height = 30;
    }
    gridWs.addRow([]);
  }

  const arrBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}

function escapeHtml(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function buildPrintableHtml(schedule, tables, filters = {}) {
  const enriched = enrichAndFilterEntries(tables, schedule.entries, filters);
  const days = ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์'];
  const periods = [1, 2, 3, 4, 5, 6, 7, 8];
  const groups = (tables.groups || []).map((g) => g);
  const targetGroups = filters.groupId
    ? groups.filter((g) => g.group_id === filters.groupId)
    : groups.slice(0, 12); // keep printable HTML crisp if unfiltered on huge datasets

  const kpis = schedule.validation?.kpis || {};
  const blocksHtml = targetGroups
    .map((g) => {
      const gEntries = enriched.filter((e) => e.group_ids.includes(g.group_id));
      const rowsHtml = days
        .map((day) => {
          const dayItems = gEntries.filter((x) => x.day === day);
          let tds = `<td class="day">${escapeHtml(day)}</td>`;
          let p = 1;
          while (p <= 8) {
            if (p === 5) tds += `<td class="lunch">พัก</td>`;
            const hit = dayItems.find((x) => x.start_period === p);
            if (hit) {
              tds += `<td class="cls" colspan="${hit.length}">
                <div class="sub">${escapeHtml(hit.subject_id)} ${escapeHtml(hit.subject_name)}</div>
                <div class="meta">${escapeHtml(hit.room_id)} · ${escapeHtml(hit.teacher_name || hit.teacher_id)}</div>
              </td>`;
              p += hit.length;
            } else {
              const blocked = day === 'พุธ' && (p === 7 || p === 8);
              tds += `<td class="${blocked ? 'blocked' : 'empty'}">${blocked ? 'กิจกรรม อวท.' : ''}</td>`;
              p += 1;
            }
          }
          return `<tr>${tds}</tr>`;
        })
        .join('\n');

      return `<section class="sheet">
        <h2>${escapeHtml(g.group_id)} — ${escapeHtml(g.group_name)} (${escapeHtml(g.size)} คน)</h2>
        <table>
          <thead>
            <tr>
              <th>วัน / คาบ</th>
              ${periods.slice(0, 4).map((p) => `<th>คาบ ${p}</th>`).join('')}
              <th class="lunch">12-13</th>
              ${periods.slice(4).map((p) => `<th>คาบ ${p}</th>`).join('')}
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </section>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(schedule.name)}</title>
<style>
  @page { size: A4 landscape; margin: 10mm; }
  body { font-family: "Sarabun", "Segoe UI", Tahoma, sans-serif; color: #0f172a; margin: 16px; }
  header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #1e3a5f; padding-bottom: 8px; margin-bottom: 16px; }
  h1 { font-size: 18px; margin: 0; color: #1e3a5f; }
  .kpi { font-size: 12px; color: #334155; }
  .sheet { page-break-after: always; margin-bottom: 24px; }
  .sheet:last-child { page-break-after: auto; }
  h2 { font-size: 14px; margin: 0 0 8px; color: #1e293b; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 11px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 4px; text-align: center; vertical-align: middle; }
  th { background: #1e3a5f; color: #fff; }
  td.day { font-weight: bold; background: #f8fafc; width: 70px; }
  td.lunch, th.lunch { background: #fef3c7; color: #92400e; width: 38px; font-weight: bold; }
  td.cls { background: #eff6ff; border-color: #93c5fd; }
  td.blocked { background: #f1f5f9; color: #64748b; font-style: italic; }
  .sub { font-weight: 600; color: #1e3a8a; }
  .meta { font-size: 10px; color: #475569; margin-top: 2px; }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtml(schedule.name)}</h1>
    <div class="kpi">Hard Violations: <strong>${schedule.validation?.totalHardViolations ?? 0}</strong> | S1 Gaps: <strong>${kpis.s1_groupIdleGaps ?? 0}</strong> | S2 Spread: <strong>${kpis.s2_teacherDailySpread ?? 0}</strong> | Score: <strong>${kpis.qualityScore ?? 0}/100</strong></div>
  </header>
  ${blocksHtml}
</body>
</html>`;
}
