import 'package:bylwapp/journal/canonical_event.dart';
import 'package:bylwapp/journal/journal_store.dart';
import 'package:bylwapp/l10n/l10n.dart';

class DeviceProfile {
  const DeviceProfile({
    required this.kind,
    required this.driverId,
    required this.sensorKind,
    required this.types,
  });

  final String kind;
  final String driverId;
  final String sensorKind;
  final Set<String> types;

  String get title => deviceTitle(kind);

  String get guide => switch (kind) {
    'ring' => appStrings.guideRing,
    'heart_rate' => appStrings.guideHeartStrap,
    _ => appStrings.guideBpMonitor,
  };

  static const ring = DeviceProfile(
    kind: 'ring',
    driverId: 'yawell_ring',
    sensorKind: 'ring',
    types: {
      'heart_rate',
      'spo2',
      'temperature',
      'steps',
      'sleep',
      'sleep_session',
    },
  );
  static const heart = DeviceProfile(
    kind: 'heart_rate',
    driverId: 'heart_rate',
    sensorKind: 'heart_rate',
    types: {'heart_rate'},
  );
  static const pressure = DeviceProfile(
    kind: 'blood_pressure',
    driverId: 'blood_pressure',
    sensorKind: 'blood_pressure',
    types: {'blood_pressure'},
  );

  static DeviceProfile? ofKind(String kind) {
    return switch (kind) {
      'ring' => ring,
      'heart_rate' => heart,
      'blood_pressure' => pressure,
      _ => null,
    };
  }

  static String kindForMetric(String type) {
    return switch (type) {
      'blood_pressure' => 'blood_pressure',
      'heart_rate' => 'heart_rate',
      _ => 'ring',
    };
  }

  bool matches(CanonicalEvent event) {
    return event.sensorKind == sensorKind &&
        types.contains(event.measurementType);
  }
}

class SeriesStats {
  const SeriesStats({
    required this.min,
    required this.max,
    required this.average,
    required this.count,
  });

  final double min;
  final double max;
  final double average;
  final int count;
}

SeriesStats? seriesStats(Iterable<double> values) {
  final list = values.toList();
  if (list.isEmpty) {
    return null;
  }
  var low = list.first;
  var high = list.first;
  var sum = 0.0;
  for (final value in list) {
    if (value < low) low = value;
    if (value > high) high = value;
    sum += value;
  }
  return SeriesStats(
    min: low,
    max: high,
    average: sum / list.length,
    count: list.length,
  );
}

DateTime eventTime(CanonicalEvent event) {
  final wall = event.wallTimeUtc;
  if (wall != null) {
    final parsed = DateTime.tryParse(wall);
    if (parsed != null) {
      return parsed.toUtc();
    }
  }
  return DateTime.fromMicrosecondsSinceEpoch(event.monotonicUs, isUtc: true);
}

bool sameDevice(JournalRecord row, DeviceProfile profile) =>
    profile.matches(row.event);

/// Display name of a collector kind: ring, heart-rate strap or BP monitor.
String deviceTitle(String kind) => switch (kind) {
  'ring' => appStrings.deviceRing,
  'heart_rate' => appStrings.deviceHeartStrap,
  'blood_pressure' => appStrings.deviceBpMonitor,
  _ => kind,
};

String syncLabel(String state) {
  return switch (state) {
    'synced' => appStrings.syncSynced,
    'conflict' => appStrings.syncConflict,
    'pending' || 'retry_failed' || 'auth_blocked' => appStrings.syncPending,
    _ => state,
  };
}
