#!/usr/bin/env python3
"""
Hybrid Agentic CP-SAT Timetable Scheduling Worker (Google OR-Tools CP-SAT + Bitmask Warm-Start)

Enforces all 12 Hard Constraints (H1-H12) and optimizes Soft Quality KPIs (S1-S3):
  - H1: Teacher conflict-free
  - H2: Room conflict-free
  - H3: Group conflict-free
  - H4: Extra-enrolled student conflict-free
  - H5: Room type matches required_room_type
  - H6: Room capacity >= total_students
  - H7: Teacher unavailability respected
  - H8: Timeslot is_available == 1 (e.g. Wed P7-8 blocked)
  - H9: Contiguous half-day blocks (no P4->P5 lunch crossing)
  - H10: Multi-meeting sections on distinct days
  - H11: Teacher max_periods_per_day & max_periods_per_week
  - H12: 100% completeness matching block_pattern
  - S1: Minimize group mid-day idle gaps (weight x10)
  - S2: Minimize teacher daily load spread max-min (weight x2)
  - S3: Minimize group days exceeding 7 periods/day (weight x25)

Strategies:
  - greedy:  Simple deterministic chronological baseline (no repair, no CP-SAT, no soft polish)
  - cpsat:   Pure Google OR-Tools CP-SAT feasibility solver (single-vCPU tuned, no soft objective)
  - csp:     Fast Bitmask MRV + Ejection-Chain CSP feasibility solver (no soft polish)
  - agentic: Multi-Stage Hybrid Agentic CP-SAT (default). Each stage only runs if it can still help:
               Stage 1: FeasibilityPrecheckAgent (mathematical infeasibility diagnostics)
               Stage 2: WarmStartHintAgent (Bitmask MRV + Ejection-Chain -> 0-violation schedule)
               Stage 3: AnnealingOptimizerAgent (bitmask simulated annealing on S1/S2/S3; stops as
                        soon as the cost reaches a proven lower bound, i.e. the schedule is OPTIMAL)
               Stage 4: CPSATOptimizerAgent (Google OR-Tools CpModel + full AddHint). Skipped when the
                        schedule is already proven optimal or the CPU budget is too small for it to pay off.

CPU budget:
  Deadlines are wall-clock, but a throttled container (Render free = 0.1 vCPU) only gets
  quota * wall seconds of CPU. Work is therefore sized from CPU_QUOTA * timeLimitSec. The quota comes
  from SOLVER_CPU_QUOTA, else the cgroup limit, else 1.0. Annealing length is an iteration count, not
  a clock reading, so the same seed + quota + timeLimitSec gives the same schedule as long as the
  host is fast enough to finish inside timeLimitSec.
"""

import json
import math
import os
import random
import sys
import time
from collections import defaultdict

HAS_ORTOOLS = None
ORTOOLS_VERSION = None
cp_model = None


def ensure_ortools():
    global HAS_ORTOOLS, ORTOOLS_VERSION, cp_model
    if HAS_ORTOOLS is not None:
        return HAS_ORTOOLS
    try:
        import ortools
        from ortools.sat.python import cp_model as _cp_model
        cp_model = _cp_model
        HAS_ORTOOLS = True
        ORTOOLS_VERSION = getattr(ortools, "__version__", "unknown")
    except ImportError:
        HAS_ORTOOLS = False
        ORTOOLS_VERSION = None
        cp_model = None
    return HAS_ORTOOLS


# --- CPU budget tuning -------------------------------------------------------------------------
# Annealing moves assumed per CPU-second. Deliberately low (a laptop core does ~500k) so that slow
# shared cloud cores still finish inside timeLimitSec.
SA_ITERS_PER_CPU_SEC = 250_000
# Fraction of the CPU budget given to annealing; the rest covers startup, parsing and warm start.
SA_BUDGET_SHARE = 0.6
SA_MIN_ITERS = 5_000
SA_MAX_ITERS_PER_MEETING = 5_000
SA_T_START = 4.5
SA_T_END = 0.3
SA_SWAP_PROB = 0.15
# CPU-seconds that must be left to start CP-SAT as a feasibility fallback for the CSP
CPSAT_MIN_FALLBACK_CPU_SEC = 1.5
# CP-SAT as an optimizer on top of annealing: a fixed cost (ortools import, model build), then about
# 0.02 CPU-seconds per meeting for each unit of deterministic time. Below one unit it finds nothing.
CPSAT_FIXED_CPU_SEC = 1.5
CPSAT_CPU_SEC_PER_DET_MEETING = 0.02
CPSAT_BUDGET_SHARE = 0.5  # leave slack so the wall-clock deadline does not cut a reproducible run short
CPSAT_MIN_DET = 1.0
CPSAT_MAX_DET = 2.0


def detect_cpu_quota():
    """CPU cores this process may use, capped at 1.0 because every stage is single-threaded."""
    raw = os.environ.get("SOLVER_CPU_QUOTA", "").strip()
    if raw:
        try:
            val = float(raw)
            if val > 0:
                return min(1.0, val)
        except ValueError:
            pass
    try:  # cgroup v2: "<quota> <period>" or "max <period>"
        with open("/sys/fs/cgroup/cpu.max", encoding="ascii") as fh:
            quota, period = fh.read().split()[:2]
        if quota != "max":
            return max(0.01, min(1.0, int(quota) / int(period)))
        return 1.0
    except (OSError, ValueError, ZeroDivisionError):
        pass
    try:  # cgroup v1
        with open("/sys/fs/cgroup/cpu/cpu.cfs_quota_us", encoding="ascii") as fh:
            quota = int(fh.read())
        with open("/sys/fs/cgroup/cpu/cpu.cfs_period_us", encoding="ascii") as fh:
            period = int(fh.read())
        if quota > 0:
            return max(0.01, min(1.0, quota / period))
    except (OSError, ValueError, ZeroDivisionError):
        pass
    return 1.0


def emit_progress(stage, pct, message):
    try:
        sys.stderr.write(json.dumps({
            "type": "progress",
            "stage": stage,
            "pct": pct,
            "message": message,
        }, ensure_ascii=False) + "\n")
        sys.stderr.flush()
    except Exception:
        pass


def parse_blocks(raw):
    if raw is None:
        return []
    parts = [p.strip() for p in str(raw).split("+") if p.strip()]
    return [int(p) for p in parts]


