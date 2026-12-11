import 'package:bylwapp/ble/driver_registry.dart';
import 'package:bylwapp/ble/uuids.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('H303 is a heart-rate strap from its name, service, or belt appearance', () {
    expect(
      identifyScan(advertisedName: 'H303', serviceUuids: const [])?.id,
      'heart_rate',
    );
    expect(
      identifyScan(advertisedName: 'h-303', serviceUuids: const [])?.id,
      'heart_rate',
    );
    expect(
      identifyScan(advertisedName: 'Magene H303', serviceUuids: const [])?.id,
      'heart_rate',
    );
    expect(
      identifyScan(
        advertisedName: '58291',
        serviceUuids: const [],
        serviceDataUuids: [hrServiceUuid],
      )?.id,
      'heart_rate',
    );
    expect(
      identifyScan(
        advertisedName: '',
        serviceUuids: const [],
        appearance: heartRateBeltAppearance,
      )?.id,
      'heart_rate',
    );
    expect(
      identifyScan(advertisedName: '58291', serviceUuids: const []),
      isNull,
    );
    expect(driverForServices([hrServiceUuid])?.id, 'heart_rate');
    expect(driverForServices(['180d'])?.id, 'heart_rate');
    expect(
      driverForServices(['not-a-uuid', hrServiceUuid])?.id,
      'heart_rate',
    );
  });

  test('a later packet can still show the name from the earlier one', () {
    expect(
      scanDisplayName(advName: '', cachedName: 'H303', platformName: ''),
      'H303',
    );
    expect(
      scanDisplayName(advName: '', cachedName: '', platformName: 'Magene H303'),
      'Magene H303',
    );
  });

  test('a cuff and a ring are not labeled as the chest strap', () {
    expect(
      identifyScan(advertisedName: 'YE680B', serviceUuids: const [])?.id,
      'blood_pressure',
    );
    expect(
      identifyScan(
        advertisedName: 'R09_1234',
        serviceUuids: const [],
        appearance: heartRateBeltAppearance,
      )?.id,
      'yawell_ring',
    );
  });
}
