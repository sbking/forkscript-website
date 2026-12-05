/**
 * 04 · Shift Roster: the generator the Imperative Code tab shows, as plain imperative code.
 *
 * `scripts/build-guest.ts` keeps only `generate`, stripped of its types, and the solver runs it under its handler.
 */
import type { Gen, GenConfig } from "./GuestTypes.ts"

function generate(gen: Gen, config: GenConfig) {
  // 6 fictional staff × 14 shifts (7 Days, 7 Nights).
  const SHIFT_COUNT = 14
  const CELL_OPEN = "?"
  const CELL_ON_DUTY = "1"
  const CELL_OFF_DUTY = "0"
  const CELL_ON_LEAVE = "x"
  const LEAVE_REQUEST_COUNT = 4
  const NON_LEAD_STAFF_INDICES = [1, 3, 4, 5]
  const CREW_PAIR_RADIX = 10
  const SHIFT_CAP_CONSTRAINED = 1
  const SHIFT_CAP_DEFAULT = 6
  const MIN_CREW_SIZE = 2
  const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

  const staff = rosterStaff()
  const rules = config.constraints
  const maxShiftsPerPerson = rules.capOneShift ? SHIFT_CAP_CONSTRAINED : SHIFT_CAP_DEFAULT
  const cells = Array(staff.length * SHIFT_COUNT).fill(CELL_OPEN)
  const shiftsWorked = staff.map(() => 0)
  // snapshot board for replay and verification
  gen.track(cells)
  seedLeaveRequests()

  // Staff each shift; dead ends rewind both cells and worked counts automatically.
  for (let shift = 0; shift < SHIFT_COUNT; shift++) {
    const validCrews = eligibleCrews(shift)
    if (validCrews.length === 0) {
      const { cellIndex, reason } = diagnoseShortage(shift)
      gen.fail(reason, cellIndex)
    }
    // Every crew that fits (complete choice).
    const shuffledCrews = gen.shuffle(validCrews)
    const crewCode = gen.choose("crew", shuffledCrews, shift)
    assignCrew(shift, crewCode)
    // Look one shift ahead to prune dead ends early.
    const nextShift = shift + 1
    if (nextShift < SHIFT_COUNT && eligibleCrews(nextShift).length === 0) {
      const { cellIndex, reason } = diagnoseShortage(nextShift)
      gen.fail(`lookahead · ${reason}`, cellIndex)
    }
  }

  const peakShifts = Math.max(...shiftsWorked)
  const totalAssignments = SHIFT_COUNT * MIN_CREW_SIZE
  return {
    caption: `${SHIFT_COUNT} shifts staffed (${totalAssignments} assignments) · ${peakShifts} max each`,
  }

  function rosterStaff() {
    return [
      { name: "Dr. Chen", lead: true, icu: true },
      { name: "Nurse Okafor", icu: true },
      { name: "Dr. Patel", lead: true },
      { name: "Nurse Lin" },
      { name: "Dr. Novak" },
      { name: "Nurse Vega", icu: true },
    ]
  }

  // Four seeded leave requests, never from a lead clinician.
  function seedLeaveRequests() {
    for (let granted = 0; granted < LEAVE_REQUEST_COUNT; ) {
      const staffIndex = NON_LEAD_STAFF_INDICES[gen.int(NON_LEAD_STAFF_INDICES.length)]
      const shift = gen.int(SHIFT_COUNT)
      if (staffIndex === undefined) continue
      const targetCell = cellOf(staffIndex, shift)
      if (cells[targetCell] === CELL_OPEN) {
        cells[targetCell] = CELL_ON_LEAVE
        granted++
      }
    }
  }

  function assignCrew(shift: number, crewCode: number) {
    const firstMember = Math.floor(crewCode / CREW_PAIR_RADIX)
    const secondMember = crewCode % CREW_PAIR_RADIX
    for (let staffIndex = 0; staffIndex < staff.length; staffIndex++) {
      const targetCell = cellOf(staffIndex, shift)
      if (cells[targetCell] !== CELL_OPEN) continue
      const isAssigned = staffIndex === firstMember || staffIndex === secondMember
      cells[targetCell] = isAssigned ? CELL_ON_DUTY : CELL_OFF_DUTY
    }
    shiftsWorked[firstMember] = (shiftsWorked[firstMember] ?? 0) + 1
    shiftsWorked[secondMember] = (shiftsWorked[secondMember] ?? 0) + 1
  }

  // Who may still take `shift`, given past shifts and leave.
  function isAvailable(staffIndex: number, shift: number) {
    if (cells[cellOf(staffIndex, shift)] !== CELL_OPEN) return false
    if ((shiftsWorked[staffIndex] ?? 0) >= maxShiftsPerPerson) return false
    const previousShift = shift - 1
    if (rules.noBackToBack && isOnDuty(staffIndex, previousShift)) return false
    const priorNightShift = shift - (shift % 2 === 0 ? 1 : 2)
    if (rules.restAfterNight && isOnDuty(staffIndex, priorNightShift)) return false
    return true
  }

  // Every two-person crew that can cover `shift`.
  function eligibleCrews(shift: number) {
    const availableStaff = staff
      .map((_, staffIndex) => staffIndex)
      .filter((staffIndex) => isAvailable(staffIndex, shift))
    const crewCodes = [] as Array<number>
    for (let firstIndex = 0; firstIndex < availableStaff.length; firstIndex++) {
      for (let secondIndex = firstIndex + 1; secondIndex < availableStaff.length; secondIndex++) {
        const firstMember = availableStaff[firstIndex]
        const secondMember = availableStaff[secondIndex]
        if (firstMember === undefined || secondMember === undefined) continue
        const hasCoverage = coversRole(firstMember, shift) || coversRole(secondMember, shift)
        if (rules.leadIcuCoverage && !hasCoverage) continue
        crewCodes.push(firstMember * CREW_PAIR_RADIX + secondMember)
      }
    }
    return crewCodes
  }

  // Why nobody covers `shift`: whom a rule blocks.
  function diagnoseShortage(shift: number) {
    const availableStaff = staff.filter((_, staffIndex) => isAvailable(staffIndex, shift))
    if (availableStaff.length < MIN_CREW_SIZE) {
      return {
        cellIndex: cellOf(0, shift),
        reason: `${shiftLabel(shift)}: fewer than two staff available`,
      }
    }
    const requiredRole = shift % 2 === 0 ? "LEAD" : "ICU"
    const qualifiedIndex = rules.leadIcuCoverage
      ? staff.findIndex((_, staffIndex) => coversRole(staffIndex, shift))
      : 0
    const unavailableSpecialist = staff.findIndex(
      (_, staffIndex) => coversRole(staffIndex, shift) && !isAvailable(staffIndex, shift)
    )
    const blamedIndex = unavailableSpecialist >= 0 ? unavailableSpecialist : Math.max(0, qualifiedIndex)
    const blamedName = staff[blamedIndex]?.name ?? "staff"
    return {
      cellIndex: cellOf(blamedIndex, shift),
      reason: `${shiftLabel(shift)}: no ${requiredRole} crew (${blamedName} out)`,
    }
  }

  function cellOf(staffIndex: number, shift: number) {
    return staffIndex * SHIFT_COUNT + shift
  }

  function shiftLabel(shift: number) {
    const half = shift % 2 === 0 ? "Day" : "Night"
    return `${WEEKDAYS[shift >> 1]} ${half}`
  }

  function isOnDuty(staffIndex: number, shift: number) {
    return shift >= 0 && cells[cellOf(staffIndex, shift)] === CELL_ON_DUTY
  }

  // A LEAD covers a Day shift; ICU staff covers a Night shift.
  function coversRole(staffIndex: number, shift: number) {
    const member = staff[staffIndex]
    return shift % 2 === 0 ? Boolean(member?.lead) : Boolean(member?.icu)
  }
}

/** The entry function, by the name the program calls it. */
export interface RosterEntry {
  readonly generate: typeof generate
}
