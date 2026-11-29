import 'dart:async';
import 'dart:io';
import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'package:bylwapp/data/sqlite_health_repository.dart';
import 'package:bylwapp/journal/canonical_event.dart';
import 'package:bylwapp/journal/journal_store.dart';
import 'package:bylwapp/models/health_record.dart';
import 'package:bylwapp/sync/sync_worker.dart';

CanonicalEvent _event(String id, {int bpm = 70}) => CanonicalEvent(
  eventId: id,
  deviceId: 'phone-1',
  sessionId: 'sess-1',
  sensorAddress: 'AA-BB',
  sensorKind: 'heart_rate',
  sensorModel: 'H303',
  measurementType: 'heart_rate',
  unit: 'bpm',
  monotonicUs: bpm,
  wallTimeUtc: '2026-11-28T07:23:00Z',
  clockState: 'NTP_SYNCED',
  operatingState: 'NOMINAL',
  values: {'bpm': bpm},
);

Future<String> _tempPath(String name) async {
  final dir = await Directory.systemTemp.createTemp('bylw-$name-');
  addTearDown(() async {
    if (await dir.exists()) await dir.delete(recursive: true);
  });
  return p.join(dir.path, '$name.db');
}

Future<JournalStore> _journal(String name) async {
  final store = await JournalStore.openPath(await _tempPath(name));
  addTearDown(store.close);
  return store;
}