def build_problem(tables):
    day_order = {}
    avail_mask = defaultdict(int)
    for ts in tables.get("timeslots", []):
        day = str(ts.get("day", "")).strip()
        p = int(ts["period"])
        av = int(ts["is_available"])
        ord_val = int(ts["day_order"])
        if day not in day_order:
            day_order[day] = ord_val
        if av == 1:
            avail_mask[day] |= (1 << (p - 1))

    days = [d for d, _ in sorted(day_order.items(), key=lambda x: x[1])]
    num_days = len(days)
    day_to_idx = {d: i for i, d in enumerate(days)}
    day_avail = [avail_mask[d] for d in days]
    total_avail_slots = sum(m.bit_count() for m in day_avail)

    teachers = {}
    for t in tables.get("teachers", []):
        tid = str(t["teacher_id"]).strip()
        teachers[tid] = {
            "id": tid,
            "name": t.get("teacher_name", ""),
            "max_day": int(t["max_periods_per_day"]),
            "max_week": int(t["max_periods_per_week"]),
            "unavail": [0] * num_days,
        }
    for u in tables.get("teacher_unavailability", []):
        tid = str(u["teacher_id"]).strip()
        d = str(u["day"]).strip()
        p = int(u["period"])
        if tid in teachers and d in day_to_idx:
            teachers[tid]["unavail"][day_to_idx[d]] |= (1 << (p - 1))

    rooms = {}
    rooms_by_type = defaultdict(list)
    for r in tables.get("rooms", []):
        rid = str(r["room_id"]).strip()
        rt = str(r["room_type"]).strip()
        cap = int(r["capacity"])
        rec = {"id": rid, "type": rt, "capacity": cap}
        rooms[rid] = rec
        rooms_by_type[rt].append(rec)
    for rt in rooms_by_type:
        rooms_by_type[rt].sort(key=lambda x: (x["capacity"], x["id"]))

    student_group = {}
    for st in tables.get("students", []):
        student_group[str(st["student_id"]).strip()] = str(st["group_id"]).strip()

    extra_by_section = defaultdict(set)
    extra_by_home_group = defaultdict(set)
    for ex in tables.get("extra_enrollments", []):
        stid = str(ex["student_id"]).strip()
        sec_id = str(ex["section_id"]).strip()
        extra_by_section[sec_id].add(stid)
        hg = student_group.get(stid)
        if hg:
            extra_by_home_group[hg].add(stid)

    groups = [str(g["group_id"]).strip() for g in tables.get("groups", [])]

    sections = []
    meetings = []
    for s in tables.get("sections", []):
        sec_id = str(s["section_id"]).strip()
        tid = str(s["teacher_id"]).strip()
        gids = [g.strip() for g in str(s.get("group_ids", "")).split(";") if g.strip()]
        tot_stu = int(s["total_students"])
        ppw = int(s["periods_per_week"])
        req_rt = str(s["required_room_type"]).strip()
        blocks = parse_blocks(s.get("block_pattern"))

        affected_students = set(extra_by_section.get(sec_id, set()))
        for g in gids:
            affected_students.update(extra_by_home_group.get(g, set()))

        eligible_rooms = [
            rm["id"] for rm in rooms_by_type.get(req_rt, [])
            if rm["capacity"] >= tot_stu
        ]

        sec_obj = {
            "id": sec_id,
            "teacher_id": tid,
            "groups": gids,
            "students": sorted(affected_students),
            "total_students": tot_stu,
            "ppw": ppw,
            "req_rt": req_rt,
            "blocks": blocks,
            "eligible_rooms": eligible_rooms,
            "meeting_indices": [],
        }
        sections.append(sec_obj)

        for m_idx, length in enumerate(blocks, start=1):
            valid_slots = []
            t_info = teachers.get(tid)
            for d_idx in range(num_days):
                for half_start, half_end in ((1, 4), (5, 8)):
                    for sp in range(half_start, half_end - length + 2):
                        mask = ((1 << length) - 1) << (sp - 1)
                        if (mask & day_avail[d_idx]) != mask:
                            continue
                        if t_info and (mask & t_info["unavail"][d_idx]) != 0:
                            continue
                        if t_info and length > t_info["max_day"]:
                            continue
                        valid_slots.append((d_idx, sp, mask))

            idx = len(meetings)
            sec_obj["meeting_indices"].append(idx)
            meetings.append({
                "idx": idx,
                "section_id": sec_id,
                "meeting_no": m_idx,
                "length": length,
                "teacher_id": tid,
                "groups": gids,
                "students": sorted(affected_students),
                "total_students": tot_stu,
                "req_rt": req_rt,
                "eligible_rooms": eligible_rooms,
                "valid_slots": valid_slots,
                "sibling_indices": [],
            })

    for sec in sections:
        m_idxs = sec["meeting_indices"]
        for i in m_idxs:
            meetings[i]["sibling_indices"] = [j for j in m_idxs if j != i]

    return {
        "days": days,
        "num_days": num_days,
        "day_avail": day_avail,
        "total_avail_slots": total_avail_slots,
        "teachers": teachers,
        "rooms": rooms,
        "rooms_by_type": rooms_by_type,
        "groups": groups,
        "sections": sections,
        "meetings": meetings,
    }


def feasibility_precheck(prob):
    diagnostics = []
    for m in prob["meetings"]:
        if not m["eligible_rooms"]:
            diagnostics.append({
                "rule": "H5/H6",
                "why": f"Section {m['section_id']} has no room of type '{m['req_rt']}' with sufficient capacity.",
                "where": f"sections.{m['section_id']}",
                "howToFix": f"Add a larger '{m['req_rt']}' room or reduce total_students / change required_room_type.",
            })
        if not m["valid_slots"]:
            diagnostics.append({
                "rule": "H7/H8/H9",
                "why": f"Section {m['section_id']} meeting {m['meeting_no']} (length {m['length']}) has 0 valid timeslots.",
                "where": f"sections.{m['section_id']} (teacher {m['teacher_id']})",
                "howToFix": "Relax teacher_unavailability or split block_pattern into <=4 period blocks.",
            })

    for sec in prob["sections"]:
        if len(sec["meeting_indices"]) > 1:
            distinct_days = set()
            for mi in sec["meeting_indices"]:
                for d_idx, _, _ in prob["meetings"][mi]["valid_slots"]:
                    distinct_days.add(d_idx)
            if len(distinct_days) < len(sec["meeting_indices"]):
                diagnostics.append({
                    "rule": "H10",
                    "why": f"Section {sec['id']} needs {len(sec['meeting_indices'])} distinct days, but only {len(distinct_days)} available.",
                    "where": f"sections.{sec['id']}",
                    "howToFix": f"Free up more days in teacher_unavailability for {sec['teacher_id']}.",
                })

    t_load = defaultdict(int)
    for sec in prob["sections"]:
        t_load[sec["teacher_id"]] += sec["ppw"]
    for tid, load in t_load.items():
        t = prob["teachers"].get(tid)
        if not t:
            diagnostics.append({
                "rule": "H11",
                "why": f"Teacher '{tid}' referenced by sections does not exist.",
                "where": f"teachers.{tid}",
                "howToFix": "Add teacher record or run dataset auto-clean.",
            })
            continue
        if load > t["max_week"]:
            diagnostics.append({
                "rule": "H11",
                "why": f"Teacher {tid} assigned {load} periods/week > max_periods_per_week ({t['max_week']}).",
                "where": f"teachers.{tid}",
                "howToFix": f"Increase max_periods_per_week for {tid} to at least {load} or reassign a section.",
            })
        cap_sum = 0
        for d_idx in range(prob["num_days"]):
            free_mask = prob["day_avail"][d_idx] & (~t["unavail"][d_idx])
            cap_sum += min(t["max_day"], free_mask.bit_count())
        if load > cap_sum:
            diagnostics.append({
                "rule": "H7/H11",
                "why": f"Teacher {tid} needs {load} periods/week but only has {cap_sum} daily-capped free slots.",
                "where": f"teachers.{tid}",
                "howToFix": f"Reduce teacher_unavailability or increase max_periods_per_day for {tid}.",
            })

    g_load = defaultdict(int)
    for sec in prob["sections"]:
        for g in sec["groups"]:
            g_load[g] += sec["ppw"]
    for gid, load in g_load.items():
        if load > prob["total_avail_slots"]:
            diagnostics.append({
                "rule": "H3/H8",
                "why": f"Group {gid} requires {load} periods/week > {prob['total_avail_slots']} available slots.",
                "where": f"groups.{gid}",
                "howToFix": "Reduce assigned sections for this group or open more timeslots.",
            })

    rt_dem = defaultdict(int)
    for sec in prob["sections"]:
        rt_dem[sec["req_rt"]] += sec["ppw"]
    for rt, dem in rt_dem.items():
        sup = len(prob["rooms_by_type"].get(rt, [])) * prob["total_avail_slots"]
        if dem > sup:
            diagnostics.append({
                "rule": "H2/H5",
                "why": f"Room type '{rt}' demand ({dem} periods) exceeds total room supply ({sup} periods).",
                "where": f"rooms ({rt})",
                "howToFix": f"Add at least {math.ceil((dem - sup) / max(1, prob['total_avail_slots']))} more '{rt}' room(s).",
            })

    return diagnostics


