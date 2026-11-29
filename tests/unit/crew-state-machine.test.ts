import { describe, expect, it } from "vitest";
import { Status } from "@prisma/client";
import { InvalidStateTransitionError, transition } from "@/lib/issues/stateMachine";

describe("G03: State machine FIELD actor transitions", () => {
  const fieldActor = { id: "crew-user-1", role: "FIELD" as const };

  it("allows FIELD to record CREW_ARRIVED without changing status", () => {
    const res = transition(
      { id: "iss-1", status: Status.ASSIGNED },
      "CREW_ARRIVED",
      fieldActor,
      { note: "Arrived (10m)" }
    );
    expect(res.toStatus).toBe(Status.ASSIGNED);
    expect(res.actionLogData.action).toBe("CREW_ARRIVED");
  });

  it("allows FIELD to START_WORK from ASSIGNED -> IN_PROGRESS", () => {
    const res = transition(
      { id: "iss-1", status: Status.ASSIGNED },
      "START_WORK",
      fieldActor
    );
    expect(res.toStatus).toBe(Status.IN_PROGRESS);
  });

  it("requires FIELD CLAIM_FIX to be from IN_PROGRESS and within 75m", () => {
    expect(() =>
      transition(
        { id: "iss-1", status: Status.ASSIGNED },
        "CLAIM_FIX",
        fieldActor,
        { evidence: { role: "CLAIM_FIX", distanceM: 10 } }
      )
    ).toThrow(InvalidStateTransitionError);

    expect(() =>
      transition(
        { id: "iss-1", status: Status.IN_PROGRESS },
        "CLAIM_FIX",
        fieldActor,
        { evidence: { role: "CLAIM_FIX", distanceM: 90 } }
      )
    ).toThrow(InvalidStateTransitionError);

    const ok = transition(
      { id: "iss-1", status: Status.IN_PROGRESS },
      "CLAIM_FIX",
      fieldActor,
      { evidence: { role: "CLAIM_FIX", distanceM: 25 } }
    );
    expect(ok.toStatus).toBe(Status.CLAIMED_FIXED);
  });

  it("allows FIELD CREW_BLOCKED with note and blocks FIELD from CONFIRM, REJECT, VERIFY_FIX", () => {
    expect(() =>
      transition({ id: "iss-1", status: Status.ASSIGNED }, "CREW_BLOCKED", fieldActor, {})
    ).toThrow(InvalidStateTransitionError);

    const blocked = transition(
      { id: "iss-1", status: Status.ASSIGNED },
      "CREW_BLOCKED",
      fieldActor,
      { note: "Blocked access" }
    );
    expect(blocked.toStatus).toBe(Status.ASSIGNED);

    expect(() =>
      transition({ id: "iss-1", status: Status.OPEN }, "CONFIRM", fieldActor)
    ).toThrow(InvalidStateTransitionError);

    expect(() =>
      transition({ id: "iss-1", status: Status.OPEN }, "REJECT", fieldActor, { note: "no" })
    ).toThrow(InvalidStateTransitionError);

    expect(() =>
      transition({ id: "iss-1", status: Status.CLAIMED_FIXED }, "VERIFY_FIX", fieldActor, {
        verification: { sumFixedWeights: 2.0 },
      })
    ).toThrow(InvalidStateTransitionError);
  });
});
