import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'package:bylwapp/api/device_register.dart';
import 'package:bylwapp/ble/blood_pressure/bp_parser.dart';
import 'package:bylwapp/ble/heart_rate/hr_parser.dart';
import 'package:bylwapp/journal/canonical_event.dart';
import 'package:bylwapp/journal/journal_store.dart';
import 'package:bylwapp/models/health_record.dart';
import 'package:bylwapp/sync/sync_worker.dart';

/// Runs healthApp's own code from the Bluetooth packet to the server, then
/// reads the result back the way the patient web page does. It needs a local
/// server with synthetic accounts:
///   H5_CHAIN_URL=http://127.0.0.1:8799 H5_CHAIN_PASSWORD=... flutter test test/h5_chain_test.dart
/// The packets are synthetic. This does not replace a test with a real cuff.
void main() {
  final base = Platform.environment['H5_CHAIN_URL'] ?? '';
  final password = Platform.environment['H5_CHAIN_PASSWORD'] ?? '';

  test(
    'a Bluetooth packet reaches the patient web page',
    () async {
      sqfliteFfiInit();
      databaseFactory = databaseFactoryFfi;
      final login = await http.post(
        Uri.parse('$base/api/v1/auth/login'),
        headers: const {'Content-Type': 'application/json'},
        body: jsonEncode({'username': 'patient1', 'password': password}),
      );
      expect(login.statusCode, 200, reason: login.body);
      final session = (jsonDecode(login.body) as Map)['token'] as String;

      final id = 'chain-${DateTime.now().microsecondsSinceEpoch}';
      final phone = await registerDevice(
        baseUrl: base,
        deviceId: id,
        name: 'Demo chain phone',
        userToken: session,
      );
      expect(phone.deviceId, id);

      final now = DateTime.now();
      // Blood Pressure Measurement 0x2A35: 127/83, mean 98 mmHg, pulse 74.
      final bp = parseBloodPressure([
        0x06, 127, 0, 83, 0, 98, 0, //
        now.year & 0xFF, now.year >> 8, now.month, now.day, //
        now.hour, now.minute, now.second, 74, 0,
      ]).toMeasurement(now);
      // Heart Rate Measurement 0x2A37: 68 bpm.
      final hr = parseHeartRate([0x00, 68]).toMeasurement(now);

      final dir = await Directory.systemTemp.createTemp('bylw-chain-');
      final journal = await JournalStore.openPath(p.join(dir.path, 'c.db'));
      addTearDown(() async {
        await journal.close();
        await dir.delete(recursive: true);
      });
      for (final HealthMeasurement m in [bp, hr]) {
        await journal.append(
          CanonicalEvent(
            eventId: '$id-${m.type}',
            deviceId: id,
            sessionId: 'chain',
            sensorAddress: '00-00-00-00-00-01',
            sensorKind: m.type,
            sensorModel: 'Synthetic packet',
            measurementType: m.type,
            unit: m.unit,
            monotonicUs: m.recordedAt.microsecondsSinceEpoch,
            wallTimeUtc: zulu(m.recordedAt),
            clockState: 'NTP_SYNCED',
            operatingState: 'NOMINAL',
            values: m.values,
          ),
        );
      }
      final sent = await SyncWorker(
        journal: journal,
        baseUrl: base,
        token: phone.token,
      ).syncOnce();
      expect(sent, 2);
      expect(await journal.pending(), isEmpty);

      final web = await http.post(
        Uri.parse('$base/api/v1/h5/login'),
        headers: const {
          'Content-Type': 'application/json',
          'X-H5-Client': '1',
        },
        body: jsonEncode({'account': 'patient1', 'password': password}),
      );
      expect(web.statusCode, 200, reason: web.body);
      final cookie = web.headers['set-cookie']!.split(';').first;
      final page = await http.get(
        Uri.parse('$base/api/v1/h5/overview'),
        headers: {'Cookie': cookie},
      );
      final latest = {
        for (final row in (jsonDecode(page.body) as Map)['latest'] as List)
          (row as Map)['type']: row,
      };
      final shownBp = latest['blood_pressure'] as Map;
      expect(shownBp['device_id'], id);
      expect((shownBp['values'] as Map)['systolic'], 127);
      expect((shownBp['values'] as Map)['diastolic'], 83);
      expect(shownBp['uploaded_late'], isFalse);
      expect(((latest['heart_rate'] as Map)['values'] as Map)['bpm'], 68);
    },
    skip: base.isEmpty ? 'needs H5_CHAIN_URL' : false,
  );
}
