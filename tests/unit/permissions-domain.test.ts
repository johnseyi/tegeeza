import { describe, expect, it } from "vitest";

import {
  allowedOccupancyType,
  formatDate,
  isValidTimeZone,
  occupancyPhase,
  SPACE_KINDS,
  todayIn,
} from "@/features/setup/domain";
import { type Capability, can, type MembershipRole } from "@/features/workspace/permissions";

const roles: MembershipRole[] = ["org_admin", "building_manager", "technician", "tenant_rep"];

// Expected matrix (SPRINT_003_PLAN §5). RLS enforces the same rules in the database.
const expected: Record<Capability, MembershipRole[]> = {
  "org.edit": ["org_admin"],
  "buildings.view": ["org_admin", "building_manager"],
  "buildings.create": ["org_admin"],
  "buildings.edit": ["org_admin"],
  "structure.manage": ["org_admin", "building_manager"],
  "tenants.view": ["org_admin", "building_manager"],
  "tenants.manage": ["org_admin"],
  "occupancy.manage": ["org_admin", "building_manager"],
  "members.view": ["org_admin"],
  "members.manage": ["org_admin"],
  "access.manage": ["org_admin"],
  "reporting.manage": ["org_admin", "building_manager"],
  "reports.view": ["org_admin", "building_manager"],
  "requests.manage": ["org_admin", "building_manager"],
  "emergency.manage": ["org_admin", "building_manager"],
  "personnel.view": ["org_admin", "building_manager"],
  "personnel.manage": ["org_admin"],
  "work.view": ["building_manager", "technician"],
  "company.view": ["tenant_rep"],
};

describe("role capabilities", () => {
  for (const [capability, allowed] of Object.entries(expected) as [
    Capability,
    MembershipRole[],
  ][]) {
    it(`${capability}: only ${allowed.join(", ")}`, () => {
      for (const role of roles) expect(can(role, capability)).toBe(allowed.includes(role));
    });
  }
});

describe("occupancy rules (DEC-021)", () => {
  it("maps every space kind like private.occupancy_type_allowed", () => {
    const map = Object.fromEntries(SPACE_KINDS.map((kind) => [kind, allowedOccupancyType(kind)]));
    expect(map).toEqual({
      office: "exclusive",
      storage: "exclusive",
      parking: "exclusive",
      shared_office: "shared",
      meeting_room: "shared",
      common_area: null,
      restroom: null,
      kitchen: null,
      plant_room: null,
      other: null,
    });
  });

  it("treats ends_on as the first unoccupied day", () => {
    expect(occupancyPhase("2026-01-01", null, "2026-12-10")).toBe("current");
    expect(occupancyPhase("2026-01-01", "2026-12-10", "2026-12-10")).toBe("past");
    expect(occupancyPhase("2026-01-01", "2026-12-11", "2026-12-10")).toBe("current");
    expect(occupancyPhase("2026-12-11", null, "2026-12-10")).toBe("upcoming");
  });

  it("computes today in the building's time zone", () => {
    const instant = new Date("2026-12-10T22:30:00Z"); // 01:30 next day in Kampala (UTC+3)
    expect(todayIn("Africa/Kampala", instant)).toBe("2026-12-11");
    expect(todayIn("UTC", instant)).toBe("2026-12-10");
  });

  it("validates IANA time zones and formats dates without shifting them", () => {
    expect(isValidTimeZone("Africa/Kampala")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(formatDate("2026-01-01")).toBe("1 Jan 2026");
  });
});
