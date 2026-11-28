// node scripts/check-timezone.ts
import assert from "node:assert/strict"
import { offsetOf, zoneFromOffsets } from "../lib/timezone.ts"

const jan = new Date("2026-01-15T12:00:00Z")
assert.equal(offsetOf("Asia/Kolkata", jan), 330)
assert.equal(offsetOf("UTC", jan), 0)
assert.equal(offsetOf("America/New_York", jan), -300)
// +0530 and +05:30 are the same offset and outvote UTC stamps from remote APIs.
assert.equal(offsetOf(zoneFromOffsets([{ offset: "+05:30", n: 3 }, { offset: "+00:00", n: 4 }, { offset: "+0530", n: 2 }], "UTC", jan), jan), 330)
// The system zone is kept when it agrees.
assert.equal(zoneFromOffsets([{ offset: "+05:30", n: 9 }], "Asia/Kolkata", jan), "Asia/Kolkata")
assert.equal(zoneFromOffsets([{ offset: "-05:00", n: 9 }], "America/New_York", jan), "America/New_York")
// Nothing printed: system zone.
assert.equal(zoneFromOffsets([], "Europe/Berlin", jan), "Europe/Berlin")
assert.equal(zoneFromOffsets([{ offset: "junk", n: 5 }], "Europe/Berlin", jan), "Europe/Berlin")
console.log("timezone: 8 checks passed")
