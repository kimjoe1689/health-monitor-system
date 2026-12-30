import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:http/http.dart' as http;

import 'package:bylwapp/ble/bylw_log.dart';
import 'package:bylwapp/journal/journal_store.dart';

class SyncFaults {
  const SyncFaults({
    this.networkDown = false,
    this.timeoutAfterCommit = false,
    this.clockSkew = false,
  });

  final bool networkDown;
  final bool timeoutAfterCommit;
  final bool clockSkew;
}

class IngestException implements Exception {
  IngestException(
    this.statusCode,
    this.message, {
    this.deviceId,
    this.retryAfter,
  });

  final int statusCode;
  final String message;
  final String? deviceId;
  final Duration? retryAfter;

  @override
  String toString() => 'Exception: ingest $statusCode $message';
}

/// Thrown when a transient failure outlasts [RetryPolicy.maxTries].
class SyncGaveUp implements Exception {
  SyncGaveUp(this.cause, this.tries);

  final Object cause;
  final int tries;

  @override
  String toString() => '$cause';
}

/// Exponential backoff with equal jitter: retry n waits between half and all
/// of min(cap, base * 2^n).
class RetryPolicy {
  const RetryPolicy({
    this.maxTries = 4,
    this.base = const Duration(milliseconds: 500),
    this.cap = const Duration(seconds: 8),
  });

  final int maxTries;
  final Duration base;
  final Duration cap;

  Duration delay(int retry, Random random, {Duration? floor}) {
    final ceiling = min(cap.inMicroseconds, base.inMicroseconds << retry);
    final half = ceiling ~/ 2;
    final jittered = Duration(microseconds: half + random.nextInt(half + 1));
    if (floor == null || floor <= jittered) return jittered;
    return floor > cap ? cap : floor;
  }
}

enum _Outcome {
  stored,
  duplicate,
  reconciled,
  conflict,
  readBackConflict,
  authBlocked,
}

const _retryStatuses = {408, 429, 500, 502, 503, 504};

class SyncWorker {
  SyncWorker({
    required this.journal,
    required this.baseUrl,
    required this.token,
    http.Client? client,
    this.faults = const SyncFaults(),
    this.deviceId = '',
    this.renewToken,
    this.onDevice,
    this.retry = const RetryPolicy(),
    Random? random,
    Future<void> Function(Duration delay)? sleep,
  }) : _injected = client,
       _random = random ?? Random(),
       _sleep = sleep ?? Future<void>.delayed;

  final JournalStore journal;
  final String baseUrl;
  final String token;
  final SyncFaults faults;
  final RetryPolicy retry;
  final http.Client? _injected;
  final Random _random;
  final Future<void> Function(Duration delay) _sleep;
  late http.Client _client;

  /// When set, pending rows are moved onto this device before upload.
  /// Empty keeps each event on the device id it was journaled with.
  final String deviceId;

  /// Issues a token for the device id already stored on a rejected event.
  /// Null when the account has no right to that device any more.
  final Future<String?> Function(String deviceId)? renewToken;

  /// Called when a 403 names the device that owns the current token.
  final void Function(String deviceId)? onDevice;

  static final Expando<Future<int>> _running = Expando('sync pass');

  /// Uploads pending journal rows once. A call made while another pass on
  /// the same journal is running joins that pass instead of racing it.
  Future<int> syncOnce() {
    final current = _running[journal];
    if (current != null) return current;
    final pass = _pass().whenComplete(() => _running[journal] = null);
    _running[journal] = pass;
    return pass;
  }

  Future<int> _pass() async {
    _client = _injected ?? http.Client();
    try {
      return await _uploadPending();
    } finally {
      if (_injected == null) _client.close();
    }
  }