class ScheduleState:
    def __init__(self, prob):
        self.prob = prob
        self.num_days = prob["num_days"]
        self.assignment = [None] * len(prob["meetings"])

        self.t_occ = {tid: [0] * self.num_days for tid in prob["teachers"]}
        self.r_occ = {rid: [0] * self.num_days for rid in prob["rooms"]}
        self.g_occ = {gid: [0] * self.num_days for gid in prob["groups"]}
        self.s_occ = defaultdict(lambda: [0] * self.num_days)

        self.t_day_meetings = defaultdict(list)
        self.r_day_meetings = defaultdict(list)
        self.g_day_meetings = defaultdict(list)
        self.s_day_meetings = defaultdict(list)

    def can_place_slot(self, m, d_idx, mask):
        tid = m["teacher_id"]
        t_mask = self.t_occ[tid][d_idx]
        if t_mask & mask:
            return False
        if t_mask.bit_count() + m["length"] > self.prob["teachers"][tid]["max_day"]:
            return False
        for sib in m["sibling_indices"]:
            a = self.assignment[sib]
            if a is not None and a[0] == d_idx:
                return False
        for g in m["groups"]:
            if self.g_occ[g][d_idx] & mask:
                return False
        for st in m["students"]:
            if self.s_occ[st][d_idx] & mask:
                return False
        return True

    def find_free_room(self, m, d_idx, mask, prefer_best_fit=True):
        for rid in m["eligible_rooms"]:
            if (self.r_occ[rid][d_idx] & mask) == 0:
                return rid
        return None

    def place(self, idx, d_idx, sp, mask, rid):
        m = self.prob["meetings"][idx]
        self.assignment[idx] = (d_idx, sp, mask, rid)
        tid = m["teacher_id"]
        self.t_occ[tid][d_idx] |= mask
        self.r_occ[rid][d_idx] |= mask
        self.t_day_meetings[(tid, d_idx)].append(idx)
        self.r_day_meetings[(rid, d_idx)].append(idx)
        for g in m["groups"]:
            self.g_occ[g][d_idx] |= mask
            self.g_day_meetings[(g, d_idx)].append(idx)
        for st in m["students"]:
            self.s_occ[st][d_idx] |= mask
            self.s_day_meetings[(st, d_idx)].append(idx)

    def remove(self, idx):
        a = self.assignment[idx]
        if a is None:
            return None
        d_idx, sp, mask, rid = a
        m = self.prob["meetings"][idx]
        self.assignment[idx] = None
        tid = m["teacher_id"]
        self.t_occ[tid][d_idx] &= ~mask
        self.r_occ[rid][d_idx] &= ~mask
        self.t_day_meetings[(tid, d_idx)].remove(idx)
        self.r_day_meetings[(rid, d_idx)].remove(idx)
        for g in m["groups"]:
            self.g_occ[g][d_idx] &= ~mask
            self.g_day_meetings[(g, d_idx)].remove(idx)
        for st in m["students"]:
            self.s_occ[st][d_idx] &= ~mask
            self.s_day_meetings[(st, d_idx)].remove(idx)
        return a

    def conflicting_meetings(self, m, d_idx, mask, rid):
        conflicts = set()
        tid = m["teacher_id"]
        if self.t_occ[tid][d_idx] & mask:
            for other in self.t_day_meetings[(tid, d_idx)]:
                if self.assignment[other][2] & mask:
                    conflicts.add(other)
        cur_t_load = self.t_occ[tid][d_idx].bit_count()
        max_day = self.prob["teachers"][tid]["max_day"]
        if cur_t_load + m["length"] > max_day:
            rem = cur_t_load + m["length"] - max_day
            for other in self.t_day_meetings[(tid, d_idx)]:
                if other in conflicts:
                    rem -= self.prob["meetings"][other]["length"]
            if rem > 0:
                for other in self.t_day_meetings[(tid, d_idx)]:
                    if other not in conflicts:
                        conflicts.add(other)
                        rem -= self.prob["meetings"][other]["length"]
                        if rem <= 0:
                            break
        for sib in m["sibling_indices"]:
            a = self.assignment[sib]
            if a is not None and a[0] == d_idx:
                conflicts.add(sib)
        if self.r_occ[rid][d_idx] & mask:
            for other in self.r_day_meetings[(rid, d_idx)]:
                if self.assignment[other][2] & mask:
                    conflicts.add(other)
        for g in m["groups"]:
            if self.g_occ[g][d_idx] & mask:
                for other in self.g_day_meetings[(g, d_idx)]:
                    if self.assignment[other][2] & mask:
                        conflicts.add(other)
        for st in m["students"]:
            if self.s_occ[st][d_idx] & mask:
                for other in self.s_day_meetings[(st, d_idx)]:
                    if self.assignment[other][2] & mask:
                        conflicts.add(other)
        return conflicts

    @staticmethod
    def _mask_gaps(mask):
        if mask == 0:
            return 0
        cnt = mask.bit_count()
        hi = mask.bit_length() - 1
        lo = (mask & -mask).bit_length() - 1
        return (hi - lo + 1) - cnt

    def group_day_cost(self, gid, d_idx):
        mask = self.g_occ[gid][d_idx]
        if mask == 0:
            return 0
        gaps = self._mask_gaps(mask)
        cnt = mask.bit_count()
        over7 = 1 if cnt > 7 else 0
        return gaps * 10 + over7 * 25

    def teacher_cost(self, tid):
        loads = [m.bit_count() for m in self.t_occ[tid]]
        if sum(loads) == 0:
            return 0
        return (max(loads) - min(loads)) * 2

    def total_soft_cost(self):
        cost = 0
        for g in self.prob["groups"]:
            for d_idx in range(self.num_days):
                cost += self.group_day_cost(g, d_idx)
        for tid in self.prob["teachers"]:
            cost += self.teacher_cost(tid)
        return cost

    def local_cost_for_meeting(self, m):
        cost = self.teacher_cost(m["teacher_id"])
        for g in m["groups"]:
            for d_idx in range(self.num_days):
                cost += self.group_day_cost(g, d_idx)
        return cost

    def to_entries(self):
        out = []
        days = self.prob["days"]
        for idx, a in enumerate(self.assignment):
            if a is None:
                continue
            d_idx, sp, _, rid = a
            m = self.prob["meetings"][idx]
            out.append({
                "section_id": m["section_id"],
                "meeting_no": m["meeting_no"],
                "day": days[d_idx],
                "start_period": sp,
                "length": m["length"],
                "room_id": rid,
            })
        out.sort(key=lambda e: (e["section_id"], e["meeting_no"]))
        return out


def assign_rooms_exact_from_slots(prob, slot_choice):
    """
    Given slot_choice[m_idx] = (d_idx, sp, mask) satisfying Hall's room-capacity cuts,
    assign exact room_id for every meeting (each meeting keeps 1 room across all its periods).
    First tries greedy largest-student-first best-fit; if any cross-period interval conflict occurs,
    solves tiny per-(day, half-day, room_type) interval coloring via CP-SAT / backtracking.
    """
    meetings = prob["meetings"]
    state = ScheduleState(prob)

    # Group meetings by (req_rt, d_idx, half_idx) — each half-day has <=4 periods!
    buckets = defaultdict(list)
    for idx, (d_idx, sp, mask) in enumerate(slot_choice):
        half = 0 if sp <= 4 else 1
        buckets[(meetings[idx]["req_rt"], d_idx, half)].append((idx, sp, mask))

    for (rt, d_idx, _half), items in buckets.items():
        # Order: longest blocks & largest student counts first -> tightest rooms first
        items_sorted = sorted(
            items,
            key=lambda it: (-meetings[it[0]]["total_students"], -meetings[it[0]]["length"], it[1], it[0]),
        )
        room_list = prob["rooms_by_type"][rt]  # sorted by capacity asc

        # Fast greedy best-fit
        assigned = {}
        r_mask = {rm["id"]: 0 for rm in room_list}
        all_ok = True
        for idx, sp, mask in items_sorted:
            need = meetings[idx]["total_students"]
            picked = None
            for rm in room_list:
                if rm["capacity"] >= need and (r_mask[rm["id"]] & mask) == 0:
                    picked = rm["id"]
                    break
            if picked is None:
                all_ok = False
                break
            r_mask[picked] |= mask
            assigned[idx] = picked

        if not all_ok:
            # Exact mini-CP-SAT room assignment for this half-day bucket (<5ms)
            if not ensure_ortools():
                return None
            rm_model = cp_model.CpModel()
            y = {}
            for idx, sp, mask in items_sorted:
                need = meetings[idx]["total_students"]
                elig = [rm["id"] for rm in room_list if rm["capacity"] >= need]
                vars_i = []
                for rid in elig:
                    v = rm_model.NewBoolVar(f"y_{idx}_{rid}")
                    y[(idx, rid)] = v
                    vars_i.append(v)
                rm_model.AddExactlyOne(vars_i)
            for rid in [rm["id"] for rm in room_list]:
                for p in range(8):
                    bit = 1 << p
                    cov = [y[(idx, rid)] for idx, _, mask in items_sorted if (mask & bit) and (idx, rid) in y]
                    if len(cov) > 1:
                        rm_model.Add(sum(cov) <= 1)
            rm_solver = cp_model.CpSolver()
            rm_solver.parameters.num_search_workers = 1
            rm_solver.parameters.max_time_in_seconds = 1.0
            st = rm_solver.Solve(rm_model)
            if st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
                return None
            assigned = {}
            for (idx, rid), v in y.items():
                if rm_solver.Value(v) == 1:
                    assigned[idx] = rid

        for idx, sp, mask in items_sorted:
            state.place(idx, d_idx, sp, mask, assigned[idx])

    return state


