#!/usr/bin/env python3
"""
AI Timetable Scheduling Worker (H1-H12 Hard Constraints + S1-S3 Soft Optimization)

Protocol:
  - stdin:  JSON { tables, options: { strategy: "agentic"|"csp"|"greedy", seed: int, timeLimitSec: float } }
  - stderr: JSON progress lines { type: "progress", stage, pct, message }
  - stdout: JSON { status, strategy, seed, solveTimeMs, entries, agentTrace, diagnostics }

Design for low-vCPU cloud hosts (Render 0.1 vCPU):
  - Pure Python stdlib (zero external binary overhead, instant startup, < 40 MB RAM)
  - Bitmask-accelerated conflict checking (O(1) bitwise AND for H1/H2/H3/H4/H7/H8!)
  - Three genuinely distinct strategies:
      * greedy:  Fast deterministic baseline (first-valid chronological placement, no repair/polish)
      * csp:     MRV + LCV + conflict-directed ejection-chain repair (0-violation feasibility focus)
      * agentic: Multi-stage Agentic pipeline:
                   1) FeasibilityPrecheckAgent (fast fail with why/where/howToFix)
                   2) ConstraintSatisfactionAgent (MRV + ejection-chain repair -> 0 violations)
                   3) SoftQualityOptimizerAgent (Tabu/SA relocation + swap polish for S1/S2/S3)
"""