  Future<int> _uploadPending() async {
    final pending = await journal.pending();
    final tally = <_Outcome, int>{};
    var synced = 0;
    var errors = 0;
    var activeToken = token;
    var activeDevice = deviceId;
    var renewed = false;
    for (final original in pending) {
      var record = original;
      if (activeDevice.isNotEmpty && record.event.deviceId != activeDevice) {
        record = await _rebind(record, activeDevice);
      }
      final attempts = record.attempts + 1;
      try {
        _Outcome outcome;
        try {
          outcome = await _deliver(record, activeToken);
          if (outcome == _Outcome.authBlocked &&
              !renewed &&
              renewToken != null) {
            renewed = true;
            final next = await renewToken!(record.event.deviceId);
            if (next != null && next.isNotEmpty) {
              activeToken = next;
              outcome = await _deliver(record, activeToken);
            }
          }
        } on IngestException catch (error) {
          if (error.statusCode == 400 &&
              error.message.contains('measurement_type')) {
            await journal.mark(
              record.event.eventId,
              state: 'pending',
              error: '$error',
              attempts: record.attempts,
            );
            continue;
          }
          final named = error.deviceId;
          if (error.statusCode == 403 &&
              named != null &&
              named.isNotEmpty &&
              named != record.event.deviceId) {
            activeDevice = named;
            onDevice?.call(named);
            record = await _rebind(record, named);
          } else if (error.statusCode == 403 &&
              !renewed &&
              renewToken != null) {
            final next = await renewToken!(record.event.deviceId);
            if (next == null || next.isEmpty) rethrow;
            activeToken = next;
            renewed = true;
          } else {
            rethrow;
          }
          outcome = await _deliver(record, activeToken);
        }
        tally[outcome] = (tally[outcome] ?? 0) + 1;
        if (await _settle(record, outcome, attempts)) synced++;
        // The same token would be refused for every other row too.
        if (outcome == _Outcome.authBlocked) break;
      } on IngestException catch (error) {
        errors++;
        await _fail(record, attempts, error);
      } on SyncGaveUp catch (error) {
        errors++;
        await _fail(record, attempts, error.cause);
        bylwLog('sync paused after ${error.tries} tries: ${error.cause}');
        break;
      }
    }
    bylwLog(
      'sync stored=${tally[_Outcome.stored] ?? 0} '
      'duplicate=${tally[_Outcome.duplicate] ?? 0} '
      'reconciled=${tally[_Outcome.reconciled] ?? 0} error=$errors',
    );
    return synced;
  }

  /// Posts one event, retrying transient failures with backoff. When the
  /// outcome of a POST is unknown, reads the event back before retrying.
  Future<_Outcome> _deliver(JournalRecord record, String bearer) async {
    late Object last;
    Duration? floor;
    for (var tryNo = 0; tryNo < retry.maxTries; tryNo++) {
      if (tryNo > 0) {
        await _sleep(retry.delay(tryNo - 1, _random, floor: floor));
      }
      try {
        return await _post(record, bearer);
      } on IngestException catch (error) {
        if (!_retryStatuses.contains(error.statusCode)) rethrow;
        last = error;
        floor = error.retryAfter;
        continue;
      } on Exception catch (error) {
        if (!_unknownOutcome(error)) rethrow;
        last = error;
        floor = null;
      }
      final kept = await _readBack(record, bearer);
      if (kept != null) {
        return kept == record.payloadHash
            ? _Outcome.reconciled
            : _Outcome.readBackConflict;
      }
    }
    throw SyncGaveUp(last, retry.maxTries);
  }

  static bool _unknownOutcome(Object error) =>
      error is TimeoutException ||
      error is SocketException ||
      error is http.ClientException;

