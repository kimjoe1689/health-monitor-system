# Doctor advice on readings: design only

**Not implemented. Waiting for the adviser's confirmation**, because it widens the scope of the study: a doctor would write health advice that a patient reads, which the present research questions, consent form and ethics papers may not cover.

## Goal

A verified doctor with an active link to a patient writes advice on one reading, or on the readings as a whole. The patient sees who wrote it and when, and never confuses it with what the system generated.

## Two kinds of information

| | System-generated information | Doctor-provided recommendation |
| --- | --- | --- |
| Source | Rule set, same for all adults | One named doctor, for one patient |
| Heading on the page | "System-generated information" | "Doctor-provided recommendation" |
| Shows | Status, general range, rule version, "not a diagnosis" | Doctor's name, specialty, hospital, time, "edited" when it was changed |
| Look | Status badge | Own card with a person icon and border, never a status color |
| Can the doctor change it | No | Yes, as a new revision |

The system never writes, completes, translates or suggests the doctor's text. If there is no advice, the page says so.

## Who can do what

| Person | Write | Read |
| --- | --- | --- |
| Doctor, approved, active link | Own advice for this patient | Own advice, and advice by earlier doctors of the same patient (adviser to decide) |
| Doctor, approved, link ended | No | Own past advice (adviser to decide) |
| Doctor, not approved | No | No |
| Patient | No | All advice about themselves, with its history |
| Caregiver, active link | No | Same as the patient. The patient could turn this off (adviser to decide) |
| Study staff in the console | No | That advice exists, its author and time. Not the text, unless the protocol allows it |
| Anyone else | No | 404, the same answer as for advice that does not exist |

The server checks the approval and the link on **every** request, with the same function as the patient metrics (`doctorCanSee` / `DoctorCanSee`). A client-side check is only for display.

## Rules

1. Advice is never overwritten or deleted. A change is a new revision. Withdrawing is a revision too, and the page then shows "Withdrawn" with the time.
2. Advice on one reading stores its device id, event id and `payload_hash`, so it always points to the exact reading that the doctor saw. The reading must belong to this patient.
3. The stored event does not change. Research exports leave advice out.
4. The author and the time come from the session and the server clock, never from the request.
5. Text only, up to 2,000 characters, shown as plain text.
6. A change of medicine belongs in a prescription. The form says this and links to it.

## Tables

The same in SQLite and D1. They only add to the database.

```sql
CREATE TABLE doctor_advice (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_user_id INTEGER NOT NULL REFERENCES app_users(id),
  doctor_user_id INTEGER NOT NULL REFERENCES app_users(id),
  scope TEXT NOT NULL CHECK (scope IN ('reading', 'overall')),
  device_id TEXT, event_id TEXT, payload_hash TEXT,
  current_revision INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  CHECK ((scope = 'reading') = (event_id IS NOT NULL))
);
CREATE INDEX idx_advice_patient ON doctor_advice(patient_user_id, id DESC);

CREATE TABLE doctor_advice_revisions (
  advice_id INTEGER NOT NULL REFERENCES doctor_advice(id),
  revision INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('published', 'withdrawn')),
  body TEXT NOT NULL,
  doctor_name TEXT NOT NULL, specialty TEXT NOT NULL, hospital TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (advice_id, revision)
);
```

The doctor's name, specialty and hospital are copied into each revision, so a later change of the profile does not rewrite history. `rule_version` records which system status the doctor saw.

The existing tables use `ON DELETE CASCADE`. These do not, on purpose: deleting an account must not silently remove medical advice. How long advice is kept needs a decision.

## API

| Method and path | Who | Purpose |
| --- | --- | --- |
| `POST /api/v1/doctor/patients/{id}/advice` `{scope, device_id?, event_id?, body, request_id}` | Doctor | New advice. `request_id` makes a repeated tap one entry |
| `POST /api/v1/doctor/advice/{id}/revisions` `{state, body, base_revision}` | The author | Change or withdraw. 409 if someone changed it first |
| `GET /api/v1/doctor/patients/{id}/advice` | Doctor | List with revisions |
| `GET /api/v1/patient/advice`, `GET /api/v1/caregiver/advice?patient_user_id=` | healthApp | List |
| `GET /api/v1/h5/advice?patient_id=` | H5, Worker only | List |

Go and Worker return the same JSON and share contract tests. Lists are paged and load when the page opens, not on the 5 or 30 second refresh, so the daily D1 limit is safe.

## Audit

`access_audit` gets one row, in the same transaction as the change, for `advice.create`, `advice.revise`, `advice.withdraw` and `advice.read` by a doctor or staff member. It holds ids and the revision number, never the text.

## Risks

| Risk | Effect | Answer | What remains |
| --- | --- | --- | --- |
| Patient reads advice as emergency care | Delay in an emergency | Emergency notice next to advice; the page says that messages are not watched | Medium. Needs training and consent text |
| Patient takes system text for a doctor's opinion | False trust | Separate headings, cards and icons; test with users | Low to medium |
| A false doctor | Harmful advice | Only approved profiles; approval is by a person and is recorded | The licence check is manual |
| Stolen doctor account | False advice to many | Existing sign-in limits and session end; revisions show changes | Medium. Two-step sign-in is not there |
| Doctor sees a patient after the link ended | Privacy breach | Link checked on each request; test for it | Low |
| Advice outlives its reason | Old advice is followed | Date always shown; advice can be withdrawn | Medium |
| Advice on a wrong device reading | Wrong advice | Event id and hash are stored; invalid data is marked | Device accuracy is not yet validated |
| Doctor's liability and data law (RA 10173, licence rules) | Legal | Not a software question | **Open. Adviser and ethics board** |
| Study result is influenced | Bias in the comparison | Decide before data collection if advice is part of the intervention | **Open. Adviser** |

## Decisions needed first

1. Is this inside the approved scope, or future work?
2. Does the ethics approval and consent form cover advice from a doctor to a participant?
3. Who are the doctors, who checks their licences, and how fast must they react?
4. Do caregivers and earlier doctors read the text?
5. How long is advice kept, and what happens when a participant withdraws?

## Tests when it is built

Not approved, link ended and other patient's doctor are refused (read and write); caregiver reads but cannot write; a reading of another patient is refused; revisions stay complete; author and time cannot be set by the client; text with markup shows as text; exports do not change; both servers pass the same contract tests.