import json
import math
import random
import sys
import time
from collections import defaultdict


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
    # Days & timeslots (bitmask per day: bits 0..7 for periods 1..8)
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

    # Teachers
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

    # Rooms grouped by room_type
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
        # Sort rooms by capacity ascending (best-fit preference saves larger rooms for larger sections!)
        rooms_by_type[rt].sort(key=lambda x: (x["capacity"], x["id"]))

    # Students & extra enrollments (H4)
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

    # Groups
    groups = [str(g["group_id"]).strip() for g in tables.get("groups", [])]

    # Sections & Meetings (split by block_pattern)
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

        # Affected extra-enrolled students for H4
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
            # Precompute all valid (day_idx, start_period, bitmask) placements respecting H7, H8, H9
            valid_slots = []
            t_info = teachers.get(tid)
            for d_idx in range(num_days):
                # Half-day windows: morning (periods 1..4) and afternoon (periods 5..8) — strictly enforces H9!
                for half_start, half_end in ((1, 4), (5, 8)):
                    for sp in range(half_start, half_end - length + 2):
                        mask = ((1 << length) - 1) << (sp - 1)
                        # H8: all bits must be available
                        if (mask & day_avail[d_idx]) != mask:
                            continue
                        # H7: teacher must not be unavailable
                        if t_info and (mask & t_info["unavail"][d_idx]) != 0:
                            continue
                        # H11 single-meeting bound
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
                "req_rt": req_rt,
                "eligible_rooms": eligible_rooms,
                "valid_slots": valid_slots,
                "sibling_indices": [],
            })

    # Link sibling meetings of the same section (for H10 different-days check)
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
    """Fast mathematical infeasibility detection (< 20ms) with actionable diagnostics."""
    diagnostics = []

    # 1. Eligible rooms (H5/H6) & valid time slots (H7/H8/H9)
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
                "why": f"Section {m['section_id']} meeting {m['meeting_no']} (length {m['length']}) has 0 valid timeslots after lunch/availability/teacher unavailability rules.",
                "where": f"sections.{m['section_id']} (teacher {m['teacher_id']})",
                "howToFix": "Relax teacher_unavailability or split block_pattern into smaller blocks (<=4 periods).",
            })

    # 2. Multi-meeting sections must have enough distinct days (H10)
    for sec in prob["sections"]:
        if len(sec["meeting_indices"]) > 1:
            distinct_days = set()
            for mi in sec["meeting_indices"]:
                for d_idx, _, _ in prob["meetings"][mi]["valid_slots"]:
                    distinct_days.add(d_idx)
            if len(distinct_days) < len(sec["meeting_indices"]):
                diagnostics.append({
                    "rule": "H10",
                    "why": f"Section {sec['id']} needs {len(sec['meeting_indices'])} distinct days, but only {len(distinct_days)} day(s) have valid slots.",
                    "where": f"sections.{sec['id']}",
                    "howToFix": f"Free up more days in teacher_unavailability for {sec['teacher_id']}.",
                })

    # 3. Teacher weekly & daily-sum capacity (H11)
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
                "why": f"Teacher {tid} is assigned {load} periods/week > max_periods_per_week ({t['max_week']}).",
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
                "why": f"Teacher {tid} needs {load} periods/week but only has {cap_sum} available daily-capped slots.",
                "where": f"teachers.{tid}",
                "howToFix": f"Reduce teacher_unavailability or increase max_periods_per_day for {tid}.",
            })

    # 4. Group total periods vs available timeslots (H3/H8)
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

    # 5. Room-type total demand vs supply (H2/H5)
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
    """Fast O(1) bitmask schedule state supporting place, remove, conflict lookup, and incremental S1-S3 scoring."""

    def __init__(self, prob):
        self.prob = prob
        self.num_days = prob["num_days"]
        self.assignment = [None] * len(prob["meetings"])  # idx -> (d_idx, sp, mask, room_id)

        # Bitmask occupancy: entity_id -> [mask_day_0, ..., mask_day_D-1]
        self.t_occ = {tid: [0] * self.num_days for tid in prob["teachers"]}
        self.r_occ = {rid: [0] * self.num_days for rid in prob["rooms"]}
        self.g_occ = {gid: [0] * self.num_days for gid in prob["groups"]}
        self.s_occ = defaultdict(lambda: [0] * self.num_days)

        # Fast reverse lookup for conflict-directed ejection: (entity_type, eid, d_idx) -> list of meeting_idx
        self.t_day_meetings = defaultdict(list)
        self.r_day_meetings = defaultdict(list)
        self.g_day_meetings = defaultdict(list)
        self.s_day_meetings = defaultdict(list)

    def can_place_slot(self, m, d_idx, mask):
        """Check H1, H3, H4, H10, H11 (everything except room H2)."""
        tid = m["teacher_id"]
        # H1: teacher clash
        t_mask = self.t_occ[tid][d_idx]
        if t_mask & mask:
            return False
        # H11: teacher max_periods_per_day
        if t_mask.bit_count() + m["length"] > self.prob["teachers"][tid]["max_day"]:
            return False
        # H10: sibling meetings must be on distinct days
        for sib in m["sibling_indices"]:
            a = self.assignment[sib]
            if a is not None and a[0] == d_idx:
                return False
        # H3: group clash
        for g in m["groups"]:
            if self.g_occ[g][d_idx] & mask:
                return False
        # H4: extra-enrolled student clash
        for st in m["students"]:
            if self.s_occ[st][d_idx] & mask:
                return False
        return True

    def find_free_room(self, m, d_idx, mask, rng=None, prefer_best_fit=True):
        rooms = m["eligible_rooms"]
        if prefer_best_fit:
            for rid in rooms:
                if (self.r_occ[rid][d_idx] & mask) == 0:
                    return rid
            return None
        free = [rid for rid in rooms if (self.r_occ[rid][d_idx] & mask) == 0]
        if not free:
            return None
        return rng.choice(free) if rng else free[0]

    def can_place(self, m, d_idx, mask, rid):
        if (self.r_occ[rid][d_idx] & mask) != 0:
            return False
        return self.can_place_slot(m, d_idx, mask)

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
        """Return set of currently placed meeting indices that conflict with placing m at (d_idx, mask, rid)."""
        conflicts = set()
        tid = m["teacher_id"]
        # Teacher overlap (H1)
        if self.t_occ[tid][d_idx] & mask:
            for other in self.t_day_meetings[(tid, d_idx)]:
                if self.assignment[other][2] & mask:
                    conflicts.add(other)
        # Teacher daily cap (H11)
        cur_t_load = self.t_occ[tid][d_idx].bit_count()
        max_day = self.prob["teachers"][tid]["max_day"]
        if cur_t_load + m["length"] > max_day:
            # Need to evict enough teacher meetings on this day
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
        # Sibling on same day (H10)
        for sib in m["sibling_indices"]:
            a = self.assignment[sib]
            if a is not None and a[0] == d_idx:
                conflicts.add(sib)
        # Room overlap (H2)
        if self.r_occ[rid][d_idx] & mask:
            for other in self.r_day_meetings[(rid, d_idx)]:
                if self.assignment[other][2] & mask:
                    conflicts.add(other)
        # Group overlap (H3)
        for g in m["groups"]:
            if self.g_occ[g][d_idx] & mask:
                for other in self.g_day_meetings[(g, d_idx)]:
                    if self.assignment[other][2] & mask:
                        conflicts.add(other)
        # Student overlap (H4)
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

    def local_cost_for_meeting(self, m, extra_days=None):
        """Compute exact soft cost contribution of the entities touched by meeting m."""
        days_to_check = range(self.num_days) if extra_days is None else extra_days
        cost = self.teacher_cost(m["teacher_id"])
        for g in m["groups"]:
            for d_idx in days_to_check:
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


