import { randomToken, sha256Hex } from "./crypto";
import { auditStatement, type Actor } from "./security";
import { deviceByToken } from "./store";
import { nowNano } from "./time";

/** Who is asking to register: a signed-in app user, console staff, or nobody. */
export type Registrar = { kind: "client" | "console"; id: number; role: string } | null;

type Registered = { token: string; device_id: string } | { error: "login" | "forbidden" };

async function deviceOwner(db: D1Database, deviceID: string): Promise<{ owner: number | null } | null> {
  const row = await db.prepare("SELECT owner_user_id FROM devices WHERE device_id = ?").bind(deviceID).first<{ owner_user_id: number | null }>();
  return row ? { owner: row.owner_user_id === null ? null : Number(row.owner_user_id) } : null;
}

/** True when the caller holds a live token of this very device. */
export async function holdsDevice(db: D1Database, deviceID: string, deviceToken: string): Promise<boolean> {
  return deviceToken !== "" && (await deviceByToken(db, deviceToken)) === deviceID;
}

function insertToken(db: D1Database, hash: string, deviceID: string, at: string): D1PreparedStatement {
  return db.prepare("INSERT INTO device_tokens(token_hash, device_id, created_at) VALUES (?, ?, ?)").bind(hash, deviceID, at);
}

/**
 * A device id is an identifier, not a credential. A new device needs a signed-in
 * caller. An existing one needs its current token, its owner, or an administrator.
 */
export async function registerCollector(
  db: D1Database,
  deviceID: string,
  name: string,
  registrar: Registrar,
  deviceToken: string,
): Promise<Registered> {
  const holds = await holdsDevice(db, deviceID, deviceToken);
  // Same answer whether or not the id exists, so ids cannot be probed anonymously.
  if (!registrar && !holds) return { error: "login" };
  const token = randomToken();
  const hash = await sha256Hex(token);
  const at = nowNano();
  const actor: Actor = registrar ? { kind: registrar.kind, id: registrar.id } : { kind: "device", id: 0 };

  if (registrar && !(await deviceOwner(db, deviceID))) {
    const owner = registrar.kind === "client" ? registrar.id : null;
    // Only the request that created the row gets a token for it.
    const results = await db.batch([
      db
        .prepare("INSERT INTO devices(device_id, name, created_at, owner_user_id) VALUES (?, ?, ?, ?) ON CONFLICT(device_id) DO NOTHING")
        .bind(deviceID, name, at, owner),
      db
        .prepare("INSERT INTO device_tokens(token_hash, device_id, created_at) SELECT ?1, ?2, ?3 WHERE changes() = 1")
        .bind(hash, deviceID, at),
    ]);
    if (Number(results[1].meta?.changes ?? 0) === 1) {
      const after = [auditStatement(db, actor, "device.register", "device", deviceID, owner)];
      if (owner !== null) {
        after.push(
          db
            .prepare("INSERT INTO device_owners(device_id, patient_user_id, created_at) VALUES (?, ?, ?) ON CONFLICT(device_id) DO NOTHING")
            .bind(deviceID, owner, at),
        );
      }
      await db.batch(after);
      return { token, device_id: deviceID };
    }
  }

  const known = await deviceOwner(db, deviceID);
  if (!known) return { error: registrar ? "forbidden" : "login" };
  if (holds) {
    // The old token must still be live inside the batch, so two rotations of one token cannot both win.
    const old = await sha256Hex(deviceToken);
    const results = await db.batch([
      db.prepare("UPDATE device_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL").bind(at, old),
      db.prepare("INSERT INTO device_tokens(token_hash, device_id, created_at) SELECT ?1, ?2, ?3 WHERE changes() = 1").bind(hash, deviceID, at),
      auditStatement(db, actor, "device.token.rotate", "device", deviceID, known.owner),
    ]);
    return Number(results[1].meta?.changes ?? 0) === 1 ? { token, device_id: deviceID } : { error: "login" };
  }
  if (registrar?.kind === "client" && known.owner === registrar.id) {
    await db.batch([
      db.prepare("UPDATE device_tokens SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL").bind(at, deviceID),
      insertToken(db, hash, deviceID, at),
      auditStatement(db, actor, "device.token.renew", "device", deviceID, known.owner),
    ]);
    return { token, device_id: deviceID };
  }
  if (registrar?.kind === "console" && registrar.role === "admin") {
    await db.batch([insertToken(db, hash, deviceID, at), auditStatement(db, actor, "device.token.issue", "device", deviceID, known.owner)]);
    return { token, device_id: deviceID };
  }
  return { error: "forbidden" };
}

