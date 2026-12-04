import 'package:flutter_test/flutter_test.dart';

import 'package:bylwapp/ble/ble_client.dart';
import 'package:bylwapp/ble/blood_pressure/bp_parser.dart';
import 'package:bylwapp/settings/settings_store.dart';
import 'package:bylwapp/ui/app_shell.dart';

void main() {
  test('parses a mmHg measurement as a local wall clock', () {
    // Flags 0x06: mmHg (bit 0 clear), timestamp, pulse.
    // 120 / 80 / 93 mmHg, 2026-11-27 08:15:09, pulse 70.
    const packet = [
      0x06,
      0x78,
      0x00,
      0x50,
      0x00,
      0x5D,
      0x00,
      0xEA,
      0x07,
      0x0B,
      0x1B,
      0x08,
      0x0F,
      0x09,
      0x46,
      0x00,
    ];

    final reading = parseBloodPressure(packet);
    expect(reading.unit, 'mmHg');
    expect(reading.systolic, 120);
    expect(reading.diastolic, 80);
    expect(reading.meanArterial, 93);
    expect(reading.pulse, 70);
    final stamp = reading.timestamp!;
    expect(stamp.isUtc, isFalse);
    expect(
      [
        stamp.year,
        stamp.month,
        stamp.day,
        stamp.hour,
        stamp.minute,
        stamp.second,
      ],
      [2026, 11, 27, 8, 15, 9],
    );
    expect(reading.deviceTime, '2026-11-27T08:15:09');

    final receive = DateTime(2026, 11, 27, 8, 16, 0);
    final measurement = reading.toMeasurement(receive);
    expect(measurement.type, 'blood_pressure');
    expect(measurement.values['timestamp_from_device'], isTrue);
    expect(measurement.recordedAt, stamp.toUtc());
    expect(measurement.values['device_time'], '2026-11-27T08:15:09');
  });

  test('keeps a cuff stamp that is only a few minutes off the phone', () {
    final receive = DateTime(2026, 12, 3, 19, 52, 23);
    final reading = BloodPressureReading(
      systolic: 120,
      diastolic: 72,
      meanArterial: 88,
      unit: 'mmHg',
      timestamp: DateTime(2026, 12, 3, 19, 50, 0),
      deviceTime: '2026-12-03T19:50:00',
      pulse: 79,
    );
    final measurement = reading.toMeasurement(receive);
    expect(measurement.values['timestamp_from_device'], isTrue);
    expect(measurement.recordedAt, DateTime(2026, 12, 3, 19, 50).toUtc());
  });

  test('uses receive time when the YE680B clock is months behind', () {
    // Phone capture 2026-12-03: 120/72 mmHg, MAP 88, pulse 79.
    // Device Date Time in the packet is 2026-06-03 11:52:23.
    const packet = [
      0x1e,
      0x78,
      0x00,
      0x48,
      0x00,
      0x58,
      0x00,
      0xea,
      0x07,
      0x06,
      0x03,
      0x0b,
      0x34,
      0x17,
      0x4f,
      0x00,
      0x00,
      0x00,
      0x00,
    ];
    final reading = parseBloodPressure(packet);
    expect(reading.unit, 'mmHg');
    expect(reading.systolic, 120);
    expect(reading.diastolic, 72);
    expect(reading.meanArterial, 88);
    expect(reading.pulse, 79);
    expect(reading.userId, 0);
    expect(reading.status, 0);
    final device = reading.timestamp!;
    expect(device.isUtc, isFalse);
    expect(
      [
        device.year,
        device.month,
        device.day,
        device.hour,
        device.minute,
        device.second,
      ],
      [2026, 6, 3, 11, 52, 23],
    );

    final receive = DateTime(2026, 12, 3, 19, 52, 23);
    expect(bloodPressureClockPlausible(device, receive), isFalse);
    final measurement = reading.toMeasurement(receive);
    expect(measurement.recordedAt, receive.toUtc());
    expect(measurement.values['timestamp_from_device'], isFalse);
    expect(measurement.values['device_time'], '2026-06-03T11:52:23');
    expect(measurement.values['systolic'], 120);
    expect(measurement.values['pulse'], 79);
  });

  test('a stamp just inside three days stays, one step past does not', () {
    final receive = DateTime(2026, 12, 3, 12);
    final inside = receive.subtract(bloodPressureClockSkew);
    final outside = inside.subtract(const Duration(seconds: 1));
    final kept = BloodPressureReading(
      systolic: 1,
      diastolic: 1,
      meanArterial: 1,
      unit: 'mmHg',
      timestamp: inside,
      deviceTime: 'kept',
    ).toMeasurement(receive);
    final dropped = BloodPressureReading(
      systolic: 1,
      diastolic: 1,
      meanArterial: 1,
      unit: 'mmHg',
      timestamp: outside,
      deviceTime: '2026-11-30T11:59:59',
    ).toMeasurement(receive);
    expect(kept.values['timestamp_from_device'], isTrue);
    expect(kept.recordedAt, inside.toUtc());
    expect(dropped.values['timestamp_from_device'], isFalse);
    expect(dropped.recordedAt, receive.toUtc());
    expect(dropped.values['device_time'], '2026-11-30T11:59:59');
  });

  test(
    'uses kPa when the unit flag is set and falls back when time is absent',
    () {
      const packet = [0x01, 0x78, 0x00, 0x50, 0x00, 0x5D, 0x00];
      final reading = parseBloodPressure(packet);
      expect(reading.unit, 'kPa');
      expect(reading.timestamp, isNull);
      expect(reading.deviceTime, isNull);
      final fallback = DateTime.utc(2026, 1, 2, 3, 4, 5);
      expect(reading.toMeasurement(fallback).recordedAt, fallback);
      expect(
        reading.toMeasurement(fallback).values['timestamp_from_device'],
        isFalse,
      );
    },
  );

  test('encodes the local wall clock into date time and current time', () {
    final time = DateTime(2026, 11, 27, 8, 15, 9);
    expect(time.isUtc, isFalse);
    expect(encodeDateTime(time), [0xEA, 0x07, 0x0B, 0x1B, 0x08, 0x0F, 0x09]);
    expect(encodeCurrentTime(time), [
      0xEA,
      0x07,
      0x0B,
      0x1B,
      0x08,
      0x0F,
      0x09,
      DateTime.friday,
      0x00,
      0x01,
    ]);
    final utc = DateTime.utc(2026, 11, 27, 8, 15, 9);
    final wall = utc.toLocal();
    expect(encodeDateTime(utc), [
      wall.year & 0xff,
      (wall.year >> 8) & 0xff,
      wall.month,
      wall.day,
      wall.hour,
      wall.minute,
      wall.second,
    ]);
    expect(encodeCurrentTime(utc)[7], wall.weekday);
  });

  test('rejects a truncated packet', () {
    expect(() => parseBloodPressure(const [0x00, 0x78]), throwsFormatException);
  });

  test('keeps an impossible calendar in device_time and uses receive time', () {
    const packet = [
      0x02,
      0x78,
      0x00,
      0x50,
      0x00,
      0x5D,
      0x00,
      0xEA,
      0x07,
      0x02,
      0x1F,
      0x08,
      0x0F,
      0x09,
    ];
    final reading = parseBloodPressure(packet);
    expect(reading.timestamp, isNull);
    expect(reading.deviceTime, '2026-02-31T08:15:09');
    final receive = DateTime(2026, 12, 3, 19, 52);
    final measurement = reading.toMeasurement(receive);
    expect(measurement.recordedAt, receive.toUtc());
    expect(measurement.values['device_time'], '2026-02-31T08:15:09');
    expect(measurement.values['timestamp_from_device'], isFalse);
  });

  test('the blood pressure page scan is longer than the default scan', () {
    expect(bloodPressurePageScanTimeout, greaterThan(defaultBleScanTimeout));
    expect(defaultBleScanTimeout, const Duration(seconds: 8));
  });

  test('last blood pressure monitor is remembered like the ring', () async {
    final settings = MemorySettingsStore();
    expect(await settings.getLastBp(), isNull);
    expect(await preferredReconnectDriver(settings), isNull);

    await rememberLinkedDevice(
      settings,
      const BleScanHit(
        name: 'YE680B',
        address: 'AF:4B:6A:22:6C:BF',
        rssi: -50,
        driverId: 'blood_pressure',
      ),
    );
    final saved = await settings.getLastBp();
    expect(saved?.name, 'YE680B');
    expect(saved?.address, 'AF:4B:6A:22:6C:BF');
    expect(await preferredReconnectDriver(settings), 'blood_pressure');

    await rememberLinkedDevice(
      settings,
      const BleScanHit(
        name: 'R12',
        address: 'AA:BB:CC:DD:EE:01',
        rssi: -40,
        driverId: 'yawell_ring',
      ),
    );
    expect(await settings.getLastRing(), isNotNull);
    expect(await preferredReconnectDriver(settings), 'yawell_ring');

    await rememberLinkedDevice(
      settings,
      const BleScanHit(
        name: 'YE680B',
        address: 'AF:4B:6A:22:6C:BF',
        rssi: -48,
        driverId: 'blood_pressure',
      ),
    );
    expect(await preferredReconnectDriver(settings), 'blood_pressure');

    await settings.setLastBp(name: '', address: '');
    expect(await preferredReconnectDriver(settings), 'yawell_ring');
  });
}
