# Defense demo: Mobile H5 Client

About six minutes. Use synthetic accounts only.

## Prepare

- Start the local copy with synthetic data: `npm run demo` in the folder `worker` (Ctrl+C stops it). Use the deployed site only after the owner has approved the release.
- Open H5 on a phone or in a 390 × 844 browser window. Open the dashboard on the computer.
- Charge the blood pressure monitor and open healthApp on the Android phone.
- Keep the screenshots in Appendix A ready in case the network fails.

## Script

| Time | Show | Say |
| --- | --- | --- |
| 0:00 | System diagram | "The device sends a reading by Bluetooth to healthApp. healthApp sends it to the server. Patients and caregivers read it on this web page." |
| 0:45 | Sign in, Home | "The page is separate from the research dashboard. A patient sees only their own data." |
| 1:30 | Take a measurement in healthApp, then Monitoring | "The page asks the server every 30 seconds. It shows when the reading was taken and when the server received it. It is not a live signal." |
| 2:45 | Trends, History | "The patient can look at 7, 30 or 90 days and filter the records." |
| 3:30 | Medications | "The doctor's wording is shown as written. The system does not guess a time and does not decide that a dose was missed." |
| 4:15 | Caregiver account | "The patient chooses the caregivers. When the patient removes one, the server refuses the next request." |
| 5:00 | Profile, Sign out | "Sign-out ends the session on the server. No health data stays on the phone." |
| 5:30 | Limits | "The page does not diagnose and does not replace emergency care." |

## Likely questions

**Is this real time?** No. The page checks every 30 seconds while it is open, and a reading can arrive later if the phone was offline. The page marks late readings.

**Why not connect the browser to the device?** Safari on iPhone does not support Web Bluetooth. healthApp already collects the data and keeps it while offline.

**How is one patient kept from another patient's data?** The server checks the signed-in account and the caregiver link on every request. Automated tests cover both.

**Was it tested on an iPhone?** Only in a WebKit browser that emulates one. A test on a real iPhone is still to be done. Change this answer when it has been done.

**Is it compliant with the Data Privacy Act?** We used the Act as a checklist. No formal assessment or certification has been made.

**Can it detect an emergency?** No.

**What happens if the network fails?** The page says it is offline and loads again when the connection returns. healthApp keeps readings until it can send them.
