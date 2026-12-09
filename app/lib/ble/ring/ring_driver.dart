import 'package:bylwapp/ble/device_driver.dart';
import 'package:bylwapp/ble/ring/ring_parser.dart';
import 'package:bylwapp/ble/ring/ring_sync.dart';
import 'package:bylwapp/ble/uuids.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/models/health_record.dart';

class YawellRingDriver implements HealthDeviceDriver {
  const YawellRingDriver();

  @override
  String get id => 'yawell_ring';

  @override
  String get displayName => appStrings.driverRing;

  @override
  String get kind => 'ring';

  @override
  String get targetModel => 'Colmi R series';

  @override
  List<GattWatch> get watches => const [
    GattWatch(
      serviceUuid: ringServiceV1Uuid,
      characteristicUuid: ringNotifyV1Uuid,
      indicate: false,
    ),
    GattWatch(
      serviceUuid: ringServiceV2Uuid,
      characteristicUuid: ringNotifyV2Uuid,
      indicate: false,
    ),
  ];

  @override
  bool matches({
    required String advertisedName,
    required List<String> serviceUuids,
  }) {
    return ringNameMatches(advertisedName) ||
        serviceListHas(serviceUuids, ringServiceV1Uuid) ||
        serviceListHas(serviceUuids, ringServiceV2Uuid);
  }

  bool supportsTemperature(String advertisedName) =>
      ringNameSupportsTemperature(advertisedName);

  @override
  List<HealthMeasurement> parse(
    String characteristicUuid,
    List<int> packet, {
    required DateTime now,
  }) {
    final local = now.toLocal();
    final today = DateTime(local.year, local.month, local.day);
    return parseRingPacket(packet, today: today, now: now).measurements;
  }
}