  Future<bool> _settle(
    JournalRecord record,
    _Outcome outcome,
    int attempts,
  ) async {
    switch (outcome) {
      case _Outcome.stored:
      case _Outcome.duplicate:
      case _Outcome.reconciled:
        await journal.mark(
          record.event.eventId,
          state: 'synced',
          attempts: attempts,
          serverReceivedAt: DateTime.now().toUtc().toIso8601String(),
        );
        return true;
      case _Outcome.conflict:
        await journal.mark(
          record.event.eventId,
          state: 'conflict',
          error: 'server kept the first receipt',
          attempts: attempts,
        );
      case _Outcome.readBackConflict:
        await journal.mark(
          record.event.eventId,
          state: 'conflict',
          error: 'read-back hash differs',
          attempts: attempts,
        );
      case _Outcome.authBlocked:
        await journal.mark(
          record.event.eventId,
          state: 'auth_blocked',
          error: 'device token rejected',
          attempts: attempts,
        );
    }
    return false;
  }

  Future<void> _fail(JournalRecord record, int attempts, Object error) async {
    await journal.mark(
      record.event.eventId,
      state: attempts >= 3 ? 'retry_failed' : 'pending',
      error: '$error',
      attempts: attempts,
    );
  }

  Future<JournalRecord> _rebind(JournalRecord record, String deviceId) async {
    final event = record.event.rebindDevice(deviceId);
    await journal.replace(event);
    return JournalRecord(
      event: event,
      payloadHash: event.payloadHash,
      syncState: 'pending',
      attempts: record.attempts,
      lastError: '',
      serverReceivedAt: record.serverReceivedAt,
    );
  }

  Future<_Outcome> _post(JournalRecord record, String bearer) async {
    if (faults.networkDown) {
      throw http.ClientException('network down');
    }
    final response = await _client
        .post(
          _uri('/api/v1/devices/${record.event.deviceId}/events'),
          headers: {
            'Authorization': 'Bearer $bearer',
            'Content-Type': 'application/json',
          },
          body: jsonEncode({
            'event': jsonDecode(record.event.canonicalJson),
            'payload_hash': record.payloadHash,
          }),
        )
        .timeout(const Duration(seconds: 8));
    if (faults.timeoutAfterCommit) {
      throw TimeoutException('timeout after commit');
    }
    if (response.statusCode == 401) {
      return _Outcome.authBlocked;
    }
    Map<String, dynamic>? body;
    try {
      final decoded = jsonDecode(response.body);
      if (decoded is Map<String, dynamic>) body = decoded;
    } on FormatException {
      body = null;
    }
    switch (body?['result']) {
      case 'stored':
        return _Outcome.stored;
      case 'duplicate':
        return _Outcome.duplicate;
      case 'conflict':
        return _Outcome.conflict;
    }
    final message = body?['error'] is String
        ? body!['error'] as String
        : 'rejected';
    final named = body?['device_id'] is String
        ? body!['device_id'] as String
        : null;
    final wait = int.tryParse(response.headers['retry-after'] ?? '');
    throw IngestException(
      response.statusCode,
      message,
      deviceId: named,
      retryAfter: wait == null ? null : Duration(seconds: wait),
    );
  }

  /// The payload hash the server kept for this event, or null when the
  /// server does not have it or cannot be reached.
  Future<String?> _readBack(JournalRecord record, String bearer) async {
    if (faults.networkDown) {
      return null;
    }
    try {
      final response = await _client
          .get(
            _uri(
              '/api/v1/devices/${record.event.deviceId}/events/${record.event.eventId}',
            ),
            headers: {'Authorization': 'Bearer $bearer'},
          )
          .timeout(const Duration(seconds: 8));
      if (response.statusCode != 200) {
        return null;
      }
      final body = jsonDecode(response.body);
      if (body is Map && body['payload_hash'] is String) {
        return body['payload_hash'] as String;
      }
      return null;
    } on Exception catch (error) {
      bylwLog('read-back ${record.event.eventId} failed: $error');
      return null;
    }
  }

  Uri _uri(String path) {
    final root = baseUrl.endsWith('/')
        ? baseUrl.substring(0, baseUrl.length - 1)
        : baseUrl;
    return Uri.parse('$root$path');
  }
}