def solve_greedy(prob, rng):
    state = ScheduleState(prob)
    order = list(range(len(prob["meetings"])))
    order.sort(key=lambda i: (prob["meetings"][i]["section_id"], prob["meetings"][i]["meeting_no"]))
    shift = rng.randrange(max(1, len(order)))
    order = order[shift:] + order[:shift]

    unplaced = []
    for idx in order:
        m = prob["meetings"][idx]
        placed = False
        slots = list(m["valid_slots"])
        rng.shuffle(slots)
        for d_idx, sp, mask in slots:
            if not state.can_place_slot(m, d_idx, mask):
                continue
            rid = state.find_free_room(m, d_idx, mask, prefer_best_fit=True)
            if rid is not None:
                state.place(idx, d_idx, sp, mask, rid)
                placed = True
                break
        if not placed:
            unplaced.append(idx)
    return state, unplaced


def solve_csp_feasible(prob, rng, deadline, prefer_compact=True):
    meetings = prob["meetings"]
    n = len(meetings)

    rt_scarcity = {}
    rt_dem = defaultdict(int)
    for m in meetings:
        rt_dem[m["req_rt"]] += m["length"]
    for rt, dem in rt_dem.items():
        sup = max(1, len(prob["rooms_by_type"].get(rt, [])) * prob["total_avail_slots"])
        rt_scarcity[rt] = dem / sup

    def base_priority(idx):
        m = meetings[idx]
        return (
            len(m["valid_slots"]) * max(1, len(m["eligible_rooms"])),
            -m["length"],
            -len(m["groups"]),
            -len(m["students"]),
            -rt_scarcity.get(m["req_rt"], 0.0),
            rng.random(),
        )

    best_state = None
    best_unplaced = n + 1
    attempt = 0

    while attempt == 0 or time.monotonic() < deadline:
        attempt += 1
        state = ScheduleState(prob)
        order = list(range(n))
        order.sort(key=base_priority)
        unplaced = []

        for idx in order:
            m = meetings[idx]
            best_choice = None
            best_score = None
            slots = list(m["valid_slots"])
            rng.shuffle(slots)

            for d_idx, sp, mask in slots:
                if not state.can_place_slot(m, d_idx, mask):
                    continue
                rid = state.find_free_room(m, d_idx, mask, prefer_best_fit=True)
                if rid is None:
                    continue
                if prefer_compact:
                    before_g = sum(state.group_day_cost(g, d_idx) for g in m["groups"])
                    t_load_d = state.t_occ[m["teacher_id"]][d_idx].bit_count()
                    after_g = 0
                    for g in m["groups"]:
                        nm = state.g_occ[g][d_idx] | mask
                        after_g += state._mask_gaps(nm) * 10 + (25 if nm.bit_count() > 7 else 0)
                    score = (after_g - before_g) + (t_load_d * 2) + rng.random() * 0.5
                else:
                    score = rng.random()
                if best_score is None or score < best_score:
                    best_score = score
                    best_choice = (d_idx, sp, mask, rid)

            if best_choice is not None:
                state.place(idx, *best_choice)
            else:
                unplaced.append(idx)

        if not unplaced:
            return state, []

        queue = list(unplaced)
        tabu_until = {}
        step_num = 0
        max_repair_steps = max(400, n * 6)
        while queue and step_num < max_repair_steps and time.monotonic() < deadline:
            step_num += 1
            idx = queue.pop(0)
            if state.assignment[idx] is not None:
                continue
            m = meetings[idx]

            direct = None
            slots = list(m["valid_slots"])
            rng.shuffle(slots)
            for d_idx, sp, mask in slots:
                if state.can_place_slot(m, d_idx, mask):
                    rid = state.find_free_room(m, d_idx, mask, prefer_best_fit=True)
                    if rid is not None:
                        direct = (d_idx, sp, mask, rid)
                        break
            if direct is not None:
                state.place(idx, *direct)
                continue

            best_evict = None
            best_evict_key = None
            sample_slots = slots if len(slots) <= 24 else rng.sample(slots, 24)
            for d_idx, sp, mask in sample_slots:
                for rid in m["eligible_rooms"][:4]:
                    conflicts = state.conflicting_meetings(m, d_idx, mask, rid)
                    if not conflicts:
                        best_evict = (d_idx, sp, mask, rid, conflicts)
                        best_evict_key = (0, 0, 0)
                        break
                    tabu_hits = sum(1 for c in conflicts if tabu_until.get(c, 0) > step_num)
                    key = (tabu_hits, len(conflicts), rng.random())
                    if best_evict_key is None or key < best_evict_key:
                        best_evict_key = key
                        best_evict = (d_idx, sp, mask, rid, conflicts)
                if best_evict_key and best_evict_key[0] == 0 and best_evict_key[1] == 0:
                    break

            if best_evict is not None:
                d_idx, sp, mask, rid, conflicts = best_evict
                for c in conflicts:
                    state.remove(c)
                    queue.append(c)
                state.place(idx, d_idx, sp, mask, rid)
                tabu_until[idx] = step_num + 5
            else:
                queue.append(idx)

        remaining = [i for i in range(n) if state.assignment[i] is None]
        if len(remaining) < best_unplaced:
            best_unplaced = len(remaining)
            best_state = state
        if not remaining:
            return state, []

    if best_state is None:
        return ScheduleState(prob), list(range(n))
    return best_state, [i for i in range(n) if best_state.assignment[i] is None]


def teacher_spread_lower_bounds(prob, max_states=4000):
    """
    Smallest (max - min) daily load each teacher could possibly have, from their own block lengths,
    distinct-day rule and availability only. Ignoring groups and rooms makes this a true lower bound,
    so 2 * sum(bounds) <= soft cost of every valid schedule (S1 and S3 are bounded by 0).
    """
    nd = prob["num_days"]
    meetings = prob["meetings"]
    by_teacher = defaultdict(list)
    for sec in prob["sections"]:
        by_teacher[sec["teacher_id"]].append(sec)

    bounds = {}
    for tid, secs in by_teacher.items():
        t = prob["teachers"][tid]
        cap = [
            min(t["max_day"], (prob["day_avail"][d] & ~t["unavail"][d]).bit_count())
            for d in range(nd)
        ]
        states = {(0,) * nd}
        for sec in secs:
            blocks = [
                (meetings[i]["length"], sorted({d for d, _, _ in meetings[i]["valid_slots"]}))
                for i in sec["meeting_indices"]
            ]
            # Each partial is (loads, days already used by this section)
            partial = {(loads, 0) for loads in states}
            for length, days in blocks:
                partial = {
                    (loads[:d] + (loads[d] + length,) + loads[d + 1:], used | (1 << d))
                    for loads, used in partial
                    for d in days
                    if not (used >> d) & 1 and loads[d] + length <= cap[d]
                }
            states = {loads for loads, _ in partial}
            if not states or len(states) > max_states:
                states = None
                break
        bounds[tid] = min(max(l) - min(l) for l in states) if states else 0
    return bounds


