import 'package:bylwapp/ble/blood_pressure/sfloat.dart';
import 'package:bylwapp/ble/bytes.dart';
import 'package:bylwapp/models/health_record.dart';

/// YE680B has been seen stamping measurements months behind the phone.
/// A few days of drift can still be the real measurement time.
const bloodPressureClockSkew = Duration(days: 3);

/// BLE Date Time is a wall clock with no zone. [device] is plausible when it
/// sits within [bloodPressureClockSkew] of the phone's receive time.
bool bloodPressureClockPlausible(DateTime device, DateTime receive) {
  return device.difference(receive).abs() <= bloodPressureClockSkew;
}

class BloodPressureReading {
  const BloodPressureReading({
    required this.systolic,
    required this.diastolic,
    required this.meanArterial,
    required this.unit,
    this.timestamp,
    this.deviceTime,
    this.pulse,
    this.userId,
    this.status,
  });

  final double systolic;
  final double diastolic;
  final double meanArterial;
  final String unit;

  /// Local wall clock from the packet, when the calendar fields are valid.
  final DateTime? timestamp;

  /// Raw Date Time fields from the packet, kept even when [timestamp] is not
  /// used as [HealthMeasurement.recordedAt].
  final String? deviceTime;
  final double? pulse;
  final int? userId;
  final int? status;

  /// [receiveTime] is when the phone got the packet (`DateTime.now()`).
  /// An implausible cuff clock is kept only in `values['device_time']`.
  HealthMeasurement toMeasurement(DateTime receiveTime) {
    final device = timestamp;
    final useDevice =
        device != null && bloodPressureClockPlausible(device, receiveTime);
    final recorded = useDevice ? device : receiveTime;
    return HealthMeasurement(
      type: 'blood_pressure',
      unit: unit,
      recordedAt: recorded.toUtc(),
      values: {
        'systolic': systolic,
        'diastolic': diastolic,
        'mean_arterial': meanArterial,
        if (pulse != null) 'pulse': pulse,
        if (userId != null) 'user_id': userId,
        if (status != null) 'status': status,
        'timestamp_from_device': useDevice,
        if (deviceTime != null) 'device_time': deviceTime,
      },
    );
  }
}

/// Parses Blood Pressure Measurement (0x2A35).
BloodPressureReading parseBloodPressure(List<int> data) {
  final reader = _ByteReader(data);
  final flags = reader.u8();
  final unit = (flags & 0x01) == 0 ? 'mmHg' : 'kPa';
  final systolic = _required(reader.sfloat(), 'systolic');
  final diastolic = _required(reader.sfloat(), 'diastolic');
  final mean = _required(reader.sfloat(), 'mean_arterial');
  DateTime? timestamp;
  String? deviceTime;
  if ((flags & 0x02) != 0) {
    final stamp = reader.dateTime();
    timestamp = stamp.timestamp;
    deviceTime = stamp.deviceTime;
  }
  double? pulse;
  if ((flags & 0x04) != 0) {
    pulse = _required(reader.sfloat(), 'pulse');
  }
  int? userId;
  if ((flags & 0x08) != 0) {
    userId = reader.u8();
  }
  int? status;
  if ((flags & 0x10) != 0) {
    status = reader.u16();
  }
  return BloodPressureReading(
    systolic: systolic,
    diastolic: diastolic,
    meanArterial: mean,
    unit: unit,
    timestamp: timestamp,
    deviceTime: deviceTime,
    pulse: pulse,
    userId: userId,
    status: status,
  );
}

/// Date Time characteristic (0x2A08), little-endian year.
///
/// The cuff stores a local wall clock. Callers may pass a UTC [DateTime];
/// the bytes are the phone's local fields, not [DateTime.toUtc].
List<int> encodeDateTime(DateTime time) {
  final wall = time.toLocal();
  final year = wall.year;
  return [
    year & 0xff,
    (year >> 8) & 0xff,
    wall.month,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second,
  ];
}

/// Current Time characteristic (0x2A2B). Day of week uses 1 = Monday.
List<int> encodeCurrentTime(DateTime time) {
  final wall = time.toLocal();
  return [...encodeDateTime(wall), wall.weekday, 0, 0x01];
}

String formatBleDateTime(
  int year,
  int month,
  int day,
  int hour,
  int minute,
  int second,
) {
  String two(int value) => value.toString().padLeft(2, '0');
  return '${year.toString().padLeft(4, '0')}-'
      '${two(month)}-${two(day)}T'
      '${two(hour)}:${two(minute)}:${two(second)}';
}

double _required(double? value, String field) {
  if (value == null || value.isInfinite) {
    throw FormatException('blood pressure $field is not a finite SFLOAT');
  }
  return value;
}

class _DateStamp {
  const _DateStamp({required this.timestamp, required this.deviceTime});

  final DateTime? timestamp;
  final String deviceTime;
}

class _ByteReader {
  _ByteReader(this.data);

  final List<int> data;
  int offset = 0;

  int u8() {
    _need(1);
    return data[offset++] & 0xff;
  }

  int u16() {
    _need(2);
    final value = u16le(data, offset);
    offset += 2;
    return value;
  }

  double? sfloat() {
    final word = u16();
    return Sfloat.decode(word);
  }

  _DateStamp dateTime() {
    final year = u16();
    final month = u8();
    final day = u8();
    final hour = u8();
    final minute = u8();
    final second = u8();
    final deviceTime = formatBleDateTime(
      year,
      month,
      day,
      hour,
      minute,
      second,
    );
    final probe = DateTime(year, month, day);
    final valid =
        year >= 1 &&
        probe.year == year &&
        probe.month == month &&
        probe.day == day &&
        hour <= 23 &&
        minute <= 59 &&
        second <= 59;
    return _DateStamp(
      timestamp: valid
          ? DateTime(year, month, day, hour, minute, second)
          : null,
      deviceTime: deviceTime,
    );
  }

  void _need(int count) {
    if (offset + count > data.length) {
      throw const FormatException('truncated blood pressure packet');
    }
  }
}
