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

  var AUTO_REFRESH_MS = 5000;

  function shouldAutoRefresh(opts) {
    opts = opts || {};
    return !!(opts.loggedIn && !opts.hidden && !opts.modal && !opts.editing && !opts.busy);
  }

  // Every refresh reads some 400 database rows, and the hosted database has a daily limit.
  // A page that nobody uses and that gets no new reading asks once a minute.
  function refreshDue(now, lastActive, lastRefresh) {
    return now - lastActive < 120000 || now - lastRefresh >= 60000;
  }

  function autoRefreshView(view) {
    // Research and reconciliation reread the whole event history. Refresh them on open, not every 5 seconds.
    if (view === "settings" || view === "exports" || view === "collect" || view === "research" || view === "reconcile") return "";
    return view || "overview";
  }

  function matchLocale(tags) {
    var supported = ["zh-CN", "zh-TW", "en", "es", "fr", "de", "ja", "ko", "pt", "ru", "ar", "hi", "fil"];
    var list = Array.isArray(tags) ? tags : [tags];
    for (var i = 0; i < list.length; i++) {
      var tag = String(list[i] || "").trim().toLowerCase().replace(/_/g, "-");
      if (!tag || tag === "*") continue;
      for (var exact = 0; exact < supported.length; exact++) {
        if (supported[exact].toLowerCase() === tag) return supported[exact];
      }
      var parts = tag.split("-");
      if (parts[0] === "zh") {
        var traditional = false;
        for (var sub = 1; sub < parts.length; sub++) {
          if (parts[sub] === "hant" || parts[sub] === "tw" || parts[sub] === "hk" || parts[sub] === "mo") traditional = true;
        }
        return traditional ? "zh-TW" : "zh-CN";
      }
      if (parts[0] === "tl" || parts[0] === "fil") return "fil";
      for (var base = 0; base < supported.length; base++) {
        if (supported[base].toLowerCase() === parts[0]) return supported[base];
      }
    }
    return "";
  }

  function isSmartRingName(name) {
    var text = String(name || "").trim();
    if (/^(R02|R03|R05|R06|R07|R09|R10|R12)(_|$)/.test(text)) return true;
    var folded = text.toLowerCase();
    return folded === "smart ring" || folded.indexOf("smart ring ") === 0 || folded.indexOf("smartring") === 0 || folded.indexOf("colmi") === 0 || folded.indexOf("qring") === 0 || folded.indexOf("q ring") === 0;
  }

  // A reading value must be a real number. Number(null) and Number("") are 0,
  // which would turn a missing SpO2 or pulse into a critical reading.
  function readingNumber(value) {
    if (typeof value === "number") return isFinite(value) ? value : NaN;
    if (typeof value === "string" && value.trim() !== "") {
      var parsed = Number(value);
      return isFinite(parsed) ? parsed : NaN;
    }
    return NaN;
  }

  // Thresholds are for adults. Sex is recorded with the profile but the
  // thresholds used here do not differ by sex. For someone under 18 the adult
  // thresholds do not apply, so the reading is marked "unrated" instead.
  function interpretReading(event, profile) {
    var values = event && event.values ? event.values : {};
    var type = event && event.measurement_type;
    var rawAge = profile ? readingNumber(profile.ageYears) : NaN;
    var age = rawAge > 0 ? rawAge : 0;
    var ageKnown = age > 0;
    var older = age >= 65;
    var level = "";
    var range = "";
    if (type === "blood_pressure") {
      var sys = readingNumber(values.systolic);
      var dia = readingNumber(values.diastolic);
      if (isNaN(sys) || isNaN(dia)) return null;
      var sysHigh = older ? 150 : 140;
      range = "90–" + (sysHigh - 1) + " / <90 mmHg";
      if (sys >= 180 || dia >= 120 || sys < 80) level = "critical";
      else if (sys >= sysHigh || dia >= 90 || sys < 90) level = "attention";
      else level = "normal";
    } else if (type === "heart_rate") {
      var bpm = readingNumber(values.bpm);
      if (isNaN(bpm)) return null;
      var bpmHigh = older ? 90 : 100;
      range = "50–" + bpmHigh + " bpm";
      if (bpm < 40 || bpm > 150) level = "critical";
      else if (bpm < 50 || bpm > bpmHigh) level = "attention";
      else level = "normal";
    } else if (type === "spo2") {
      var spo2 = readingNumber(values.spo2);
      if (isNaN(spo2)) return null;
      range = "≥95 %";
      if (spo2 < 90) level = "critical";
      else if (spo2 < 95) level = "attention";
      else level = "normal";
    } else if (type === "temperature") {
      var celsius = readingNumber(values.celsius);
      if (isNaN(celsius)) return null;
      range = "35.6–37.7 °C";
      if (celsius >= 39.5 || celsius <= 35) level = "critical";
      else if (celsius >= 37.8 || celsius <= 35.5) level = "attention";
      else level = "normal";
    } else return null;
    if (ageKnown && age < 18) return { level: "unrated", recommendation: "unrated", range: "", ageKnown: true };
    return { level: level, recommendation: level, range: range, ageKnown: ageKnown };
  }

  function iso25010() {
    return [
      { id: "functional", evidence: "rq1" },
      { id: "performance", evidence: "events" },
      { id: "compatibility", evidence: "ble" },
      { id: "usability", evidence: "rq4" },
      { id: "reliability", evidence: "rq3" },
      { id: "security", evidence: "auth" },
      { id: "maintainability", evidence: "tests" },
      { id: "portability", evidence: "clients" }
    ];
  }

  function isHeartRateName(name) {
    var text = String(name || "").toUpperCase();
    var compact = text.replace(/[^A-Z0-9]/g, "");
    return compact.indexOf("H303") >= 0 || text.indexOf("MAGENE") >= 0 || text.indexOf("HRM") >= 0 || text.indexOf("MHR") === 0;
  }

  function isBloodPressureName(name) {
    var text = String(name || "");
    var upper = text.toUpperCase();
    return upper.indexOf("YE680") >= 0 || upper.indexOf("YUWELL") >= 0 || text.indexOf("血压") >= 0;
  }

  function isHealthDeviceName(name) {
    return isBloodPressureName(name) || isHeartRateName(name) || isSmartRingName(name);
  }

  // Order for the device list: health devices connected before (most recent
  // first), then other health devices (strongest signal first), then every
  // other device. Each item is { id, name, known, lastAt, rssi, health }.
  // `health` may be omitted; the name decides it then.
  function orderBleDevices(items) {
    function group(item) {
      var health = item.health != null ? !!item.health : isHealthDeviceName(item.name);
      if (health && item.known) return 0;
      if (health) return 1;
      return 2;
    }
    return (items || []).map(function (item, index) { return { item: item, group: group(item), index: index }; })
      .sort(function (a, b) {
        if (a.group !== b.group) return a.group - b.group;
        if (a.group === 0) {
          var at = (Number(b.item.lastAt) || 0) - (Number(a.item.lastAt) || 0);
          if (at) return at;
        }
        var ra = isFinite(Number(a.item.rssi)) && a.item.rssi != null ? Number(a.item.rssi) : -999;
        var rb = isFinite(Number(b.item.rssi)) && b.item.rssi != null ? Number(b.item.rssi) : -999;
        if (ra !== rb) return rb - ra;
        return a.index - b.index;
      })
      .map(function (entry) { return entry.item; });
  }

  function bluetoothRequest() {
    // Chrome applies namePrefix and service filters to the advertising packet only.
    // H303 often puts "H303" / "Magene" and the Heart Rate UUID in the scan response,
    // so a filter list hides the strap. Show every nearby device and subscribe after connect.
    return {
      acceptAllDevices: true,
      optionalServices: ["heart_rate", "0000180d-0000-1000-8000-00805f9b34fb", "blood_pressure", "device_information", RING_SERVICE_V1, RING_SERVICE_V2, "6e400002-b5a3-f393-e0a9-e50e24dcca9e", "6e400003-b5a3-f393-e0a9-e50e24dcca9e", "de5bf729-d711-4e47-af26-65e3012a5dc7", "de5bf72a-d711-4e47-af26-65e3012a5dc7"]
    };
  }

  function ringCommand(contents) {
    var packet = [];
    var sum = 0;
    for (var i = 0; i < 16; i++) {
      var byte = i < contents.length ? (contents[i] & 0xff) : 0;
      packet.push(byte);
      if (i < 15) sum = (sum + byte) & 0xff;
    }
    packet[15] = sum;
    return packet;
  }

  function ringChecksum(packet) {
    if (!packet || packet.length !== 16) return false;
    var sum = 0;
    for (var i = 0; i < 15; i++) sum = (sum + (packet[i] & 0xff)) & 0xff;
    return sum === (packet[15] & 0xff);
  }

  function decimalByte(value) {
    var n = value % 100;
    return ((Math.floor(n / 10) << 4) | (n % 10)) & 0xff;
  }

  function bcdByte(byte) {
    var hi = (byte >> 4) & 0x0f;
    var lo = byte & 0x0f;
    if (hi > 9 || lo > 9) return null;
    return hi * 10 + lo;
  }

  function ringSetTime(date) {
    var wall = date || new Date();
    return ringCommand([0x01, decimalByte(wall.getFullYear()), decimalByte(wall.getMonth() + 1), decimalByte(wall.getDate()), decimalByte(wall.getHours()), decimalByte(wall.getMinutes()), decimalByte(wall.getSeconds())]);
  }

  function ringStartHeartRate() { return ringCommand([0x69, 0x01, 0x01]); }
  function ringContinueHeartRate() { return ringCommand([0x1e, 0x03]); }
  function ringSyncActivity(daysAgo) { return ringCommand([0x43, daysAgo & 0xff, 0x0f, 0x00, 0x5f, 0x01]); }
  function ringSyncHeartRate(date) {
    var seconds = Math.floor((date || new Date()).getTime() / 1000);
    return ringCommand([0x15, seconds & 0xff, (seconds >> 8) & 0xff, (seconds >> 16) & 0xff, (seconds >>> 24) & 0xff]);
  }

  function ringSample(type, unit, values, at) {
    return { measurementType: type, unit: unit, values: values, timestamp: at || null };
  }

  function parseRingPacket(packet, now) {
    var receive = now || new Date();
    if (!packet || !packet.length) return [];
    var command = packet[0] & 0xff;
    if (command === 0x69 && packet.length >= 4 && packet.length !== 16) {
      if ((packet[1] & 0xff) !== 0x01) return [];
      var manual = packet[3] & 0xff;
      return manual ? [ringSample("heart_rate", "bpm", { bpm: manual, source: "manual" }, receive)] : [];
    }
    if (command === 0xbc || !ringChecksum(packet)) return [];
    if (command === 0x1e) {
      var live = packet[1] & 0xff;
      return live ? [ringSample("heart_rate", "bpm", { bpm: live, source: "realtime" }, receive)] : [];
    }
    if (command === 0x73 && (packet[1] & 0xff) === 0x12 && packet.length >= 11) {
      function u24(a, b, c) { return (a & 0xff) | ((b & 0xff) << 8) | ((c & 0xff) << 16); }
      return [ringSample("steps", "steps", { steps: u24(packet[2], packet[3], packet[4]), calories: Math.floor(u24(packet[5], packet[6], packet[7]) / 10), distance_m: u24(packet[8], packet[9], packet[10]), cumulative: true }, receive)];
    }
    if (command === 0x43) {
      var marker = packet[1] & 0xff;
      if (marker === 0xff || marker === 0xf0) return [];
      var year = bcdByte(packet[1]);
      var month = bcdByte(packet[2]);
      var day = bcdByte(packet[3]);
      if (year == null || month == null || day == null) return [];
      var hour = Math.floor((packet[4] & 0xff) / 4);
      var recorded = new Date(2000 + year, month - 1, day, hour);
      return [ringSample("steps", "steps", { steps: u16(packet, 9), calories: u16(packet, 7), distance_m: u16(packet, 11) }, recorded)];
    }
    if (command === 0x15) {
      var number = packet[1] & 0xff;
      if (number === 0 || number === 0xff) return [];
      var start = number === 1 ? 6 : 2;
      var previous = number > 1 ? 9 * 5 + (number - 2) * 13 * 5 : 0;
      var today = new Date(receive.getFullYear(), receive.getMonth(), receive.getDate());
      var samples = [];
      for (var i = start; i < packet.length - 1; i++) {
        var bpm = packet[i] & 0xff;
        if (!bpm) continue;
        var minute = previous + (i - start) * 5;
        var at = new Date(today.getFullYear(), today.getMonth(), today.getDate(), Math.floor(minute / 60), minute % 60);
        if (at.getTime() > receive.getTime()) continue;
        samples.push(ringSample("heart_rate", "bpm", { bpm: bpm }, at));
      }
      return samples;
    }
    return [];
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

  function prepareSample(sample, now) {
    var receive = now || new Date();
    var wall = chooseWall(sample.timestamp, receive);
    var values = {};
    var source = sample.values || {};
    for (var key in source) values[key] = source[key];
    values.timestamp_from_device = !!(sample.timestamp && wall === rfc3339(sample.timestamp));
    return { sensorKind: "ring", measurementType: sample.measurementType, unit: sample.unit, values: values, wallTime: wall };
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
    prepareSample: prepareSample,
    chooseWall: chooseWall,
    buildEvent: buildEvent,
    canonicalJSON: canonicalJSON,
    payloadHash: payloadHash,
    autoRefreshMs: AUTO_REFRESH_MS,
    shouldAutoRefresh: shouldAutoRefresh,
    refreshDue: refreshDue,
    autoRefreshView: autoRefreshView,
    matchLocale: matchLocale,
    isSmartRingName: isSmartRingName,
    isHeartRateName: isHeartRateName,
    isBloodPressureName: isBloodPressureName,
    isHealthDeviceName: isHealthDeviceName,
    orderBleDevices: orderBleDevices,
    interpretReading: interpretReading,
    iso25010: iso25010,
    bluetoothRequest: bluetoothRequest,
    ringCommand: ringCommand,
    ringSetTime: ringSetTime,
    ringStartHeartRate: ringStartHeartRate,
    ringContinueHeartRate: ringContinueHeartRate,
    ringSyncActivity: ringSyncActivity,
    ringSyncHeartRate: ringSyncHeartRate,
    parseRingPacket: parseRingPacket,
    sanitizeToken: sanitizeToken,
    createSyncQueue: createSyncQueue,
    rfc3339: rfc3339,
  };
});
