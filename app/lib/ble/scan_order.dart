import 'package:bylwapp/ble/ble_client.dart';
import 'package:bylwapp/settings/settings_store.dart';

/// One row of the device list.
class ScanEntry {
  const ScanEntry({
    required this.hit,
    required this.known,
    required this.inRange,
    this.lastConnectedAt,
  });

  final BleScanHit hit;

  /// Connected successfully before.
  final bool known;

  /// Seen in the current scan. A known device that is not seen is still
  /// listed so it can be reconnected by address.
  final bool inRange;

  final DateTime? lastConnectedAt;

  /// A blood-pressure cuff, heart-rate strap or ring.
  bool get health => hit.driverId != null;
}

/// Health devices that connected before come first (most recent first), then
/// other health devices, then everything else (both by signal strength).
List<ScanEntry> orderScanEntries(
  List<BleScanHit> hits,
  List<KnownBleDevice> known,
) {
  final byAddress = <String, KnownBleDevice>{
    for (final device in known) device.address.toUpperCase(): device,
  };
  final seen = <String>{};
  final entries = <ScanEntry>[];
  for (final hit in hits) {
    final key = hit.address.toUpperCase();
    if (!seen.add(key)) continue;
    final memory = byAddress[key];
    entries.add(
      ScanEntry(
        hit: memory == null || hit.driverId != null
            ? hit
            : BleScanHit(
                name: hit.name,
                address: hit.address,
                rssi: hit.rssi,
                // One packet may lack the name or service; the saved link knows.
                driverId: memory.driverId,
              ),
        known: memory != null,
        inRange: true,
        lastConnectedAt: memory?.lastConnectedAt,
      ),
    );
  }
  for (final device in known) {
    if (seen.contains(device.address.toUpperCase())) continue;
    seen.add(device.address.toUpperCase());
    entries.add(
      ScanEntry(
        hit: BleScanHit(
          name: device.name,
          address: device.address,
          rssi: 0,
          driverId: device.driverId,
        ),
        known: true,
        inRange: false,
        lastConnectedAt: device.lastConnectedAt,
      ),
    );
  }
  int group(ScanEntry entry) {
    if (entry.health && entry.known) return 0;
    if (entry.health) return 1;
    return 2;
  }

  final indexed = [
    for (var i = 0; i < entries.length; i++) (entry: entries[i], index: i),
  ];
  indexed.sort((a, b) {
    final ga = group(a.entry);
    final gb = group(b.entry);
    if (ga != gb) return ga - gb;
    if (ga == 0) {
      final at = (b.entry.lastConnectedAt ?? DateTime(0)).compareTo(
        a.entry.lastConnectedAt ?? DateTime(0),
      );
      if (at != 0) return at;
    }
    if (a.entry.inRange != b.entry.inRange) return a.entry.inRange ? -1 : 1;
    final rssi = b.entry.hit.rssi - a.entry.hit.rssi;
    if (rssi != 0) return rssi;
    return a.index - b.index;
  });
  return [for (final item in indexed) item.entry];
}

/// The device to reconnect on its own: the most recent known health device
/// that is in range now.
ScanEntry? autoReconnectCandidate(List<ScanEntry> entries) {
  for (final entry in entries) {
    if (entry.known && entry.health && entry.inRange) return entry;
  }
  return null;
}