/**
 * Changes who owns the device from now on. Readings already stored keep the
 * owner they were stored with. The one exception is the first owner a device
 * ever gets: readings nobody owned yet become theirs.
 */
export async function changeOwner(db: D1Database, actor: Actor, deviceID: string, ownerID: number, keepToken = ""): Promise<"missing" | "ok"> {
  const known = await deviceOwner(db, deviceID);
  if (!known) return "missing";
  if (known.owner === ownerID) return "ok";
  const now = nowNano();
  const never = `NOT EXISTS (SELECT 1 FROM device_owners WHERE device_id = ?2)
    AND NOT EXISTS (SELECT 1 FROM access_audit WHERE subject_type = 'device' AND subject_id = ?2
      AND action IN ('device.bind', 'device.transfer', 'device.unbind'))`;
  // Whoever held a token under the last owner could otherwise take the device back.
  const cut =
    known.owner === null && keepToken === ""
      ? []
      : [
          db
            .prepare("UPDATE device_tokens SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL AND token_hash <> ?")
            .bind(now, deviceID, keepToken === "" ? "" : await sha256Hex(keepToken)),
          db.prepare("UPDATE pairing_codes SET used_at = ? WHERE device_id = ? AND used_at IS NULL").bind(now, deviceID),
        ];
  await db.batch([
    ...cut,
    db.prepare(`UPDATE events SET owner_user_id = ?1 WHERE device_id = ?2 AND owner_user_id IS NULL AND ${never}`).bind(ownerID, deviceID),
    db.prepare("UPDATE devices SET owner_user_id = ? WHERE device_id = ?").bind(ownerID, deviceID),
    db
      .prepare(`INSERT INTO device_owners(device_id, patient_user_id, created_at) VALUES (?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET patient_user_id = excluded.patient_user_id`)
      .bind(deviceID, ownerID, now),
    auditStatement(
      db,
      actor,
      known.owner === null ? "device.bind" : "device.transfer",
      "device",
      deviceID,
      ownerID,
      known.owner === null ? "" : `previous_owner=${known.owner}`,
    ),
  ]);
  return "ok";
}

/** The owner can always confirm. Anyone else has to hold the collector itself. */
export async function bindOwn(
  db: D1Database,
  userID: number,
  deviceID: string,
  deviceToken: string,
): Promise<"missing" | "forbidden" | "ok"> {
  const known = await deviceOwner(db, deviceID);
  if (!known) return "missing";
  if (known.owner !== userID && !(await holdsDevice(db, deviceID, deviceToken))) return "forbidden";
  return changeOwner(db, { kind: "client", id: userID }, deviceID, userID, deviceToken);
}

/** Stops uploads and ownership. Stored readings stay with the owner. */
export async function unbindOwn(db: D1Database, userID: number, deviceID: string): Promise<"forbidden" | "ok"> {
  const known = await deviceOwner(db, deviceID);
  if (!known || known.owner !== userID) return "forbidden";
  await db.batch([
    db.prepare("UPDATE devices SET owner_user_id = NULL WHERE device_id = ? AND owner_user_id = ?").bind(deviceID, userID),
    db.prepare("DELETE FROM device_owners WHERE device_id = ? AND patient_user_id = ?").bind(deviceID, userID),
    db.prepare("UPDATE device_tokens SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL").bind(nowNano(), deviceID),
    db.prepare("UPDATE pairing_codes SET used_at = ? WHERE device_id = ? AND used_at IS NULL").bind(nowNano(), deviceID),
    auditStatement(db, { kind: "client", id: userID }, "device.unbind", "device", deviceID, userID),
  ]);
  return "ok";
}

export async function revokeTokens(db: D1Database, actor: Actor, deviceID: string): Promise<number | null> {
  const known = await deviceOwner(db, deviceID);
  if (!known) return null;
  const results = await db.batch([
    db.prepare("UPDATE device_tokens SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL").bind(nowNano(), deviceID),
    auditStatement(db, actor, "device.token.revoke", "device", deviceID, known.owner),
  ]);
  return Number(results[0].meta?.changes ?? 0);
}