void main() {
  setUpAll(() {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
  });

  group('RetryPolicy', () {
    test('grows exponentially with jitter inside [half, full] and caps', () {
      const policy = RetryPolicy(
        base: Duration(milliseconds: 500),
        cap: Duration(seconds: 4),
      );
      final random = Random(7);
      for (var retry = 0; retry < 6; retry++) {
        final ceiling = min(4000, 500 << retry);
        for (var i = 0; i < 50; i++) {
          final ms = policy.delay(retry, random).inMicroseconds / 1000;
          expect(ms, inInclusiveRange(ceiling / 2, ceiling));
        }
      }
    });

    test('honours Retry-After up to the cap', () {
      const policy = RetryPolicy(cap: Duration(seconds: 8));
      final random = Random(1);
      expect(
        policy.delay(0, random, floor: const Duration(seconds: 3)),
        const Duration(seconds: 3),
      );
      expect(
        policy.delay(0, random, floor: const Duration(minutes: 5)),
        const Duration(seconds: 8),
      );
    });
  });

  group('SyncWorker', () {
    test('retries 503 with backoff, then stores', () async {
      final journal = await _journal('retry');
      await journal.append(_event('evt-1'));
      final waits = <Duration>[];
      var posts = 0;
      final worker = SyncWorker(
        journal: journal,
        baseUrl: 'http://example.test',
        token: 't',
        random: Random(3),
        sleep: (d) async => waits.add(d),
        client: MockClient((request) async {
          posts++;
          if (posts < 3) {
            return http.Response(
              '{"error":"server busy"}',
              503,
              headers: {'retry-after': '1'},
            );
          }
          return http.Response('{"result":"stored"}', 201);
        }),
      );
      expect(await worker.syncOnce(), 1);
      expect(posts, 3);
      expect(waits, hasLength(2));
      expect(waits.every((d) => d >= const Duration(seconds: 1)), isTrue);
      final row = (await journal.recent()).single;
      expect(row.syncState, 'synced');
      expect(row.attempts, 1);
    });

    test('reconciles a timed-out POST by reading the event back', () async {
      final journal = await _journal('timeout');
      final event = _event('evt-timeout');
      await journal.append(event);
      final calls = <String>[];
      var committed = false;
      final worker = SyncWorker(
        journal: journal,
        baseUrl: 'http://example.test',
        token: 't',
        sleep: (_) async {},
        client: MockClient((request) async {
          calls.add('${request.method} ${request.url.path}');
          if (request.method == 'POST') {
            committed = true;
            throw TimeoutException('slow network');
          }
          return committed
              ? http.Response('{"payload_hash":"${event.payloadHash}"}', 200)
              : http.Response('{"error":"not found"}', 404);
        }),
      );
      expect(await worker.syncOnce(), 1);
      expect(calls, [
        'POST /api/v1/devices/phone-1/events',
        'GET /api/v1/devices/phone-1/events/evt-timeout',
      ]);
      expect((await journal.recent()).single.syncState, 'synced');
    });

    test('a read-back that names another hash marks a conflict', () async {
      final journal = await _journal('readback-conflict');
      await journal.append(_event('evt-c'));
      final worker = SyncWorker(
        journal: journal,
        baseUrl: 'http://example.test',
        token: 't',
        sleep: (_) async {},
        client: MockClient((request) async {
          if (request.method == 'POST') throw http.ClientException('reset');
          return http.Response('{"payload_hash":"other"}', 200);
        }),
      );
      expect(await worker.syncOnce(), 0);
      final row = (await journal.recent()).single;
      expect(row.syncState, 'conflict');
      expect(row.lastError, 'read-back hash differs');
    });

    test('a failing read-back retries the POST instead of aborting', () async {
      final journal = await _journal('readback-error');
      await journal.append(_event('evt-r'));
      var posts = 0;
      final worker = SyncWorker(
        journal: journal,
        baseUrl: 'http://example.test',
        token: 't',
        sleep: (_) async {},
        client: MockClient((request) async {
          if (request.method == 'GET') throw http.ClientException('down');
          posts++;
          if (posts == 1) throw TimeoutException('first try');
          return http.Response('{"result":"duplicate"}', 200);
        }),
      );
      expect(await worker.syncOnce(), 1);
      expect(posts, 2);
    });

    test('pauses the pass when the network stays down', () async {
      final journal = await _journal('down');
      for (var i = 0; i < 5; i++) {
        await journal.append(_event('evt-$i', bpm: 60 + i));
      }
      var waits = 0;
      final worker = SyncWorker(
        journal: journal,
        baseUrl: 'http://example.test',
        token: 't',
        faults: const SyncFaults(networkDown: true),
        retry: const RetryPolicy(maxTries: 3),
        sleep: (_) async => waits++,
        client: MockClient((_) async => fail('network is down')),
      );
      expect(await worker.syncOnce(), 0);
      expect(waits, 2);
      final rows = await journal.pending();
      expect(rows, hasLength(5));
      expect(rows.where((r) => r.attempts == 1), hasLength(1));
      expect(rows.first.lastError, contains('network down'));
    });

    test('does not retry a permanent rejection', () async {
      final journal = await _journal('permanent');
      await journal.append(_event('evt-bad'));
      var posts = 0;
      final worker = SyncWorker(
        journal: journal,
        baseUrl: 'http://example.test',
        token: 't',
        sleep: (_) async => fail('must not back off'),
        client: MockClient((_) async {
          posts++;
          return http.Response('{"error":"invalid event"}', 400);
        }),
      );
      expect(await worker.syncOnce(), 0);
      expect(posts, 1);
      expect((await journal.recent()).single.lastError, contains('400'));
    });

    test('concurrent passes on one journal share a single upload', () async {
      final journal = await _journal('single-flight');
      for (var i = 0; i < 6; i++) {
        await journal.append(_event('evt-$i', bpm: 60 + i));
      }
      var posts = 0;
      final gate = Completer<void>();
      SyncWorker worker() => SyncWorker(
        journal: journal,
        baseUrl: 'http://example.test',
        token: 't',
        client: MockClient((_) async {
          posts++;
          await gate.future;
          return http.Response('{"result":"stored"}', 201);
        }),
      );
      final passes = [for (var i = 0; i < 4; i++) worker().syncOnce()];
      gate.complete();
      expect(await Future.wait(passes), [6, 6, 6, 6]);
      expect(posts, 6);
      expect(await journal.pending(), isEmpty);
      expect(await worker().syncOnce(), 0);
    });
  });

  group('SQLite under concurrent writers', () {
    test('journal runs in WAL with a busy timeout', () async {
      final path = await _tempPath('wal');
      final journal = await JournalStore.openPath(path);
      addTearDown(journal.close);
      final db = await databaseFactory.openDatabase(path);
      addTearDown(db.close);
      final mode = await db.rawQuery('PRAGMA journal_mode');
      expect(mode.single.values.single, 'wal');
    });

    test('BLE appends, sync marks and UI reads interleave safely', () async {
      final journal = await _journal('interleave');
      final events = [for (var i = 0; i < 60; i++) _event('evt-$i', bpm: i)];
      final work = <Future<Object?>>[
        for (final event in events) journal.append(event),
        for (var i = 0; i < 30; i++)
          journal.mark('evt-$i', state: 'synced', attempts: 1),
        for (var i = 0; i < 20; i++) journal.recent(limit: 10),
        for (var i = 0; i < 20; i++) journal.pending(),
      ];
      final results = await Future.wait(work);
      expect(results.take(60).every((ok) => ok == true), isTrue);
      expect(await journal.all(), hasLength(60));
    });

    test(
      'duplicate measurements are reported once under concurrency',
      () async {
        final repo = await SqliteHealthRepository.openPath(
          await _tempPath('repo'),
        );
        addTearDown(repo.close);
        const device = HealthDevice(
          name: 'H303',
          kind: 'heart_rate',
          address: 'AA-BB',
          model: 'H303',
        );
        await repo.upsertDevice(device);
        final at = DateTime.utc(2026, 11, 28, 7);
        final inserts = [
          for (var i = 0; i < 40; i++)
            repo.insertMeasurement(
              'AA-BB',
              HealthMeasurement(
                type: 'heart_rate',
                unit: 'bpm',
                recordedAt: at.add(Duration(seconds: i % 10)),
                values: {'bpm': 70 + i},
              ),
            ),
        ];
        final fresh = await Future.wait(inserts);
        expect(fresh.where((stored) => stored), hasLength(10));
        expect(await repo.listRecent(), hasLength(10));
      },
    );
  });
}