def solve_greedy(prob, rng):
    """Strategy 1: Simple deterministic chronological greedy baseline (no repair, no soft polish)."""
    state = ScheduleState(prob)
    order = list(range(len(prob["meetings"])))
    # Simple baseline ordering: sort by section_id + slight seed tiebreak
    order.sort(key=lambda i: (prob["meetings"][i]["section_id"], prob["meetings"][i]["meeting_no"]))
    if rng is not None:
        # Rotate slightly by seed so different seeds explore different greedy choices
        shift = rng.randrange(max(1, len(order)))
        order = order[shift:] + order[:shift]

    unplaced = []
    for idx in order:
        m = prob["meetings"][idx]
        placed = False
        slots = list(m["valid_slots"])
        if rng is not None:
            # Keep deterministic day-order bias with mild seeded slot tie-break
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
    """
    Strategy 2 (and Stage 2 of Agentic):
    MRV + Tight-Resource Ordering + Conflict-Directed Ejection-Chain Repair.
    Finds 0-violation feasible solution rapidly even at >70% room utilization.
    """
    meetings = prob["meetings"]
    n = len(meetings)

    # Precompute static difficulty score for ordering (hardest meetings first!)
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
            len(m["valid_slots"]) * max(1, len(m["eligible_rooms"])),  # fewest valid placements first
            -m["length"],                                             # 4-period blocks before 2-period blocks
            -len(m["groups"]),                                        # merged 2-group hall sections first
            -len(m["students"]),                                      # extra-enrollment constrained sections first
            -rt_scarcity.get(m["req_rt"], 0.0),                       # tightest room types first
            rng.random(),                                             # seed diversity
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

        # Phase A: Greedy MRV + soft-aware placement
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
                    # Lightweight incremental soft heuristic during construction
                    before_g = sum(state.group_day_cost(g, d_idx) for g in m["groups"])
                    t_load_d = state.t_occ[m["teacher_id"]][d_idx].bit_count()
                    # Temporarily inspect new masks without full place/remove overhead
                    after_g = 0
                    for g in m["groups"]:
                        nm = state.g_occ[g][d_idx] | mask
                        after_g += state._mask_gaps(nm) * 10 + (25 if nm.bit_count() > 7 else 0)
                    # Mild reward for keeping morning/afternoon contiguous & balancing teacher days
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

        # Phase B: Conflict-Directed Ejection-Chain / Ruin-and-Recreate Repair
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

            # Try direct placement first (maybe earlier ejections freed a spot)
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

            # Find minimum-conflict (d_idx, sp, mask, rid) to eject blockers
            best_evict = None
            best_evict_key = None
            sample_slots = slots if len(slots) <= 24 else rng.sample(slots, 24)
            for d_idx, sp, mask in sample_slots:
                sample_rooms = m["eligible_rooms"][:4]
                for rid in sample_rooms:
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


