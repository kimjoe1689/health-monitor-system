import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/ble/ble_client.dart';
import 'package:bylwapp/ble/device_manager.dart';
import 'package:bylwapp/ble/driver_registry.dart';
import 'package:bylwapp/ble/ring/ring_sync.dart';
import 'package:bylwapp/ble/scan_order.dart';
import 'package:bylwapp/data/health_repository.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/models/health_record.dart';
import 'package:bylwapp/screens/device_detail_screen.dart';
import 'package:bylwapp/settings/settings_store.dart';

class ScanScreen extends StatefulWidget {
  const ScanScreen({
    super.key,
    required this.repository,
    required this.ble,
    this.onReading,
    this.embedded = false,
    this.devices,
    this.onOpenKind,
    this.onConnected,
    this.settings,
  });

  final HealthRepository repository;
  final BleClient ble;
  final Future<void> Function(HealthMeasurement measurement, BleScanHit hit)?
  onReading;
  final bool embedded;
  final BleDeviceManager? devices;
  final void Function(String kind)? onOpenKind;
  final Future<void> Function(BleScanHit hit)? onConnected;

  /// Supplies devices that connected before and the auto-reconnect switch.
  final SettingsStore? settings;

  @override
  State<ScanScreen> createState() => _ScanScreenState();
}

