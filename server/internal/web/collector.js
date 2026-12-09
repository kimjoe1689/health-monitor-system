// Browser Bluetooth collector helpers. Classic script: window.BylwCollector.
// The same file is require()-able from Node tests.
(function (root, factory) {
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.BylwCollector = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var SCHEMA = "bylw-measure/1";
  var SKEW_MS = 3 * 24 * 60 * 60 * 1000;
  var RING_SERVICE_V1 = "6e40fff0-b5a3-f393-e0a9-e50e24dcca9e";
  var RING_SERVICE_V2 = "de5bf728-d711-4e47-af26-65e3012a5dc7";
  var RING_NAME_PREFIXES = ["R02", "R03", "R05", "R06", "R07", "R09", "R10", "R12", "Smart Ring", "SMART RING", "smart ring", "SmartRing", "COLMI", "Colmi", "QRing", "Q Ring"];

  function isSmartRingName(name) {
    var text = String(name || "").trim();
    if (/^(R02|R03|R05|R06|R07|R09|R10|R12)(_|$)/.test(text)) return true;
    var folded = text.toLowerCase();
    return folded === "smart ring" || folded.indexOf("smart ring ") === 0 || folded.indexOf("smartring") === 0 || folded.indexOf("colmi") === 0 || folded.indexOf("qring") === 0 || folded.indexOf("q ring") === 0;
  }

  function bluetoothRequest() {
    var filters = [
      { services: ["heart_rate"] },
      { services: ["blood_pressure"] },
      { services: [RING_SERVICE_V1] },
      { services: [RING_SERVICE_V2] }
    ];
    for (var i = 0; i < RING_NAME_PREFIXES.length; i++) filters.push({ namePrefix: RING_NAME_PREFIXES[i] });
    return {
      filters: filters,
      optionalServices: ["heart_rate", "blood_pressure", "device_information", RING_SERVICE_V1, RING_SERVICE_V2]
    };
  }

  function parseHeartRate(bytes) {
    if (!bytes || !bytes.length) throw new Error("empty heart rate packet");
    var flags = bytes[0] & 0xff;
    var offset = 1;
    var uint16 = (flags & 0x01) !== 0;
    var bpm;
    if (uint16) {
      need(bytes, offset, 2);
      bpm = u16(bytes, offset);
      offset += 2;
    } else {
      need(bytes, offset, 1);
      bpm = bytes[offset] & 0xff;
      offset += 1;
    }
    var contactBits = (flags >> 1) & 0x03;
    var contact = contactBits === 2 ? "not_detected" : contactBits === 3 ? "detected" : "unsupported";
    var energy = null;
    if ((flags & 0x08) !== 0) {
      need(bytes, offset, 2);
      energy = u16(bytes, offset);
      offset += 2;
    }
    var rr = [];
    if ((flags & 0x10) !== 0) {
      while (offset + 1 < bytes.length) {
        rr.push((u16(bytes, offset) * 1000) / 1024);
        offset += 2;
      }
    }
    return { bpm: bpm, valueIsUint16: uint16, sensorContact: contact, energyExpendedKj: energy, rrIntervalsMs: rr };
  }

  function parseBloodPressure(bytes) {
    var offset = 0;
    function u8() {
      need(bytes, offset, 1);
      return bytes[offset++] & 0xff;
    }
    function u16le() {
      need(bytes, offset, 2);
      var value = u16(bytes, offset);
      offset += 2;
      return value;
    }
    var flags = u8();
    var unit = (flags & 0x01) === 0 ? "mmHg" : "kPa";
    var systolic = finiteSfloat(u16le(), "systolic");
    var diastolic = finiteSfloat(u16le(), "diastolic");
    var mean = finiteSfloat(u16le(), "mean_arterial");
    var timestamp = null;
    var deviceTime = null;
    if ((flags & 0x02) !== 0) {
      var year = u16le();
      var month = u8();
      var day = u8();
      var hour = u8();
      var minute = u8();
      var second = u8();
      deviceTime = pad(year, 4) + "-" + pad(month, 2) + "-" + pad(day, 2) + "T" + pad(hour, 2) + ":" + pad(minute, 2) + ":" + pad(second, 2);
      var probe = new Date(year, month - 1, day);
      var valid = year >= 1 && probe.getFullYear() === year && probe.getMonth() === month - 1 && probe.getDate() === day && hour <= 23 && minute <= 59 && second <= 59;
      if (valid) timestamp = new Date(year, month - 1, day, hour, minute, second);
    }
    var pulse = null;
    if ((flags & 0x04) !== 0) pulse = finiteSfloat(u16le(), "pulse");
    var userId = null;
    if ((flags & 0x08) !== 0) userId = u8();
    var status = null;
    if ((flags & 0x10) !== 0) status = u16le();
    return { unit: unit, systolic: systolic, diastolic: diastolic, meanArterial: mean, pulse: pulse, userId: userId, status: status, timestamp: timestamp, deviceTime: deviceTime };
  }

  function measurementValues(kind, bytes) {
    if (kind === "heart_rate") {
      var hr = parseHeartRate(bytes);
      var values = { bpm: hr.bpm, format: hr.valueIsUint16 ? "uint16" : "uint8", sensor_contact: hr.sensorContact, raw: hex(bytes) };
      if (hr.energyExpendedKj != null) values.energy_expended_kj = hr.energyExpendedKj;
      if (hr.rrIntervalsMs.length) values.rr_intervals_ms = hr.rrIntervalsMs;
      return { sensorKind: "heart_rate", measurementType: "heart_rate", unit: "bpm", values: values, deviceTime: null, timestamp: null };
    }
    if (kind === "blood_pressure") {
      var bp = parseBloodPressure(bytes);
      var bpValues = {
        systolic: bp.systolic,
        diastolic: bp.diastolic,
        mean_arterial: bp.meanArterial,
        timestamp_from_device: false,
      };
      if (bp.pulse != null) bpValues.pulse = bp.pulse;
      if (bp.userId != null) bpValues.user_id = bp.userId;
      if (bp.status != null) bpValues.status = bp.status;
      if (bp.deviceTime) bpValues.device_time = bp.deviceTime;
      return { sensorKind: "blood_pressure", measurementType: "blood_pressure", unit: bp.unit, values: bpValues, deviceTime: bp.deviceTime, timestamp: bp.timestamp };
    }
    throw new Error("unsupported measurement");
  }

  function prepareMeasurement(kind, bytes, now) {
    var parsed = measurementValues(kind, bytes);
    var wall = chooseWall(parsed.timestamp, now || new Date());
    parsed.values.timestamp_from_device = !!(parsed.timestamp && wall === rfc3339(parsed.timestamp));
    return { sensorKind: parsed.sensorKind, measurementType: parsed.measurementType, unit: parsed.unit, values: parsed.values, wallTime: wall };
  }

  function chooseWall(timestamp, now) {
    var receive = now || new Date();
    if (timestamp && Math.abs(timestamp.getTime() - receive.getTime()) <= SKEW_MS) return rfc3339(timestamp);
    return rfc3339(receive);
  }

  function buildEvent(spec) {
    var wall = spec.wallTime == null ? null : String(spec.wallTime);
    return {
      schema_version: SCHEMA,
      event_id: spec.eventId,
      device_id: spec.deviceId,
      session_id: spec.sessionId,
      sensor_address: spec.sensorAddress,
      sensor_kind: spec.sensorKind,
      sensor_model: String(spec.sensorModel || "Web Bluetooth").slice(0, 80),
      measurement_type: spec.measurementType,
      unit: spec.unit,
      monotonic_us: spec.monotonicUs,
      wall_time_utc: wall,
      clock_state: wall ? "NTP_SYNCED" : "UNSET",
      operating_state: "NOMINAL",
      values: spec.values || {},
    };
  }

  function canonicalJSON(event) {
    var values = encodeValue(event.values);
    var parts = [
      ["clock_state", jsonString(event.clock_state)],
      ["device_id", jsonString(event.device_id)],
      ["event_id", jsonString(event.event_id)],
      ["measurement_type", jsonString(event.measurement_type)],
      ["monotonic_us", String(event.monotonic_us)],
      ["operating_state", jsonString(event.operating_state)],
      ["schema_version", jsonString(event.schema_version)],
      ["sensor_address", jsonString(event.sensor_address)],
      ["sensor_kind", jsonString(event.sensor_kind)],
      ["sensor_model", jsonString(event.sensor_model)],
      ["session_id", jsonString(event.session_id)],
      ["unit", jsonString(event.unit)],
      ["values", values],
      ["wall_time_utc", event.wall_time_utc == null ? "null" : jsonString(event.wall_time_utc)],
    ];
    var body = "{";
    for (var i = 0; i < parts.length; i++) {
      if (i) body += ",";
      body += jsonString(parts[i][0]) + ":" + parts[i][1];
    }
    return body + "}";
  }

  function payloadHash(event) {
    var body = canonicalJSON(event);
    var subtle = globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle) return Promise.reject(new Error("sha256 unavailable"));
    return subtle.digest("SHA-256", new TextEncoder().encode(body)).then(function (buf) {
      var bytes = new Uint8Array(buf);
      var hexOut = "";
      for (var i = 0; i < bytes.length; i++) hexOut += hexByte(bytes[i]);
      return { hash: hexOut, canonical: body };
    });
  }

  function sanitizeToken(value, fallback) {
    var cleaned = String(value || "").replace(/[^A-Za-z0-9._-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
    if (!cleaned) cleaned = fallback;
    return cleaned.slice(0, 128);
  }

  function createSyncQueue(options) {
    var send = options.send;
    var maxQueue = options.maxQueue || 500;
    var maxAttempts = options.maxAttempts == null ? 5 : options.maxAttempts;
    var delay = options.delay || function () { return Promise.resolve(); };
    var onChange = options.onChange || function () {};
    var pending = [];
    var seen = Object.create(null);
    var inflight = false;
    var running = false;
    var stats = { stored: 0, duplicate: 0, conflict: 0, failed: 0, overflow: 0 };
    var idleWait = [];

    function queued() { return pending.length + (inflight ? 1 : 0); }
    function snapshot() {
      return { stored: stats.stored, duplicate: stats.duplicate, conflict: stats.conflict, failed: stats.failed, overflow: stats.overflow, queued: queued() };
    }
    function changed() { onChange(snapshot()); }
    function settle() {
      if (queued() === 0 && !running) {
        var waiters = idleWait.splice(0);
        waiters.forEach(function (fn) { fn(snapshot()); });
      }
    }
    function enqueue(item) {
      if (!item || !item.event_id) return false;
      if (seen[item.event_id]) return false;
      if (pending.length >= maxQueue) {
        var dropped = pending.shift();
        delete seen[dropped.event_id];
        stats.overflow += 1;
      }
      seen[item.event_id] = true;
      pending.push(item);
      changed();
      kick();
      return true;
    }
    function kick() {
      if (running) return;
      running = true;
      work().then(function () {
        running = false;
        if (pending.length) kick();
        else settle();
      }, function () {
        running = false;
        settle();
      });
    }
    function work() {
      function next() {
        if (!pending.length) return Promise.resolve();
        var item = pending.shift();
        inflight = true;
        changed();
        var attempt = 0;
        function finish() {
          delete seen[item.event_id];
          inflight = false;
          changed();
          return next();
        }
        function tryOnce() {
          attempt += 1;
          return Promise.resolve().then(function () { return send(item); }).then(function (response) {
            var status = response && typeof response.status === "number" ? response.status : 0;
            if (status === 503 || status === 0) {
              if (attempt >= maxAttempts) {
                stats.failed += 1;
                return finish();
              }
              return Promise.resolve(delay(attempt)).then(tryOnce);
            }
            if (status === 201) stats.stored += 1;
            else if (status === 200) stats.duplicate += 1;
            else if (status === 409) stats.conflict += 1;
            else stats.failed += 1;
            return finish();
          }, function () {
            if (attempt >= maxAttempts) {
              stats.failed += 1;
              return finish();
            }
            return Promise.resolve(delay(attempt)).then(tryOnce);
          });
        }
        return tryOnce();
      }
      return next();
    }
    function idle() {
      if (queued() === 0 && !running) return Promise.resolve(snapshot());
      return new Promise(function (resolve) { idleWait.push(resolve); });
    }
    return { enqueue: enqueue, snapshot: snapshot, idle: idle };
  }

  function decodeSfloat(raw) {
    var word = raw & 0xffff;
    if (word === 0x07ff || word === 0x0800 || word === 0x0801) return null;
    if (word === 0x07fe) return Infinity;
    if (word === 0x0802) return -Infinity;
    var mantissa = word & 0x0fff;
    if (mantissa >= 0x0800) mantissa -= 0x1000;
    var exponent = (word >> 12) & 0x0f;
    if (exponent >= 0x08) exponent -= 0x10;
    return mantissa * Math.pow(10, exponent);
  }

  function finiteSfloat(raw, field) {
    var value = decodeSfloat(raw);
    if (value == null || !isFinite(value)) throw new Error("blood pressure " + field + " is not a finite SFLOAT");
    return value;
  }

  function encodeValue(value) {
    if (value == null) return "null";
    if (typeof value === "string") return jsonString(value);
    if (typeof value === "boolean") return value ? "true" : "false";
    if (typeof value === "number") return encodeNumber(value);
    if (Array.isArray(value)) {
      var items = "";
      for (var i = 0; i < value.length; i++) {
        if (i) items += ",";
        items += encodeValue(value[i]);
      }
      return "[" + items + "]";
    }
    if (typeof value === "object") {
      var keys = Object.keys(value).sort();
      var body = "";
      for (var k = 0; k < keys.length; k++) {
        if (k) body += ",";
        body += jsonString(keys[k]) + ":" + encodeValue(value[keys[k]]);
      }
      return "{" + body + "}";
    }
    throw new Error("unsupported value");
  }

  function encodeNumber(n) {
    if (!isFinite(n)) throw new Error("values cannot contain NaN or infinity");
    if (Math.abs(n) < 1e15 && n === Math.trunc(n)) return String(Math.trunc(n));
    var text = n.toFixed(4);
    if (text === "-0.0000") return "0.0000";
    return text;
  }

  function jsonString(value) {
    return JSON.stringify(String(value))
      .replace(/&/g, "\\u0026")
      .replace(/</g, "\\u003c")
      .replace(/>/g, "\\u003e")
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029");
  }

  function rfc3339(date) {
    return new Date(date.getTime()).toISOString().replace(/\.\d{3}Z$/, "Z");
  }

  function u16(bytes, offset) {
    return (bytes[offset] & 0xff) | ((bytes[offset + 1] & 0xff) << 8);
  }

  function need(bytes, offset, count) {
    if (offset + count > bytes.length) throw new Error("truncated packet");
  }

  function pad(value, width) {
    var text = String(value);
    while (text.length < width) text = "0" + text;
    return text;
  }

  function hexByte(value) {
    var text = (value & 0xff).toString(16);
    return text.length === 1 ? "0" + text : text;
  }

  function hex(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i++) out += hexByte(bytes[i]);
    return out;
  }

  return {
    SCHEMA: SCHEMA,
    SKEW_MS: SKEW_MS,
    parseHeartRate: parseHeartRate,
    parseBloodPressure: parseBloodPressure,
    measurementValues: measurementValues,
    prepareMeasurement: prepareMeasurement,
    chooseWall: chooseWall,
    buildEvent: buildEvent,
    canonicalJSON: canonicalJSON,
    payloadHash: payloadHash,
    isSmartRingName: isSmartRingName,
    bluetoothRequest: bluetoothRequest,
    sanitizeToken: sanitizeToken,
    createSyncQueue: createSyncQueue,
    rfc3339: rfc3339,
  };
});
