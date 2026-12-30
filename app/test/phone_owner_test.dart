import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'package:bylwapp/api/device_pairing.dart';
import 'package:bylwapp/api/device_register.dart';
import 'package:bylwapp/journal/canonical_event.dart';
import 'package:bylwapp/journal/journal_store.dart';
import 'package:bylwapp/sync/sync_worker.dart';

CanonicalEvent _event(String id) => CanonicalEvent(
  eventId: id,
  deviceId: 'phone-a',
  sessionId: 's',
  sensorAddress: '00-00-00-00-00-01',
  sensorKind: 'heart_rate',
  sensorModel: 'Synthetic',
  measurementType: 'heart_rate',
  unit: 'bpm',
  monotonicUs: 1,
  wallTimeUtc: '2026-12-29T00:00:00Z',
  clockState: 'NTP_SYNCED',
  operatingState: 'NOMINAL',
  values: const {'bpm': 70},
);

void main() {
  late Directory dir;
  late JournalStore journal;
  String path() => p.join(dir.path, 'j.db');
  List<String> ids(List<JournalRecord> rows) => [
    for (final row in rows) row.event.eventId,
  ];

  setUp(() async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    dir = await Directory.systemTemp.createTemp('bylw-owner-');
    journal = await JournalStore.openPath(path());
  });
  tearDown(() async {
    await journal.close();
    await dir.delete(recursive: true);
  });

  test('one person\'s unsent readings wait for that person', () async {
    await journal.append(_event('before-any-account'));
    journal.measuring = 'a@gmail.com';
    await journal.bind('a@gmail.com', 'one');
    await journal.append(_event('of-a'));
    journal.measuring = '';
    await journal.append(_event('signed-out-still-a'));
    // B signs in, but the server still stores uploads under A.
    journal.measuring = 'b@gmail.com';
    await journal.append(_event('of-b'));
    expect(ids(await journal.pending()), [
      'before-any-account',
      'of-a',
      'signed-out-still-a',
    ]);
    await journal.bind('b@gmail.com', 'two');
    expect(ids(await journal.pending()), ['before-any-account', 'of-b']);

    await journal.close();
    journal = await JournalStore.openPath(path());
    expect(journal.boundTo, 'b@gmail.com');
    expect(journal.boundSession, 'two');
    await journal.bind('a@gmail.com', 'three');
    expect(ids(await journal.pending()), contains('of-a'));
    expect(ids(await journal.pending()), isNot(contains('of-b')));
  });

  test('a journal from the previous version keeps its rows', () async {
    final old = p.join(dir.path, 'old.db');
    final db = await openDatabase(
      old,
      version: 1,
      onCreate: (db, _) => db.execute(
        'CREATE TABLE journal (event_id TEXT PRIMARY KEY, canonical_json TEXT NOT NULL, payload_hash TEXT NOT NULL, sync_state TEXT NOT NULL, attempts INTEGER NOT NULL, last_error TEXT NOT NULL, server_received_at TEXT, created_at TEXT NOT NULL)',
      ),
    );
    final event = _event('old-1');
    await db.insert('journal', {
      'event_id': 'old-1',
      'canonical_json': event.canonicalJson,
      'payload_hash': event.payloadHash,
      'sync_state': 'auth_blocked',
      'attempts': 1,
      'last_error': 'device token rejected',
      'created_at': '2026-12-01T00:00:00Z',
    });
    await db.close();
    final upgraded = await JournalStore.openPath(old);
    addTearDown(upgraded.close);
    expect(ids(await upgraded.pending()), ['old-1']);
  });

  test('a refused token is renewed once and the readings are sent', () async {
    await journal.append(_event('e1'));
    await journal.append(_event('e2'));
    final seen = <String>[];
    var renewals = 0;
    http.Response answer(http.Request request) {
      final auth = request.headers['authorization']!;
      seen.add(auth);
      return auth == 'Bearer new'
          ? http.Response('{"result":"stored"}', 201)
          : http.Response('{"error":"unauthorized"}', 401);
    }

    SyncWorker worker(String? next) => SyncWorker(
      journal: journal,
      baseUrl: 'http://example.test',
      token: 'old',
      client: MockClient((request) async => answer(request)),
      renewToken: (_) async {
        renewals++;
        return next;
      },
    );
    // No right to the device now: stop after one try and lose nothing.
    expect(await worker(null).syncOnce(), 0);
    expect(seen, ['Bearer old']);
    expect(await journal.pending(), hasLength(2));
    seen.clear();
    expect(await worker('new').syncOnce(), 2);
    expect(seen, ['Bearer old', 'Bearer new', 'Bearer new']);
    expect(renewals, 2);
    expect(await journal.pending(), isEmpty);
  });

  test('a removed phone comes back only after a new sign-in', () async {
    final asked = <String>[];
    final client = MockClient((request) async {
      final id = (jsonDecode(request.body) as Map)['device_id'] as String;
      asked.add(id);
      return id == 'phone-a'
          ? http.Response('{"error":"device authorization required"}', 403)
          : http.Response('{"token":"t","device_id":"$id"}', 201);
    });
    Future<DevicePairing> register({required bool newSignIn}) => registerPhone(
      baseUrl: 'http://example.test',
      deviceId: 'phone-a',
      userToken: 'session',
      newSignIn: newSignIn,
      freshId: () => 'phone-b',
      client: client,
    );
    await expectLater(
      register(newSignIn: false),
      throwsA(isA<PairingException>()),
    );
    expect(asked, ['phone-a']);
    expect((await register(newSignIn: true)).deviceId, 'phone-b');
  });
}