def optimize_soft_quality(state, rng, deadline):
    """
    Stage 3 of Agentic Solver:
    Strictly preserves 0 hard violations while minimizing S1 (group gaps),
    S2 (teacher daily imbalance), and S3 (group days > 7 periods) via
    targeted relocation + 2-meeting swap + simulated annealing escape moves.
    """
    prob = state.prob
    meetings = prob["meetings"]
    n = len(meetings)
    if n == 0:
        return {"initialSoftCost": 0, "finalSoftCost": 0, "movesAccepted": 0, "iterations": 0}

    initial_cost = state.total_soft_cost()
    current_cost = initial_cost
    best_cost = initial_cost
    best_assignment = list(state.assignment)

    moves_accepted = 0
    iterations = 0
    start_time = time.monotonic()
    budget = max(0.05, deadline - start_time)

    # Phase 1: Deterministic steepest-descent passes targeting meetings contributing to S1/S2/S3
    for _pass in range(4):
        if time.monotonic() >= deadline or current_cost == 0:
            break
        improved_any = False
        indices = list(range(n))
        rng.shuffle(indices)

        for idx in indices:
            if time.monotonic() >= deadline:
                break
            m = meetings[idx]
            cur = state.assignment[idx]
            if cur is None:
                continue

            # Skip meetings whose group & teacher already have 0 local penalty
            if state.local_cost_for_meeting(m) == 0:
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
                new_local = state.local_cost_for_meeting(m)
                delta = new_local - old_local
                state.remove(idx)
                if delta < best_delta:
                    best_delta = delta
                    best_move = (d_idx, sp, mask, rid)

            state.place(idx, *best_move)
            if best_delta < 0:
                current_cost += best_delta
                moves_accepted += 1
                improved_any = True
                if current_cost < best_cost:
                    best_cost = current_cost
                    best_assignment = list(state.assignment)
            iterations += 1

        if not improved_any:
            break

    # Phase 2: Focused Deterministic Simulated Annealing (relocations + same-length 2-meeting swaps)
    # Biases 80% of moves toward meetings currently contributing to S1/S2/S3 soft cost,
    # dramatically improving convergence speed while staying 100% deterministic by seed.
    max_sa_iters = min(45000, max(8000, n * 100))
    temp_start = 8.0
    temp_end = 0.15
    sa_iter = 0
    hot_list = [i for i in range(n) if state.assignment[i] is not None and state.local_cost_for_meeting(meetings[i]) > 0]

    while sa_iter < max_sa_iters and best_cost > 0:
        if (sa_iter & 255) == 0:
            if time.monotonic() >= deadline:
                break
            hot_list = [i for i in range(n) if state.assignment[i] is not None and state.local_cost_for_meeting(meetings[i]) > 0]
        progress = sa_iter / max_sa_iters
        temp = temp_start * ((temp_end / temp_start) ** progress)
        sa_iter += 1
        iterations += 1

        # Pick from meetings currently incurring soft cost 80% of the time
        if hot_list and rng.random() < 0.80:
            idx = rng.choice(hot_list)
        else:
            idx = rng.randrange(n)
        m = meetings[idx]
        cur = state.assignment[idx]
        if cur is None:
            continue

        if rng.random() < 0.72:
            # 1-meeting relocation
            if not m["valid_slots"]:
                continue
            d_idx, sp, mask = rng.choice(m["valid_slots"])
            if d_idx == cur[0] and sp == cur[1]:
                continue
            old_local = state.local_cost_for_meeting(m)
            state.remove(idx)
            if state.can_place_slot(m, d_idx, mask):
                rid = state.find_free_room(m, d_idx, mask, prefer_best_fit=True)
                if rid is not None:
                    state.place(idx, d_idx, sp, mask, rid)
                    new_local = state.local_cost_for_meeting(m)
                    delta = new_local - old_local
                    if delta <= 0 or rng.random() < math.exp(-delta / max(0.05, temp)):
                        current_cost += delta
                        moves_accepted += 1
                        if current_cost < best_cost:
                            best_cost = current_cost
                            best_assignment = list(state.assignment)
                        continue
                    state.remove(idx)
            state.place(idx, *cur)
        else:
            # 2-meeting swap (same length) to escape local minima
            idx2 = rng.choice(hot_list) if (hot_list and rng.random() < 0.5) else rng.randrange(n)
            if idx2 == idx:
                continue
            m2 = meetings[idx2]
            if m2["length"] != m["length"]:
                continue
            cur2 = state.assignment[idx2]
            if cur2 is None or (cur[0] == cur2[0] and cur[1] == cur2[1]):
                continue
            slot1 = (cur[0], cur[1], cur[2])
            slot2 = (cur2[0], cur2[1], cur2[2])
            if slot2 not in m["valid_slots"] or slot1 not in m2["valid_slots"]:
                continue

            entities_g = sorted(set(m["groups"]) | set(m2["groups"]))
            entities_t = sorted({m["teacher_id"], m2["teacher_id"]})
            old_sub = sum(state.teacher_cost(t) for t in entities_t) + sum(
                state.group_day_cost(g, d) for g in entities_g for d in range(state.num_days)
            )
            state.remove(idx)
            state.remove(idx2)

            ok = False
            if state.can_place_slot(m, slot2[0], slot2[2]):
                rid1 = state.find_free_room(m, slot2[0], slot2[2], prefer_best_fit=True)
                if rid1 is not None:
                    state.place(idx, slot2[0], slot2[1], slot2[2], rid1)
                    if state.can_place_slot(m2, slot1[0], slot1[2]):
                        rid2 = state.find_free_room(m2, slot1[0], slot1[2], prefer_best_fit=True)
                        if rid2 is not None:
                            state.place(idx2, slot1[0], slot1[1], slot1[2], rid2)
                            new_sub = sum(state.teacher_cost(t) for t in entities_t) + sum(
                                state.group_day_cost(g, d) for g in entities_g for d in range(state.num_days)
                            )
                            delta = new_sub - old_sub
                            if delta <= 0 or rng.random() < math.exp(-delta / max(0.05, temp)):
                                current_cost += delta
                                moves_accepted += 1
                                ok = True
                                if current_cost < best_cost:
                                    best_cost = current_cost
                                    best_assignment = list(state.assignment)
                            else:
                                state.remove(idx2)
                                state.remove(idx)
                        else:
                            state.remove(idx)
                    else:
                        state.remove(idx)

            if not ok:
                state.place(idx, *cur)
                state.place(idx2, *cur2)

    # Restore best-seen 0-violation assignment and run 1 final steepest-descent sweep
    if best_cost < current_cost:
        for i in range(n):
            state.remove(i)
        for i, a in enumerate(best_assignment):
            if a is not None:
                state.place(i, *a)
        current_cost = best_cost

    if best_cost > 0 and time.monotonic() < deadline:
        for idx in range(n):
            if time.monotonic() >= deadline or best_cost == 0:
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
                best_cost += best_delta
                moves_accepted += 1

    return {
        "initialSoftCost": initial_cost,
        "finalSoftCost": best_cost,
        "movesAccepted": moves_accepted,
        "iterations": iterations,
    }


