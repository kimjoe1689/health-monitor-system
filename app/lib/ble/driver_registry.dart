import 'package:bylwapp/ble/blood_pressure/bp_driver.dart';
import 'package:bylwapp/ble/device_driver.dart';
import 'package:bylwapp/ble/heart_rate/hr_driver.dart';
import 'package:bylwapp/ble/heart_rate/hr_names.dart';
import 'package:bylwapp/ble/ring/ring_driver.dart';
import 'package:bylwapp/ble/ring/ring_sync.dart';

export 'package:bylwapp/ble/heart_rate/hr_names.dart';

const bloodPressureDriver = BloodPressureDriver();
const heartRateDriver = HeartRateDriver();
const yawellRingDriver = YawellRingDriver();

/// Prefer the cached device name. One advertising packet often has the local
/// name, and the next packet has only the service list.
String scanDisplayName({
  required String advName,
  required String cachedName,
  required String platformName,
}) {
  for (final candidate in [advName, cachedName, platformName]) {
    final trimmed = candidate.trim();
    if (trimmed.isNotEmpty) {
      return trimmed;
    }
  }
  return '';
}

const healthDrivers = <HealthDeviceDriver>[
  bloodPressureDriver,
  heartRateDriver,
  yawellRingDriver,
];

HealthDeviceDriver? driverById(String? id) {
  for (final driver in healthDrivers) {
    if (driver.id == id) {
      return driver;
    }
  }
  return null;
}

HealthDeviceDriver? matchDriver({
  required String advertisedName,
  required List<String> serviceUuids,
}) {
  final name = advertisedName.toUpperCase();
  if (name.contains('YE680') ||
      name.contains('YUWELL') ||
      advertisedName.contains('血压')) {
    return bloodPressureDriver;
  }
  if (heartRateName(advertisedName)) {
    return heartRateDriver;
  }
  if (ringNameMatches(advertisedName)) {
    return yawellRingDriver;
  }
  for (final driver in healthDrivers) {
    if (driver.matches(
      advertisedName: advertisedName,
      serviceUuids: serviceUuids,
    )) {
      return driver;
    }
  }
  return null;
}

/// H303 may put its name, the Heart Rate service, or the belt appearance in
/// different packets. Any one of those is enough.
HealthDeviceDriver? identifyScan({
  required String advertisedName,
  required List<String> serviceUuids,
  List<String> serviceDataUuids = const [],
  int? appearance,
}) {
  final driver = matchDriver(
    advertisedName: advertisedName,
    serviceUuids: [...serviceUuids, ...serviceDataUuids],
  );
  if (driver != null) {
    return driver;
  }
  if (heartRateAppearance(appearance)) {
    return heartRateDriver;
  }
  return null;
}

/// Used after a connection, when the advertisement did not carry the name.
HealthDeviceDriver? driverForServices(Iterable<String> serviceUuids) {
  return matchDriver(
    advertisedName: '',
    serviceUuids: serviceUuids.toList(),
  );
}