class _ScanScreenState extends State<ScanScreen>
    with SingleTickerProviderStateMixin {
  List<BleScanHit> _hits = const [];
  StreamSubscription<List<BleScanHit>>? _sub;
  late final AnimationController _spin = AnimationController(
    vsync: this,
    duration: const Duration(seconds: 2),
  );
  bool _scanning = false;
  bool _busy = false;
  List<KnownBleDevice> _known = const [];
  bool _autoReconnect = false;

  /// Addresses already tried automatically on this page, so a device that
  /// refuses is not retried on every scan packet.
  final Set<String> _autoTried = {};

  @override
  void initState() {
    super.initState();
    _sub = widget.ble.scanHits.listen((hits) {
      if (mounted) {
        setState(() => _hits = hits);
        _maybeAutoConnect();
      }
    });
    _loadKnown();
  }

  Future<void> _loadKnown() async {
    final settings = widget.settings;
    if (settings == null) return;
    final known = await settings.getKnownDevices();
    final auto = await settings.getAutoReconnect();
    if (!mounted) return;
    setState(() {
      _known = known;
      _autoReconnect = auto;
    });
  }

  /// A device that connected before reconnects as soon as a scan sees it,
  /// unless the user turned that off or something is already connecting.
  void _maybeAutoConnect() {
    final devices = widget.devices;
    if (!_autoReconnect || _busy || devices == null) return;
    if (devices.phase != BleLinkPhase.disconnected) return;
    final candidate = autoReconnectCandidate(orderScanEntries(_hits, _known));
    if (candidate == null) return;
    if (!_autoTried.add(candidate.hit.address.toUpperCase())) return;
    _connect(candidate.hit, auto: true);
  }

  @override
  void dispose() {
    _sub?.cancel();
    _spin.dispose();
    super.dispose();
  }

  Future<void> _toggleScan() async {
    if (_scanning) {
      await widget.ble.stopScan();
      if (!mounted) return;
      _spin.stop();
      setState(() => _scanning = false);
      return;
    }
    setState(() => _scanning = true);
    _spin.repeat();
    try {
      await widget.ble.startScan();
    } catch (error) {
      _message((l) => l.scanFailed('$error'));
      if (mounted) {
        setState(() => _scanning = false);
      }
    }
  }

  Future<void> _connect(BleScanHit hit, {bool auto = false}) async {
    final driver = driverById(hit.driverId);
    if (widget.devices?.isConnectedTo(hit.address) == true) {
      await _openDetail(hit);
      return;
    }
    setState(() => _busy = true);
    try {
      await widget.ble.stopScan();
      await widget.ble.connect(
        hit: hit,
        onMeasurement: (measurement) async {
          if (widget.onReading != null) {
            await widget.onReading!(measurement, hit);
            return;
          }
          await widget.repository.upsertDevice(
            HealthDevice(
              name: hit.name,
              kind: driver?.kind ?? measurement.type,
              address: hit.address,
              model:
                  driver?.targetModel ??
                  (measurement.type == 'heart_rate' ? 'Magene H303' : hit.name),
            ),
          );
          await widget.repository.insertMeasurement(hit.address, measurement);
        },
      );
      if (mounted) {
        setState(() => _scanning = false);
      }
      await widget.onConnected?.call(hit);
      _message((l) => l.scanConnectedTo(hit.name));
      await _loadKnown();
    } catch (error) {
      if (!auto) _message((l) => l.connectFailed('$error'));
    } finally {
      if (mounted) {
        setState(() => _busy = false);
      }
    }
  }

  Future<void> _sync() async {
    final hit = widget.devices?.phase == BleLinkPhase.connected
        ? widget.devices?.device
        : null;
    final driver = driverById(hit?.driverId);
    if (hit == null || driver == null) {
      return;
    }
    setState(() => _busy = true);
    try {
      final count = await widget.ble.syncConnected(
        temperatureLoggingEnabled: false,
      );
      _message(
        (l) => driver.id == 'heart_rate'
            ? l.scanHeartStrapLiveOnly
            : l.scanSyncParsed(count),
      );
    } catch (error) {
      _message((l) => l.syncFailed('$error'));
    } finally {
      if (mounted) {
        setState(() => _busy = false);
      }
    }
  }

  Future<void> _openDetail(BleScanHit hit) async {
    final kind = driverById(hit.driverId)?.kind;
    if (kind != null && widget.onOpenKind != null) {
      widget.onOpenKind!(kind);
      return;
    }
    if (kind == null || !mounted) {
      return;
    }
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (context) => DeviceDetailScreen(
          kind: kind,
          devices: widget.devices,
          ble: widget.ble,
          onReading: widget.onReading,
          onConnected: widget.onConnected,
        ),
      ),
    );
  }

  void _message(String Function(AppLocalizations l) text) {
    if (!mounted) {
      return;
    }
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(text(context.l10n))));
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final devices = widget.devices;
    final connected = devices?.phase == BleLinkPhase.connected
        ? devices?.device
        : null;
    final temperature =
        connected != null && ringNameSupportsTemperature(connected.name);
    final entries = orderScanEntries(_hits, _known);
    final content = ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(l.navDevices, style: Theme.of(context).textTheme.headlineSmall),
        const SizedBox(height: 8),
        Text(l.scanSteps),
        const SizedBox(height: 12),
        Center(
          child: RotationTransition(
            turns: _spin,
            child: Icon(
              Icons.radar,
              size: 72,
              color: Theme.of(context).colorScheme.primary,
            ),
          ),
        ),
        const SizedBox(height: 8),
        Align(
          child: FilledButton.icon(
            onPressed: _busy ? null : _toggleScan,
            icon: Icon(_scanning ? Icons.stop : Icons.bluetooth_searching),
            label: Text(_scanning ? l.scanStop : l.scanStart),
          ),
        ),
        if (devices?.device != null) ...[
          const SizedBox(height: 12),
          Text('${_phaseText(l, devices!.phase)} ${devices.device!.name}'),
        ],
        if (connected != null) ...[
          OutlinedButton(
            onPressed: _busy ? null : _sync,
            child: Text(l.scanReadHistory),
          ),
          if (temperature) Text(l.scanTemperatureHint),
        ],
        if (_known.isNotEmpty) ...[
          const SizedBox(height: 4),
          Text(_autoReconnect ? l.scanAutoReconnectOn : l.scanAutoReconnectOff),
        ],
        const SizedBox(height: 12),
        if (entries.isEmpty)
          Card(
            child: ListTile(
              title: Text(l.scanEmptyTitle),
              subtitle: Text(l.scanEmptyHint),
            ),
          )
        else
          for (final entry in entries)
            Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                key: ValueKey('scan-${entry.hit.address}'),
                leading: Icon(
                  entry.known
                      ? Icons.bluetooth_connected
                      : entry.health
                      ? Icons.bluetooth
                      : Icons.bluetooth_disabled,
                ),
                title: Text(entry.hit.name),
                subtitle: Text(_entryDetail(l, entry)),
                trailing: FilledButton.tonal(
                  onPressed: _busy
                      ? null
                      : () => devices?.isConnectedTo(entry.hit.address) == true
                            ? _openDetail(entry.hit)
                            : _connect(entry.hit),
                  child: Text(
                    devices?.isConnectedTo(entry.hit.address) == true
                        ? l.phaseConnected
                        : l.actionConnect,
                  ),
                ),
                onTap: () => _openDetail(entry.hit),
              ),
            ),
      ],
    );
    if (widget.embedded) return content;
    return Scaffold(
      appBar: AppBar(title: Text(l.navDevices)),
      body: content,
    );
  }
}

String _entryDetail(AppLocalizations l, ScanEntry entry) {
  final hit = entry.hit;
  final kind = driverById(hit.driverId)?.displayName ?? l.scanUnrecognized;
  final parts = <String>[
    if (entry.known) l.scanKnownDevice,
    if (entry.inRange) '${hit.rssi} dBm' else l.scanNotInRange,
    kind,
    hit.address,
  ];
  return parts.join(' · ');
}

String _phaseText(AppLocalizations l, BleLinkPhase phase) {
  return switch (phase) {
    BleLinkPhase.connecting => l.phaseConnecting,
    BleLinkPhase.connected => l.phaseConnected,
    BleLinkPhase.disconnected => l.phaseDisconnected,
  };
}