def main():
    t0 = time.monotonic()
    raw_in = sys.stdin.read()
    payload = json.loads(raw_in)

    tables = payload.get("tables", {})
    opts = payload.get("options", {})
    strategy = str(opts.get("strategy", "agentic")).strip().lower()
    seed = int(opts.get("seed", 42))
    time_limit = float(opts.get("timeLimitSec", 10.0))
    time_limit = max(0.5, min(120.0, time_limit))

    rng = random.Random(seed)
    agent_trace = []

    emit_progress("init", 5, f"Building scheduling model (strategy={strategy}, seed={seed})")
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
        emit_progress("done", 100, f"Infeasible: {len(diagnostics)} blocking constraint(s) detected")
        result = {
            "status": "INFEASIBLE",
            "strategy": strategy,
            "seed": seed,
            "solveTimeMs": round((time.monotonic() - t0) * 1000, 1),
            "entries": [],
            "agentTrace": agent_trace,
            "diagnostics": diagnostics,
        }
        sys.stdout.write(json.dumps(result, ensure_ascii=False))
        return

    deadline = t0 + time_limit

    if strategy == "greedy":
        emit_progress("greedy", 40, "Running chronological greedy baseline")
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
        result = {
            "status": status,
            "strategy": strategy,
            "seed": seed,
            "solveTimeMs": round((time.monotonic() - t0) * 1000, 1),
            "entries": state.to_entries(),
            "unplacedCount": len(unplaced),
            "agentTrace": agent_trace,
            "diagnostics": [
                {
                    "rule": "H12",
                    "why": f"Greedy baseline could not place {len(unplaced)} meeting(s) without backtracking.",
                    "where": "greedy",
                    "howToFix": "Use strategy='agentic' or 'csp' for conflict-directed repair.",
                }
            ] if unplaced else [],
        }
        sys.stdout.write(json.dumps(result, ensure_ascii=False))
        return

    # Stage 2: CSP Feasibility Agent
    emit_progress("csp", 30, "Solving hard constraints H1-H12 via MRV + Ejection-Chain CSP")
    t_csp = time.monotonic()
    csp_deadline = t0 + (time_limit * (0.65 if strategy == "agentic" else 0.95))
    state, unplaced = solve_csp_feasible(prob, rng, csp_deadline, prefer_compact=(strategy == "agentic"))
    csp_ms = round((time.monotonic() - t_csp) * 1000, 1)

    agent_trace.append({
        "agent": "ConstraintSatisfactionAgent",
        "status": "feasible" if not unplaced else "unknown",
        "durationMs": csp_ms,
        "details": f"Placed {len(prob['meetings']) - len(unplaced)}/{len(prob['meetings'])} meetings; initialSoftCost={state.total_soft_cost() if state else None}",
    })

    if unplaced:
        emit_progress("done", 100, f"Could not place {len(unplaced)} meeting(s) within {time_limit}s")
        result = {
            "status": "UNKNOWN",
            "strategy": strategy,
            "seed": seed,
            "solveTimeMs": round((time.monotonic() - t0) * 1000, 1),
            "entries": state.to_entries() if state else [],
            "unplacedCount": len(unplaced),
            "agentTrace": agent_trace,
            "diagnostics": [
                {
                    "rule": "H12",
                    "why": f"{len(unplaced)} meeting(s) remained unplaced within timeLimitSec={time_limit}.",
                    "where": ", ".join(prob["meetings"][i]["section_id"] for i in unplaced[:5]),
                    "howToFix": "Increase timeLimitSec, try another seed, or relax tight teacher_unavailability / room capacity.",
                }
            ],
        }
        sys.stdout.write(json.dumps(result, ensure_ascii=False))
        return

    # Stage 3: Soft-Quality Optimizer Agent (only for 'agentic' strategy!)
    opt_stats = None
    if strategy == "agentic":
        emit_progress("optimize", 65, "Optimizing soft quality KPIs (S1 gaps, S2 teacher balance, S3 <=7/day)")
        t_opt = time.monotonic()
        # Cap polish budget cleanly so local + 0.1 vCPU runs stay super responsive
        polish_budget = min(max(0.25, time_limit * 0.28), 1.8)
        opt_deadline = min(deadline, time.monotonic() + polish_budget)
        opt_stats = optimize_soft_quality(state, rng, opt_deadline)
        opt_ms = round((time.monotonic() - t_opt) * 1000, 1)
        agent_trace.append({
            "agent": "SoftQualityOptimizerAgent",
            "status": "optimized",
            "durationMs": opt_ms,
            "details": f"softCost {opt_stats['initialSoftCost']} -> {opt_stats['finalSoftCost']} ({opt_stats['movesAccepted']} improving moves in {opt_stats['iterations']} iters)",
        })

    status = "OPTIMAL" if (strategy == "agentic" and opt_stats and opt_stats["finalSoftCost"] == 0) else "FEASIBLE"
    emit_progress("done", 100, f"Schedule ready ({status}, 0 hard violations)")

    result = {
        "status": status,
        "strategy": strategy,
        "seed": seed,
        "solveTimeMs": round((time.monotonic() - t0) * 1000, 1),
        "entries": state.to_entries(),
        "unplacedCount": 0,
        "agentTrace": agent_trace,
        "diagnostics": [],
    }
    sys.stdout.write(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