# Soft cost of one group-day for every 8-bit occupancy mask (S1 gaps x10 + S3 over-7 x25)
GROUP_DAY_COST = [
    ScheduleState._mask_gaps(m) * 10 + (25 if m.bit_count() > 7 else 0) for m in range(256)
]
POPCOUNT = [m.bit_count() for m in range(256)]


def anneal_soft_cost(state, rng, max_iters, deadline, lower_bound):
    """
    Simulated annealing over complete, violation-free schedules (H1-H12 hold after every move).
    Moves: relocate one meeting, or swap two meetings sharing a teacher or group.
    Occupancy lives in flat int bitmask lists indexed by resource * num_days + day, which keeps a
    move at ~2us in CPython. Returns (best_state, iterations_used).
    """
    prob = state.prob
    meetings = prob["meetings"]
    n = len(meetings)
    cost = state.total_soft_cost()
    if n == 0 or max_iters <= 0 or cost <= lower_bound:
        return state, 0

    nd = prob["num_days"]
    room_ids = list(prob["rooms"])
    t_base = {t: i * nd for i, t in enumerate(prob["teachers"])}
    g_base = {g: i * nd for i, g in enumerate(prob["groups"])}
    r_base = {r: i * nd for i, r in enumerate(room_ids)}
    s_base = {}
    for m in meetings:
        for st in m["students"]:
            s_base.setdefault(st, len(s_base) * nd)

    t_occ = [0] * (len(t_base) * nd)
    g_occ = [0] * (len(g_base) * nd)
    r_occ = [0] * (len(r_base) * nd)
    s_occ = [0] * (len(s_base) * nd)

    m_teacher = [t_base[m["teacher_id"]] for m in meetings]
    m_groups = [[g_base[g] for g in m["groups"]] for m in meetings]
    m_students = [[s_base[st] for st in m["students"]] for m in meetings]
    m_rooms = [[r_base[r] for r in m["eligible_rooms"]] for m in meetings]
    m_slots = [[(d, mask) for d, _, mask in m["valid_slots"]] for m in meetings]
    m_slot_set = [set(slots) for slots in m_slots]
    m_siblings = [m["sibling_indices"] for m in meetings]
    m_max_day = [prob["teachers"][m["teacher_id"]]["max_day"] for m in meetings]

    members = defaultdict(list)
    for i, m in enumerate(meetings):
        members[("t", m["teacher_id"])].append(i)
        for g in m["groups"]:
            members[("g", g)].append(i)
    m_peers = []
    for i, m in enumerate(meetings):
        peers = set(members[("t", m["teacher_id"])])
        for g in m["groups"]:
            peers.update(members[("g", g)])
        peers.discard(i)
        m_peers.append(sorted(peers))

    def toggle(i, d, mask, room):
        """Place or remove meeting i (XOR is its own inverse)."""
        t_occ[m_teacher[i] + d] ^= mask
        r_occ[room + d] ^= mask
        for g in m_groups[i]:
            g_occ[g + d] ^= mask
        for st in m_students[i]:
            s_occ[st + d] ^= mask

    def find_room(i, d, mask):
        """Free room for unplaced meeting i at this slot, or -1 if any hard constraint fails."""
        cur = t_occ[m_teacher[i] + d]
        if cur & mask or POPCOUNT[cur | mask] > m_max_day[i]:
            return -1
        for g in m_groups[i]:
            if g_occ[g + d] & mask:
                return -1
        for j in m_siblings[i]:
            if assign[j] is not None and assign[j][0] == d:
                return -1
        for st in m_students[i]:
            if s_occ[st + d] & mask:
                return -1
        for room in m_rooms[i]:
            if not r_occ[room + d] & mask:
                return room
        return -1

    def spread_cost(tb):
        loads = [POPCOUNT[v] for v in t_occ[tb:tb + nd]]
        return 2 * (max(loads) - min(loads))

    assign = [None] * n
    for i, (d, _, mask, rid) in enumerate(state.assignment):
        assign[i] = (d, mask, r_base[rid])
        toggle(i, d, mask, r_base[rid])

    best_cost = cost
    best_assign = assign[:]
    rnd = rng.random
    exp = math.exp
    temp = SA_T_START
    t_ratio = SA_T_END / SA_T_START
    cooling = t_ratio ** (1.0 / max_iters)
    iters = 0
    start = time.monotonic()
    window = max(1e-3, deadline - start)

    while iters < max_iters:
        iters += 1
        if not iters & 1023:
            elapsed = (time.monotonic() - start) / window
            if elapsed >= 1.0:
                break
            if elapsed > 0.25 and elapsed > iters / max_iters:
                # Host is slower than assumed: cool by the clock so the run still ends cold. Not
                # before 25%, because a throttled container stalls in bursts and a single early
                # stall must not change the result.
                temp = min(temp, SA_T_START * t_ratio ** elapsed)
        temp *= cooling
        i = int(rnd() * n)
        d0, k0, r0 = assign[i]

        if rnd() >= SA_SWAP_PROB:
            # --- Relocate meeting i. Inlined and ordered cheapest-check-first: this is the hot path.
            slots = m_slots[i]
            d, k = slots[int(rnd() * len(slots))]
            same_day = d == d0
            if same_day and k == k0:
                continue
            keep = ~k0 if same_day else -1  # ignore meeting i's own bits
            tb = m_teacher[i]
            cur = t_occ[tb + d]
            if cur & keep & k:
                continue
            if not same_day and POPCOUNT[cur | k] > m_max_day[i]:
                continue
            groups = m_groups[i]
            blocked = False
            for g in groups:
                if g_occ[g + d] & keep & k:
                    blocked = True
                    break
            if blocked:
                continue
            for j in m_siblings[i]:
                if assign[j][0] == d:
                    blocked = True
                    break
            if blocked:
                continue
            for st in m_students[i]:
                if s_occ[st + d] & keep & k:
                    blocked = True
                    break
            if blocked:
                continue

            delta = 0
            if same_day:
                for g in groups:
                    old = g_occ[g + d]
                    delta += GROUP_DAY_COST[(old ^ k0) | k] - GROUP_DAY_COST[old]
            else:
                for g in groups:
                    src = g_occ[g + d0]
                    dst = g_occ[g + d]
                    delta += (GROUP_DAY_COST[src ^ k0] - GROUP_DAY_COST[src]
                              + GROUP_DAY_COST[dst | k] - GROUP_DAY_COST[dst])
                loads = [POPCOUNT[v] for v in t_occ[tb:tb + nd]]
                old_spread = max(loads) - min(loads)
                length = POPCOUNT[k]
                loads[d0] -= length
                loads[d] += length
                delta += 2 * (max(loads) - min(loads) - old_spread)
            if delta > 0 and rnd() >= exp(-delta / temp):
                continue

            room = -1
            for r in m_rooms[i]:
                if not r_occ[r + d] & (keep if r == r0 else -1) & k:
                    room = r
                    break
            if room < 0:
                continue
            toggle(i, d0, k0, r0)
            toggle(i, d, k, room)
            assign[i] = (d, k, room)
        else:
            # --- Swap meetings i and j
            peers = m_peers[i]
            if not peers:
                continue
            j = peers[int(rnd() * len(peers))]
            d1, k1, r1 = assign[j]
            if d0 == d1 and k0 == k1:
                continue
            len_i, len_j = POPCOUNT[k0], POPCOUNT[k1]
            lo_i, lo_j = k0 & -k0, k1 & -k1
            block_i, block_j = (1 << len_i) - 1, (1 << len_j) - 1
            new_i, new_j = (d1, block_i * lo_j), (d0, block_j * lo_i)
            if d0 == d1 and new_i[1] & new_j[1]:
                # Same day, different lengths: reorder the two blocks inside their joint span
                if lo_i < lo_j:
                    new_i = (d0, block_i * (lo_i << len_j))
                else:
                    new_j = (d0, block_j * (lo_j << len_i))
            if new_i not in m_slot_set[i] or new_j not in m_slot_set[j]:
                continue

            touched_g = {*m_groups[i], *m_groups[j]}
            touched_t = {m_teacher[i], m_teacher[j]}
            touched_d = {d0, d1}
            before = sum(GROUP_DAY_COST[g_occ[g + d]] for g in touched_g for d in touched_d)
            before += sum(spread_cost(tb) for tb in touched_t)

            toggle(i, d0, k0, r0)
            toggle(j, d1, k1, r1)
            assign[i] = assign[j] = None
            accepted = False
            room_i = find_room(i, *new_i)
            if room_i >= 0:
                toggle(i, *new_i, room_i)
                assign[i] = (*new_i, room_i)
                room_j = find_room(j, *new_j)
                if room_j >= 0:
                    toggle(j, *new_j, room_j)
                    delta = sum(GROUP_DAY_COST[g_occ[g + d]] for g in touched_g for d in touched_d)
                    delta += sum(spread_cost(tb) for tb in touched_t) - before
                    accepted = delta <= 0 or rnd() < exp(-delta / temp)
                    if accepted:
                        assign[j] = (*new_j, room_j)
                    else:
                        toggle(j, *new_j, room_j)
                if not accepted:
                    toggle(i, *new_i, room_i)
            if not accepted:
                toggle(i, d0, k0, r0)
                toggle(j, d1, k1, r1)
                assign[i] = (d0, k0, r0)
                assign[j] = (d1, k1, r1)
                continue

        cost += delta
        if cost < best_cost:
            best_cost = cost
            best_assign = assign[:]
            if best_cost <= lower_bound:
                break

    best = ScheduleState(prob)
    for i, (d, mask, room) in enumerate(best_assign):
        best.place(i, d, (mask & -mask).bit_length(), mask, room_ids[room // nd])
    return best, iters


def _stop_at_bound(lower_bound):
    """Solution callback that ends the search once the proven lower bound is reached."""
    class StopAtBound(cp_model.CpSolverSolutionCallback):
        def on_solution_callback(self):
            if self.ObjectiveValue() <= lower_bound:
                self.StopSearch()

    return StopAtBound()


def solve_with_ortools_cpsat(prob, seed, deadline, warm_state=None, optimize_soft=True,
                             det_time_limit=None, spread_lb=None):
    """
    Google OR-Tools CP-SAT model (H1-H12, plus the exact S1/S2/S3 objective when optimize_soft).
    Single worker + max_deterministic_time keeps runs reproducible. When warm_state is given, every
    variable is hinted (not only the decisions), so CP-SAT starts from that schedule immediately
    instead of having to rediscover the auxiliary values.
    """
    if not ensure_ortools():
        return None, {"cpSatStatus": "UNAVAILABLE", "error": "ortools not installed"}

    t0 = time.monotonic()
    model = cp_model.CpModel()
    meetings = prob["meetings"]
    num_days = prob["num_days"]
    spread_lb = spread_lb or {}
    hinted = warm_state is not None

    def hint(var, value):
        if hinted:
            model.AddHint(var, int(value))

    # 1. Decision variables: x[m_idx][k] = 1 iff meeting m uses valid_slots[k]
    x = []
    for idx, m in enumerate(meetings):
        row = [model.NewBoolVar("") for _ in m["valid_slots"]]
        x.append(row)
        # H12 + H7/H8/H9 (valid_slots already respects H7/H8/H9)
        model.AddExactlyOne(row)
        if hinted:
            a = warm_state.assignment[idx]
            for v, (d_idx, sp, _) in zip(row, m["valid_slots"]):
                hint(v, d_idx == a[0] and sp == a[1])

    # 2. Index variables by resource/day/period for O(1) constraint assembly
    teacher_dp = defaultdict(list)         # (tid, d_idx, p) -> [x]
    teacher_day_terms = defaultdict(list)  # (tid, d_idx) -> [(length, x)]
    group_dp = defaultdict(list)           # (gid, d_idx, p) -> [x]
    student_dp = defaultdict(list)         # (stid, d_idx, p) -> [x]
    room_rt_dp = defaultdict(list)         # (rt, d_idx, p) -> [(total_students, x)]
    sec_day_vars = defaultdict(list)       # (sec_id, d_idx) -> [x]

    for idx, m in enumerate(meetings):
        tid = m["teacher_id"]
        length = m["length"]
        for v, (d_idx, sp, _) in zip(x[idx], m["valid_slots"]):
            teacher_day_terms[(tid, d_idx)].append((length, v))
            if m["sibling_indices"]:
                sec_day_vars[(m["section_id"], d_idx)].append(v)
            for p in range(sp, sp + length):
                teacher_dp[(tid, d_idx, p)].append(v)
                for g in m["groups"]:
                    group_dp[(g, d_idx, p)].append(v)
                for st in m["students"]:
                    student_dp[(st, d_idx, p)].append(v)
                room_rt_dp[(m["req_rt"], d_idx, p)].append((m["total_students"], v))

    # H1 teacher, H3 group, H4 extra-enrolled student, H10 distinct days
    for index in (teacher_dp, group_dp, student_dp, sec_day_vars):
        for vars_list in index.values():
            if len(vars_list) > 1:
                model.AddAtMostOne(vars_list)

    # H11: teacher max_periods_per_day (max_week is fixed by the data and checked in precheck)
    teacher_day_load = {}
    for (tid, d_idx), terms in teacher_day_terms.items():
        max_day = prob["teachers"][tid]["max_day"]
        load_expr = sum(w * v for w, v in terms)
        if optimize_soft:
            lv = model.NewIntVar(0, max_day, "")
            model.Add(lv == load_expr)
            teacher_day_load[(tid, d_idx)] = lv
            if hinted:
                hint(lv, warm_state.t_occ[tid][d_idx].bit_count())
        else:
            model.Add(load_expr <= max_day)

    # H2 + H5 + H6: Hall-condition room capacity cuts per (room_type, day, period)
    for (rt, d_idx, p), items in room_rt_dp.items():
        rt_rooms = prob["rooms_by_type"].get(rt, [])
        total_rooms = len(rt_rooms)
        if len(items) > total_rooms:
            model.Add(sum(v for _, v in items) <= total_rooms)
        # Capacity-tier cuts: for every distinct section demand threshold > smallest room
        min_cap = rt_rooms[0]["capacity"] if rt_rooms else 0
        for thr in sorted({stu for stu, _ in items if stu > min_cap}):
            avail_big = sum(1 for rm in rt_rooms if rm["capacity"] >= thr)
            heavy = [v for stu, v in items if stu >= thr]
            if len(heavy) > avail_big:
                model.Add(sum(heavy) <= avail_big)

    # 3. Exact soft objective (S1 gaps x10 + S2 teacher spread x2 + S3 over7 x25)
    if optimize_soft:
        obj_terms = []
        for g in prob["groups"]:
            for d_idx in range(num_days):
                mask = warm_state.g_occ[g][d_idx] if hinted else 0
                occ = {}
                for p in range(1, 9):
                    vs = group_dp.get((g, d_idx, p))
                    if vs:
                        occ[p] = model.NewBoolVar("")
                        model.AddExactlyOne(vs + [occ[p].Not()])
                        hint(occ[p], mask >> (p - 1) & 1)
                if not occ:
                    continue

                # S3: all 8 periods occupied
                if len(occ) == 8:
                    over7 = model.NewBoolVar("")
                    model.AddBoolOr([o.Not() for o in occ.values()] + [over7])
                    hint(over7, mask == 0xFF)
                    obj_terms.append(25 * over7)

                # S1: period p is an idle gap if it is free with a class both before and after it.
                # Pure clauses over monotone chains, which a single worker propagates well.
                before, after = {}, {}
                for p in range(2, 8):
                    before[p] = model.NewBoolVar("")
                    hint(before[p], mask & ((1 << (p - 1)) - 1) != 0)
                    after[p] = model.NewBoolVar("")
                    hint(after[p], mask >> p != 0)
                for p in range(2, 8):
                    if p - 1 in occ:
                        model.AddImplication(occ[p - 1], before[p])
                    if p > 2:
                        model.AddImplication(before[p - 1], before[p])
                    if p + 1 in occ:
                        model.AddImplication(occ[p + 1], after[p])
                    if p < 7:
                        model.AddImplication(after[p + 1], after[p])
                    idle = model.NewBoolVar("")
                    clause = [before[p].Not(), after[p].Not(), idle]
                    if p in occ:
                        clause.append(occ[p])
                    model.AddBoolOr(clause)
                    hint(idle, mask & ((1 << (p - 1)) - 1) and mask >> p and not mask >> (p - 1) & 1)
                    obj_terms.append(10 * idle)

        # S2: teacher daily spread, tightened with the proven per-teacher lower bound
        for tid in sorted({m["teacher_id"] for m in meetings}):
            max_day = prob["teachers"][tid]["max_day"]
            loads = [teacher_day_load.get((tid, d_idx), 0) for d_idx in range(num_days)]
            t_max = model.NewIntVar(0, max_day, "")
            t_min = model.NewIntVar(0, max_day, "")
            for lv in loads:
                model.Add(t_max >= lv)
                model.Add(t_min <= lv)
            model.Add(t_max - t_min >= spread_lb.get(tid, 0))
            if hinted:
                vals = [occ_mask.bit_count() for occ_mask in warm_state.t_occ[tid]]
                hint(t_max, max(vals))
                hint(t_min, min(vals))
            obj_terms.append(2 * (t_max - t_min))

        if obj_terms:
            model.Minimize(sum(obj_terms))

    # 4. Single-worker, reproducible search
    solver = cp_model.CpSolver()
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = int(seed)
    solver.parameters.max_time_in_seconds = max(0.5, deadline - time.monotonic())
    solver.parameters.linearization_level = 0
    if det_time_limit is not None:
        solver.parameters.max_deterministic_time = float(det_time_limit)
    if not optimize_soft:
        solver.parameters.cp_model_probing_level = 0
        solver.parameters.symmetry_level = 0
    elif hinted:
        # One worker never leaves the hinted schedule with the default tree search. Large
        # neighbourhood search re-optimises small parts of it and does find improvements.
        solver.parameters.interleave_search = True
        solver.parameters.use_lns_only = True

    status_code = solver.Solve(model, _stop_at_bound(2 * sum(spread_lb.values())) if optimize_soft else None)
    solved = status_code in (cp_model.OPTIMAL, cp_model.FEASIBLE)
    meta = {
        "cpSatStatus": solver.StatusName(status_code),
        "ortoolsVersion": ORTOOLS_VERSION,
        "elapsedMs": round((time.monotonic() - t0) * 1000, 1),
        "objectiveValue": solver.ObjectiveValue() if solved and optimize_soft else None,
        "bestBound": solver.BestObjectiveBound() if solved and optimize_soft else None,
        "numConflicts": solver.NumConflicts(),
        "numBranches": solver.NumBranches(),
    }
    if not solved:
        return None, meta

    slot_choice = []
    for row, m in zip(x, meetings):
        slot_choice.append(next(slot for v, slot in zip(row, m["valid_slots"]) if solver.BooleanValue(v)))
    return assign_rooms_exact_from_slots(prob, slot_choice), meta


def main():
    t0 = time.monotonic()
    raw_in = sys.stdin.read()
    payload = json.loads(raw_in)

    tables = payload.get("tables", {})
    opts = payload.get("options", {})
    strategy = str(opts.get("strategy", "agentic")).strip().lower()
    seed = int(opts.get("seed", 42))
    time_limit = max(0.5, min(120.0, float(opts.get("timeLimitSec", 10.0))))

    rng = random.Random(seed)
    agent_trace = []

    emit_progress("init", 5, f"Building scheduling model (strategy={strategy}, seed={seed}, ortools={ORTOOLS_VERSION})")
    prob = build_problem(tables)

    # Stage 1: Feasibility Precheck Agent
    t_pre = time.monotonic()
    diagnostics = feasibility_precheck(prob)
    pre_ms = round((time.monotonic() - t_pre) * 1000, 1)
    agent_trace.append({
        "agent": "FeasibilityPrecheckAgent",
        "status": "failed" if diagnostics else "passed",
        "durationMs": pre_ms,
        "details": f"{len(prob['meetings'])} meetings, {len(prob['rooms'])} rooms, {len(diagnostics)} blocking issue(s)",
    })

    if diagnostics:
        emit_progress("done", 100, f"Infeasible: {len(diagnostics)} blocking constraint(s)")
        sys.stdout.write(json.dumps({
            "status": "INFEASIBLE",
            "strategy": strategy,
            "seed": seed,
            "ortoolsVersion": ORTOOLS_VERSION,
            "solveTimeMs": round((time.monotonic() - t0) * 1000, 1),
            "entries": [],
            "agentTrace": agent_trace,
            "diagnostics": diagnostics,
        }, ensure_ascii=False))
        return

    deadline = t0 + time_limit

    # Strategy: greedy (Baseline)
    if strategy == "greedy":
        emit_progress("greedy", 45, "Running chronological greedy baseline")
        t_g = time.monotonic()
        state, unplaced = solve_greedy(prob, rng)
        g_ms = round((time.monotonic() - t_g) * 1000, 1)
        agent_trace.append({
            "agent": "GreedyBaselineAgent",
            "status": "feasible" if not unplaced else "partial",
            "durationMs": g_ms,
            "details": f"Placed {len(prob['meetings']) - len(unplaced)}/{len(prob['meetings'])} meetings; softCost={state.total_soft_cost()}",
        })
        status = "FEASIBLE" if not unplaced else "PARTIAL"
        emit_progress("done", 100, f"Greedy baseline finished ({status})")
        sys.stdout.write(json.dumps({
            "status": status,
            "strategy": strategy,
            "seed": seed,
            "ortoolsVersion": ORTOOLS_VERSION,
            "solveTimeMs": round((time.monotonic() - t0) * 1000, 1),
            "entries": state.to_entries(),
            "unplacedCount": len(unplaced),
            "agentTrace": agent_trace,
            "diagnostics": [{
                "rule": "H12",
                "why": f"Greedy baseline could not place {len(unplaced)} meeting(s) without backtracking.",
                "where": "greedy",
                "howToFix": "Use strategy='agentic' (Agentic CP-SAT) for guaranteed 0-violation solving.",
            }] if unplaced else [],
        }, ensure_ascii=False))
        return

    # Strategy: csp (Pure Bitmask CSP feasibility without CP-SAT / soft polish)
    if strategy == "csp":
        emit_progress("csp", 40, "Solving hard constraints H1-H12 via pure Bitmask CSP")
        t_csp = time.monotonic()
        state, unplaced = solve_csp_feasible(prob, rng, deadline, prefer_compact=False)
        csp_ms = round((time.monotonic() - t_csp) * 1000, 1)
        agent_trace.append({
            "agent": "BitmaskCSPAgent",
            "status": "feasible" if not unplaced else "unknown",
            "durationMs": csp_ms,
            "details": f"Placed {len(prob['meetings']) - len(unplaced)}/{len(prob['meetings'])} meetings; softCost={state.total_soft_cost()}",
        })
        status = "FEASIBLE" if not unplaced else "UNKNOWN"
        emit_progress("done", 100, f"Pure CSP finished ({status})")
        sys.stdout.write(json.dumps({
            "status": status,
            "strategy": strategy,
            "seed": seed,
            "ortoolsVersion": ORTOOLS_VERSION,
            "solveTimeMs": round((time.monotonic() - t0) * 1000, 1),
            "entries": state.to_entries(),
            "unplacedCount": len(unplaced),
            "agentTrace": agent_trace,
            "diagnostics": [],
        }, ensure_ascii=False))
        return

    # Strategy: cpsat (Pure Google OR-Tools CP-SAT feasibility, no warm-start, no soft objective)
    if strategy == "cpsat":
        ensure_ortools()
        emit_progress("cpsat", 40, f"Running pure OR-Tools CP-SAT v{ORTOOLS_VERSION} (feasibility)")
        state, meta = solve_with_ortools_cpsat(prob, seed, deadline, optimize_soft=False)
        agent_trace.append({
            "agent": "PureCPSATAgent",
            "status": str(meta.get("cpSatStatus", "UNKNOWN")).lower(),
            "durationMs": meta.get("elapsedMs", 0),
            "details": f"OR-Tools CP-SAT {ORTOOLS_VERSION} ({meta.get('cpSatStatus')}), conflicts={meta.get('numConflicts')}, softCost={state.total_soft_cost() if state else None}",
        })
        status = meta.get("cpSatStatus", "UNKNOWN") if state is not None else "UNKNOWN"
        emit_progress("done", 100, f"Pure CP-SAT finished ({status})")
        sys.stdout.write(json.dumps({
            "status": status,
            "strategy": strategy,
            "seed": seed,
            "ortoolsVersion": ORTOOLS_VERSION,
            "solveTimeMs": round((time.monotonic() - t0) * 1000, 1),
            "entries": state.to_entries() if state else [],
            "unplacedCount": 0 if state else len(prob["meetings"]),
            "agentTrace": agent_trace,
            "diagnostics": [],
        }, ensure_ascii=False))
        return

    # =========================================================================
    # Default Strategy: agentic (Hybrid Agentic CP-SAT). See the module docstring for the stages.
    # =========================================================================
    quota = detect_cpu_quota()
    cpu_budget = quota * time_limit
    can_afford_fallback = cpu_budget * 0.5 >= CPSAT_MIN_FALLBACK_CPU_SEC

    def finish(status, state, diagnostics=()):
        sys.stdout.write(json.dumps({
            "status": status,
            "strategy": strategy,
            "seed": seed,
            "ortoolsVersion": ORTOOLS_VERSION,
            "solveTimeMs": round((time.monotonic() - t0) * 1000, 1),
            "entries": state.to_entries() if state else [],
            "unplacedCount": 0 if state else len(prob["meetings"]),
            "agentTrace": agent_trace,
            "diagnostics": list(diagnostics),
        }, ensure_ascii=False))

    # Stage 2: 0-violation starting schedule. Normally takes milliseconds; the deadline only matters
    # for very tight datasets, where CP-SAT takes over if the budget allows it.
    emit_progress("warmstart", 20, "Stage 2: Building a 0-violation schedule via Bitmask CSP")
    t_stage = time.monotonic()
    csp_limit = min(2.0 / quota, time_limit * 0.5) if can_afford_fallback else time_limit * 0.9
    state, unplaced = solve_csp_feasible(prob, rng, t0 + csp_limit, prefer_compact=True)
    if unplaced:
        state = None
    agent_trace.append({
        "agent": "WarmStartHintAgent",
        "status": "feasible" if state else "incomplete",
        "durationMs": round((time.monotonic() - t_stage) * 1000, 1),
        "details": (
            f"Generated 0-violation schedule (softCost={state.total_soft_cost()})" if state
            else f"{len(unplaced)} meeting(s) could not be placed"
        ),
    })

    if state is None and can_afford_fallback:
        ensure_ortools()
        emit_progress("cpsat_feasibility", 40, f"Stage 2b: OR-Tools CP-SAT v{ORTOOLS_VERSION} feasibility search")
        state, meta = solve_with_ortools_cpsat(prob, seed, deadline, optimize_soft=False)
        cp_status = meta["cpSatStatus"]
        agent_trace.append({
            "agent": "CPSATFeasibilityAgent",
            "status": cp_status.lower(),
            "durationMs": meta.get("elapsedMs", 0),
            "details": f"OR-Tools CP-SAT {ORTOOLS_VERSION} ({cp_status}), conflicts={meta.get('numConflicts')}",
        })
        if cp_status == "INFEASIBLE":
            emit_progress("done", 100, "CP-SAT proved that no valid schedule exists")
            finish("INFEASIBLE", None, [{
                "rule": "H1-H12",
                "why": "CP-SAT proved that the hard constraints cannot all be satisfied together.",
                "where": "dataset",
                "howToFix": "Relax teacher_unavailability, add rooms or timeslots, or reassign sections.",
            }])
            return

    if state is None:
        emit_progress("done", 100, "Solver did not find a feasible solution within time limit")
        finish("UNKNOWN", None, [{
            "rule": "H12",
            "why": f"No complete schedule found within {time_limit}s at {quota:g} vCPU.",
            "where": "solver",
            "howToFix": "Increase timeLimitSec or relax tight teacher/room constraints.",
        }])
        return

    # Stage 3: simulated annealing, sized from the CPU budget rather than from the clock
    spread_lb = teacher_spread_lower_bounds(prob)
    lower_bound = 2 * sum(spread_lb.values())
    start_cost = state.total_soft_cost()
    max_iters = int(min(
        max(SA_MIN_ITERS, SA_ITERS_PER_CPU_SEC * SA_BUDGET_SHARE * cpu_budget),
        SA_MAX_ITERS_PER_MEETING * len(prob["meetings"]),
    ))
    emit_progress("anneal", 45, f"Stage 3: Annealing S1/S2/S3 (up to {max_iters} moves, {quota:g} vCPU)")
    t_stage = time.monotonic()
    state, iters = anneal_soft_cost(state, rng, max_iters, t0 + time_limit * 0.9, lower_bound)
    cost = state.total_soft_cost()
    agent_trace.append({
        "agent": "AnnealingOptimizerAgent",
        "status": "optimal" if cost <= lower_bound else "feasible",
        "durationMs": round((time.monotonic() - t_stage) * 1000, 1),
        "details": f"softCost {start_cost} -> {cost} (proven lower bound={lower_bound}, moves={iters}/{max_iters})",
    })

    # Stage 4: CP-SAT large neighbourhood search from the annealed schedule
    cpu_left = cpu_budget - iters / SA_ITERS_PER_CPU_SEC
    cpu_per_det = CPSAT_CPU_SEC_PER_DET_MEETING * len(prob["meetings"])
    det_limit = min(CPSAT_MAX_DET, CPSAT_BUDGET_SHARE * (cpu_left - CPSAT_FIXED_CPU_SEC) / cpu_per_det)
    skip_reason = None
    if cost <= lower_bound:
        skip_reason = "schedule already proven optimal"
    elif det_limit < CPSAT_MIN_DET:
        cpu_needed = CPSAT_FIXED_CPU_SEC + CPSAT_MIN_DET * cpu_per_det / CPSAT_BUDGET_SHARE
        skip_reason = f"{cpu_left:.1f} CPU-seconds left at {quota:g} vCPU, needs about {cpu_needed:.1f}"
    elif not ensure_ortools():
        skip_reason = "ortools not installed"

    if skip_reason:
        agent_trace.append({
            "agent": "CPSATOptimizerAgent",
            "status": "skipped",
            "durationMs": 0,
            "details": f"Skipped: {skip_reason}",
        })
    else:
        emit_progress("cpsat_optimize", 70, f"Stage 4: OR-Tools CP-SAT v{ORTOOLS_VERSION} neighbourhood search")
        cp_state, meta = solve_with_ortools_cpsat(
            prob,
            seed,
            deadline,
            warm_state=state,
            det_time_limit=det_limit,
            spread_lb=spread_lb,
        )
        cp_cost = cp_state.total_soft_cost() if cp_state else None
        agent_trace.append({
            "agent": "CPSATOptimizerAgent",
            "status": "optimal" if cp_cost is not None and cp_cost <= lower_bound else meta["cpSatStatus"].lower(),
            "durationMs": meta.get("elapsedMs", 0),
            "details": f"OR-Tools CP-SAT {ORTOOLS_VERSION}, softCost {cost} -> {cp_cost} (proven lower bound={lower_bound})",
        })
        if cp_cost is not None and cp_cost < cost:
            state, cost = cp_state, cp_cost

    status = "OPTIMAL" if cost <= lower_bound else "FEASIBLE"
    emit_progress("done", 100, f"Agentic CP-SAT finished ({status}, 0 hard violations)")
    finish(status, state)


if __name__ == "__main__":
    main()
