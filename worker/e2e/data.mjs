// Synthetic people and passwords for the local test database only.
import { tmpdir } from "node:os";
import { join } from "node:path";

export const PORT = Number(process.env.H5_E2E_PORT ?? 8799);
/** Emptied at each start. Holds nothing but this test database. */
export const STATE = join(tmpdir(), `h5-e2e-${PORT}`);
export const BASE = `http://127.0.0.1:${PORT}`;
export const ADMIN = { username: "admin", password: "local-e2e-admin-1" };
export const PASSWORD = "local-e2e-user-1";
export const PEOPLE = {
  patient: { username: "patient1", name: "Demo Patient A", role: "patient" },
  empty: { username: "patient2", name: "Demo Patient B", role: "patient" },
  caregiver: { username: "caregiver1", name: "Demo Caregiver A", role: "caregiver" },
  doctor: { username: "doctor1", name: "Demo Doctor A", role: "doctor" },
};
