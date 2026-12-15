import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:bylwapp/ble/ble_client.dart';
import 'package:bylwapp/ble/scan_order.dart';
import 'package:bylwapp/settings/settings_store.dart';
import 'package:bylwapp/ui/app_shell.dart';

BleScanHit hit(String name, String address, int rssi, [String? driver]) =>
    BleScanHit(name: name, address: address, rssi: rssi, driverId: driver);

KnownBleDevice known(String name, String address, String driver, int minute) =>
    KnownBleDevice(
      name: name,
      address: address,
      driverId: driver,
      lastConnectedAt: DateTime.utc(2026, 12, 15, 8, minute),
    );

void main() {
  group('device list order', () {
    test(
      'connected-before health devices lead, then other health, then the rest',
      () {
        final entries = orderScanEntries(
          [
            hit('Pixel Buds', 'AA:00', -30),
            hit('H303', 'AA:01', -70, 'heart_rate'),
            hit('YE680B', 'AA:02', -80, 'blood_pressure'),
            hit('Living room TV', 'AA:03', -40),
            hit('R02_AB12', 'AA:04', -90, 'yawell_ring'),
            hit('Yuwell BP', 'AA:05', -50, 'blood_pressure'),
          ],
          [
            known('YE680B', 'aa:02', 'blood_pressure', 1),
            known('R02_AB12', 'AA:04', 'yawell_ring', 5),
            // Out of range now, but still offered for reconnecting.
            known('Strap', 'AA:09', 'heart_rate', 3),
          ],
        );
        expect(
          [for (final e in entries) e.hit.address],
          [
            'AA:04', // known, most recent
            'AA:09', // known, not in range
            'AA:02', // known, oldest
            'AA:05', // other health, stronger signal
            'AA:01',
            'AA:00', // non-health, stronger signal
            'AA:03',
          ],
        );
        expect(entries[1].inRange, isFalse);
        expect(entries[2].known, isTrue);
        expect(entries[3].known, isFalse);
        expect(entries.last.health, isFalse);
      },
    );

    test('a saved driver identifies a device whose packet had no name', () {
      final entries = orderScanEntries(
        [hit('', 'AA:07', -60), hit('Headset', 'AA:08', -20)],
        [known('YE680B', 'AA:07', 'blood_pressure', 1)],
      );
      expect(entries.first.hit.address, 'AA:07');
      expect(entries.first.hit.driverId, 'blood_pressure');
    });

    test('auto reconnect only picks a known health device in range', () {
      expect(
        autoReconnectCandidate(
          orderScanEntries(
            [hit('YE680B', 'AA:02', -80, 'blood_pressure')],
            [
              known('Ring', 'AA:04', 'yawell_ring', 9),
              known('YE680B', 'AA:02', 'blood_pressure', 1),
            ],
          ),
        )?.hit.address,
        'AA:02',
      );
      expect(
        autoReconnectCandidate(
          orderScanEntries([hit('H303', 'AA:01', -40, 'heart_rate')], const []),
        ),
        isNull,
      );
    });
  });

  group('connected-before devices', () {
    test(
      'every health driver is remembered, newest first, once per address',
      () async {
        final settings = MemorySettingsStore();
        await rememberLinkedDevice(
          settings,
          hit('H303', 'AA:01', -50, 'heart_rate'),
          now: DateTime.utc(2026, 12, 15, 8),
        );
        await rememberLinkedDevice(
          settings,
          hit('YE680B', 'AA:02', -50, 'blood_pressure'),
          now: DateTime.utc(2026, 12, 15, 9),
        );
        await rememberLinkedDevice(settings, hit('Headset', 'AA:03', -20));
        await rememberLinkedDevice(
          settings,
          hit('H303', 'aa:01', -50, 'heart_rate'),
          now: DateTime.utc(2026, 12, 15, 10),
        );
        final devices = await settings.getKnownDevices();
        expect(
          [for (final d in devices) d.driverId],
          ['heart_rate', 'blood_pressure'],
        );
        expect((await preferredReconnectDevice(settings))?.address, 'aa:01');
      },
    );

    test('the list keeps the newest $knownDeviceLimit devices', () {
      var list = <KnownBleDevice>[];
      for (var i = 0; i < knownDeviceLimit + 5; i++) {
        list = mergeKnownDevice(list, known('D$i', 'AA:$i', 'heart_rate', i));
      }
      expect(list, hasLength(knownDeviceLimit));
      expect(list.first.name, 'D${knownDeviceLimit + 4}');
    });

    test(
      'preferences store survives a restart and auto reconnect defaults on',
      () async {
        SharedPreferences.setMockInitialValues({});
        final first = SharedPreferencesSettingsStore(
          await SharedPreferences.getInstance(),
        );
        expect(await first.getAutoReconnect(), isTrue);
        await first.rememberKnownDevice(
          known('YE680B', 'AA:02', 'blood_pressure', 1),
        );
        await first.setAutoReconnect(false);

        final again = SharedPreferencesSettingsStore(
          await SharedPreferences.getInstance(),
        );
        final devices = await again.getKnownDevices();
        expect(devices.single.name, 'YE680B');
        expect(
          devices.single.lastConnectedAt,
          DateTime.utc(2026, 12, 15, 8, 1),
        );
        expect(await again.getAutoReconnect(), isFalse);
      },
    );

    test('a damaged saved list is ignored instead of crashing', () {
      expect(decodeKnownDevices('not json'), isEmpty);
      expect(decodeKnownDevices('{"a":1}'), isEmpty);
      expect(
        decodeKnownDevices(
          '[{"address":"AA:01"},{"address":"AA:02","driver":"heart_rate","at":"2026-12-15T08:00:00Z"}]',
        ),
        hasLength(1),
      );
    });
  });
}
