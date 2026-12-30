// Synthetic data for the defense demo. Started by demo.mjs.
import { PEOPLE } from "./data.mjs";
import seed, { addPhone, login, post, sendReading } from "./seed";

await seed();
const patient = await login(PEOPLE.patient.username);
await post("/api/v1/patient/caregivers", { email: `${PEOPLE.caregiver.username}@local.invalid` }, patient);
const phone = await addPhone(patient);
const now = Date.now();
await sendReading(phone.device, phone.token, "demo-1", now - 400_000, "temperature", { celsius: 36.5 });
await sendReading(phone.device, phone.token, "demo-2", now - 300_000, "spo2", { spo2: 97 });
await sendReading(phone.device, phone.token, "demo-3", now - 200_000, "heart_rate", { bpm: 108 });
await sendReading(phone.device, phone.token, "demo-4", now - 60_000, "blood_pressure", { systolic: 184, diastolic: 102, pulse: 88 });
