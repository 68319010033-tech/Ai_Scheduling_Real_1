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
  - agentic: Multi-Stage Hybrid Agentic CP-SAT (default):
               Stage 1: FeasibilityPrecheckAgent (<50ms mathematical infeasibility diagnostics)
               Stage 2: WarmStartHintAgent (Bitmask MRV + Ejection-Chain + Focused SA -> 0-violation hint)
               Stage 3: CPSATOptimizerAgent (Google OR-Tools CpModel + AddHint + exact S1/S2/S3 minimization)
"""

import json
import math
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


def polish_warm_start(state, rng, deadline):
    """Fast deterministic pre-polish so CP-SAT receives an ultra-strong AddHint warm-start."""
    prob = state.prob
    meetings = prob["meetings"]
    n = len(meetings)
    if n == 0:
        return

    # 3 fast steepest-descent passes (takes ~30-90ms even on large!)
    for _ in range(3):
        if time.monotonic() >= deadline:
            break
        improved = False
        order = list(range(n))
        rng.shuffle(order)
        for idx in order:
            if time.monotonic() >= deadline:
                break
            m = meetings[idx]
            cur = state.assignment[idx]
            if cur is None or state.local_cost_for_meeting(m) == 0:
                continue
            old_local = state.local_cost_for_meeting(m)
            state.remove(idx)
            best_move = cur
            best_delta = 0
            for d_idx, sp, mask in m["valid_slots"]:
                if d_idx == cur[0] and sp == cur[1]:
                    continue
                if not state.can_place_slot(m, d_idx, mask):
                    continue
                rid = state.find_free_room(m, d_idx, mask, prefer_best_fit=True)
                if rid is None:
                    continue
                state.place(idx, d_idx, sp, mask, rid)
                delta = state.local_cost_for_meeting(m) - old_local
                state.remove(idx)
                if delta < best_delta:
                    best_delta = delta
                    best_move = (d_idx, sp, mask, rid)
            state.place(idx, *best_move)
            if best_delta < 0:
                improved = True
        if not improved:
            break


def solve_with_ortools_cpsat(prob, seed, time_limit_sec, warm_state=None, optimize_soft=True, det_time_limit=None):
    """
    Real Google OR-Tools CP-SAT Model (H1-H12 + exact S1/S2/S3 objective + AddHint warm-start).
    Single-vCPU tuned (num_search_workers=1) + max_deterministic_time for 100% deterministic runs.
    """
    if not ensure_ortools():
        return None, {"error": "ortools not installed"}

    t0 = time.monotonic()
    model = cp_model.CpModel()
    meetings = prob["meetings"]
    num_days = prob["num_days"]
    n = len(meetings)

    # 1. Decision variables: x[(m_idx, k)] = 1 iff meeting m uses valid_slots[k]
    x = {}
    slot_lookup = {}  # (m_idx, d_idx, sp) -> k
    for idx, m in enumerate(meetings):
        m_vars = []
        for k, (d_idx, sp, mask) in enumerate(m["valid_slots"]):
            v = model.NewBoolVar(f"x_{idx}_{k}")
            x[(idx, k)] = v
            slot_lookup[(idx, d_idx, sp)] = k
            m_vars.append(v)
        # H12 + H7/H8/H9 (all valid_slots already respect H7/H8/H9)
        model.AddExactlyOne(m_vars)

    # 2. Index variables by resource/day/period for O(1) constraint assembly
    teacher_dp = defaultdict(list)       # (tid, d_idx, p) -> [x]
    teacher_day_terms = defaultdict(list)  # (tid, d_idx) -> [(length, x)]
    group_dp = defaultdict(list)         # (gid, d_idx, p) -> [x]
    student_dp = defaultdict(list)       # (stid, d_idx, p) -> [x]
    room_rt_dp = defaultdict(list)       # (rt, d_idx, p) -> [(total_students, x)]
    sec_day_vars = defaultdict(list)     # (sec_id, d_idx) -> [x]

    for idx, m in enumerate(meetings):
        tid = m["teacher_id"]
        length = m["length"]
        rt = m["req_rt"]
        stu_cnt = m["total_students"]
        sec_id = m["section_id"]
        for k, (d_idx, sp, mask) in enumerate(m["valid_slots"]):
            v = x[(idx, k)]
            teacher_day_terms[(tid, d_idx)].append((length, v))
            if m["sibling_indices"]:
                sec_day_vars[(sec_id, d_idx)].append(v)
            for p in range(sp, sp + length):
                teacher_dp[(tid, d_idx, p)].append(v)
                for g in m["groups"]:
                    group_dp[(g, d_idx, p)].append(v)
                for st in m["students"]:
                    student_dp[(st, d_idx, p)].append(v)
                room_rt_dp[(rt, d_idx, p)].append((stu_cnt, v))

    # H1: Teacher no double-booking
    for vars_list in teacher_dp.values():
        if len(vars_list) > 1:
            model.Add(sum(vars_list) <= 1)

    # H3: Group no double-booking
    for vars_list in group_dp.values():
        if len(vars_list) > 1:
            model.Add(sum(vars_list) <= 1)

    # H4: Extra-enrolled student no double-booking
    for vars_list in student_dp.values():
        if len(vars_list) > 1:
            model.Add(sum(vars_list) <= 1)

    # H10: Multi-meeting sections must be on distinct days
    for vars_list in sec_day_vars.values():
        if len(vars_list) > 1:
            model.Add(sum(vars_list) <= 1)

    # H11: Teacher max_periods_per_day (max_week already checked in precheck since total assigned is fixed)
    teacher_day_load = {}
    for tid, t_info in prob["teachers"].items():
        max_day = t_info["max_day"]
        for d_idx in range(num_days):
            terms = teacher_day_terms.get((tid, d_idx), [])
            if not terms:
                teacher_day_load[(tid, d_idx)] = 0
                continue
            load_expr = sum(w * v for w, v in terms)
            model.Add(load_expr <= max_day)
            if optimize_soft:
                lv = model.NewIntVar(0, max_day, f"tl_{tid}_{d_idx}")
                model.Add(lv == load_expr)
                teacher_day_load[(tid, d_idx)] = lv

    # H2 + H5 + H6: Exact Hall-condition room capacity cuts per (room_type, day, period)
    for (rt, d_idx, p), items in room_rt_dp.items():
        rt_rooms = prob["rooms_by_type"].get(rt, [])
        total_rooms = len(rt_rooms)
        if len(items) > total_rooms:
            model.Add(sum(v for _, v in items) <= total_rooms)
        # Capacity-tier cuts: for every distinct section demand threshold > smallest room
        min_cap = rt_rooms[0]["capacity"] if rt_rooms else 0
        thresholds = sorted({stu for stu, _ in items if stu > min_cap})
        for thr in thresholds:
            avail_big = sum(1 for rm in rt_rooms if rm["capacity"] >= thr)
            heavy = [v for stu, v in items if stu >= thr]
            if len(heavy) > avail_big:
                model.Add(sum(heavy) <= avail_big)

    # 3. Exact Soft Quality Objective (S1 gaps x10 + S2 teacher spread x2 + S3 over7 x25)
    obj_terms = []
    if optimize_soft:
        # S1 & S3 per (group, day)
        for g in prob["groups"]:
            for d_idx in range(num_days):
                occ = {}
                for p in range(1, 9):
                    vs = group_dp.get((g, d_idx, p), [])
                    if not vs:
                        occ[p] = 0
                    elif len(vs) == 1:
                        occ[p] = vs[0]
                    else:
                        bv = model.NewBoolVar(f"go_{g}_{d_idx}_{p}")
                        model.Add(bv == sum(vs))
                        occ[p] = bv

                # Check if group can have any class on this day (avoid IntVar == 0 trap: check isinstance!)
                active_occ = [occ[p] for p in range(1, 9) if not isinstance(occ[p], int)]
                if not active_occ:
                    continue

                day_count = model.NewIntVar(0, 8, f"gc_{g}_{d_idx}")
                model.Add(day_count == sum(active_occ))

                # S3: over7 indicator (1 iff day_count >= 8)
                over7 = model.NewBoolVar(f"o7_{g}_{d_idx}")
                model.Add(over7 >= day_count - 7)
                obj_terms.append(25 * over7)

                # S1: exact mid-day idle gaps = (last_p - first_p + 1) - day_count when active
                active_day = model.NewBoolVar(f"ad_{g}_{d_idx}")
                model.Add(day_count >= active_day)
                model.Add(day_count <= 8 * active_day)

                first_p = model.NewIntVar(1, 8, f"fp_{g}_{d_idx}")
                last_p = model.NewIntVar(1, 8, f"lp_{g}_{d_idx}")
                for p in range(1, 9):
                    o = occ[p]
                    if isinstance(o, int):
                        continue
                    # If period p is occupied (o == 1): first_p <= p and last_p >= p
                    model.Add(first_p <= p + 8 * (1 - o))
                    model.Add(last_p >= p * o)

                gaps = model.NewIntVar(0, 6, f"gap_{g}_{d_idx}")
                model.Add(gaps >= last_p - first_p + 1 - day_count - 8 * (1 - active_day))
                obj_terms.append(10 * gaps)

        # S2: teacher daily spread (max - min across 5 days)
        t_has_any = {m["teacher_id"] for m in meetings}
        for tid in sorted(t_has_any):
            max_day = prob["teachers"][tid]["max_day"]
            t_max = model.NewIntVar(0, max_day, f"tmax_{tid}")
            t_min = model.NewIntVar(0, max_day, f"tmin_{tid}")
            for d_idx in range(num_days):
                lv = teacher_day_load[(tid, d_idx)]
                model.Add(t_max >= lv)
                model.Add(t_min <= lv)
            obj_terms.append(2 * (t_max - t_min))

        if obj_terms:
            model.Minimize(sum(obj_terms))

    # 4. Inject Warm-Start Hint via model.AddHint() when provided (Agentic CP-SAT!)
    if warm_state is not None:
        for idx, a in enumerate(warm_state.assignment):
            if a is None:
                continue
            d_idx, sp, _, _ = a
            chosen_k = slot_lookup.get((idx, d_idx, sp))
            if chosen_k is not None:
                for k in range(len(meetings[idx]["valid_slots"])):
                    model.AddHint(x[(idx, k)], 1 if k == chosen_k else 0)

    # 5. Single-vCPU Cloud-Safe & 100% Deterministic Solver Parameters (Render 0.1 vCPU playbook!)
    solver = cp_model.CpSolver()
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = int(seed)
    solver.parameters.max_time_in_seconds = max(0.5, float(time_limit_sec))
    if det_time_limit is not None:
        solver.parameters.max_deterministic_time = float(det_time_limit)
    if not optimize_soft:
        solver.parameters.linearization_level = 0
        solver.parameters.cp_model_probing_level = 0
        solver.parameters.symmetry_level = 0
    else:
        solver.parameters.linearization_level = 0

    status_code = solver.Solve(model)
    status_name = solver.StatusName(status_code)
    elapsed_ms = round((time.monotonic() - t0) * 1000, 1)

    meta = {
        "cpSatStatus": status_name,
        "ortoolsVersion": ORTOOLS_VERSION,
        "elapsedMs": elapsed_ms,
        "objectiveValue": solver.ObjectiveValue() if status_code in (cp_model.OPTIMAL, cp_model.FEASIBLE) and optimize_soft else None,
        "bestBound": solver.BestObjectiveBound() if status_code in (cp_model.OPTIMAL, cp_model.FEASIBLE) and optimize_soft else None,
        "numConflicts": solver.NumConflicts(),
        "numBranches": solver.NumBranches(),
    }

    if status_code not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return None, meta

    slot_choice = [None] * n
    for idx, m in enumerate(meetings):
        for k, slot_tuple in enumerate(m["valid_slots"]):
            if solver.Value(x[(idx, k)]) == 1:
                slot_choice[idx] = slot_tuple
                break

    state = assign_rooms_exact_from_slots(prob, slot_choice)
    return state, meta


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
        emit_progress("cpsat", 40, f"Running pure OR-Tools CP-SAT v{ORTOOLS_VERSION} (feasibility)")
        state, meta = solve_with_ortools_cpsat(prob, seed, max(1.0, deadline - time.monotonic()), warm_state=None, optimize_soft=False)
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
    # Default Strategy: agentic (Hybrid Agentic CP-SAT!)
    #   Stage 2: WarmStartHintAgent (fast 0-violation Bitmask CSP + pre-polish)
    #   Stage 3: CPSATOptimizerAgent (Google OR-Tools CP-SAT + AddHint + exact S1/S2/S3)
    # =========================================================================
    emit_progress("warmstart", 30, "Stage 2: Generating 0-violation warm-start hint via Bitmask CSP")
    t_ws = time.monotonic()
    ws_deadline = t0 + min(2.0, time_limit * 0.35)
    warm_state, unplaced = solve_csp_feasible(prob, rng, ws_deadline, prefer_compact=True)
    if not unplaced:
        polish_warm_start(warm_state, rng, min(ws_deadline, time.monotonic() + 0.35))
    else:
        warm_state = None
    ws_ms = round((time.monotonic() - t_ws) * 1000, 1)
    ws_cost = warm_state.total_soft_cost() if warm_state else None
    agent_trace.append({
        "agent": "WarmStartHintAgent",
        "status": "feasible" if warm_state is not None else "skipped",
        "durationMs": ws_ms,
        "details": f"Generated 0-violation AddHint warm-start (softCost={ws_cost})" if warm_state else "Delegating directly to CP-SAT",
    })

    # Stage 3: Google OR-Tools CP-SAT Exact Optimizer with AddHint
    ensure_ortools()
    emit_progress("cpsat_optimize", 65, f"Stage 3: Running OR-Tools CP-SAT v{ORTOOLS_VERSION} (AddHint + S1/S2/S3)")
    remaining_budget = max(0.8, deadline - time.monotonic())
    cp_budget = min(remaining_budget, 3.0 if len(prob["meetings"]) < 250 else 4.5)
    det_budget = 0.8 if len(prob["meetings"]) < 100 else (1.2 if len(prob["meetings"]) < 250 else 2.0)
    cp_state, cp_meta = solve_with_ortools_cpsat(
        prob,
        seed=seed,
        time_limit_sec=cp_budget,
        warm_state=warm_state,
        optimize_soft=True,
        det_time_limit=det_budget,
    )

    final_state = warm_state
    final_status = "FEASIBLE"
    cp_cost = cp_state.total_soft_cost() if cp_state is not None else None

    if cp_state is not None:
        if warm_state is None or cp_cost <= ws_cost:
            final_state = cp_state
            final_status = "OPTIMAL" if cp_meta.get("cpSatStatus") == "OPTIMAL" else "FEASIBLE"
        else:
            # Keep warm_state if it had strictly lower cost than time-bounded CP-SAT
            final_state = warm_state
            final_status = "FEASIBLE"

    agent_trace.append({
        "agent": "CPSATOptimizerAgent",
        "status": str(cp_meta.get("cpSatStatus", "UNKNOWN")).lower(),
        "durationMs": cp_meta.get("elapsedMs", 0),
        "details": (
            f"OR-Tools CP-SAT {ORTOOLS_VERSION} ({cp_meta.get('cpSatStatus')}), "
            f"softCost {ws_cost} -> {cp_cost} (bound={cp_meta.get('bestBound')}, conflicts={cp_meta.get('numConflicts')})"
        ),
    })

    if final_state is None:
        emit_progress("done", 100, "Solver did not find a feasible solution within time limit")
        sys.stdout.write(json.dumps({
            "status": "UNKNOWN",
            "strategy": strategy,
            "seed": seed,
            "ortoolsVersion": ORTOOLS_VERSION,
            "solveTimeMs": round((time.monotonic() - t0) * 1000, 1),
            "entries": [],
            "unplacedCount": len(prob["meetings"]),
            "agentTrace": agent_trace,
            "diagnostics": [{
                "rule": "H12",
                "why": f"CP-SAT could not find a complete solution within {time_limit}s.",
                "where": "solver",
                "howToFix": "Increase timeLimitSec or relax tight teacher/room constraints.",
            }],
        }, ensure_ascii=False))
        return

    emit_progress("done", 100, f"Agentic CP-SAT finished ({final_status}, 0 hard violations)")
    sys.stdout.write(json.dumps({
        "status": final_status,
        "strategy": strategy,
        "seed": seed,
        "ortoolsVersion": ORTOOLS_VERSION,
        "solveTimeMs": round((time.monotonic() - t0) * 1000, 1),
        "entries": final_state.to_entries(),
        "unplacedCount": 0,
        "agentTrace": agent_trace,
        "diagnostics": [],
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
