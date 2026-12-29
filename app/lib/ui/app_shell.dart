import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:crypto/crypto.dart';
import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/account/account_client.dart';
import 'package:bylwapp/account/account_store.dart';
import 'package:bylwapp/api/device_register.dart';
import 'package:bylwapp/api/server_client.dart';
import 'package:bylwapp/ble/ble_client.dart';
import 'package:bylwapp/ble/ring/ring_actions.dart';
import 'package:bylwapp/ble/ring/ring_sync.dart';
import 'package:bylwapp/ble/ring/ring_trace.dart';
import 'package:bylwapp/ble/bylw_log.dart';
import 'package:bylwapp/ble/device_manager.dart';
import 'package:bylwapp/ble/driver_registry.dart';
import 'package:bylwapp/data/health_repository.dart';
import 'package:bylwapp/journal/canonical_event.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/models/health_record.dart';
import 'package:bylwapp/screens/debug_screen.dart';
import 'package:bylwapp/screens/device_detail_screen.dart';
import 'package:bylwapp/screens/scan_screen.dart';
import 'package:bylwapp/screens/settings_screen.dart';
import 'package:bylwapp/screens/study_screens.dart';
import 'package:bylwapp/settings/settings_store.dart';
import 'package:bylwapp/ui/demo_catalog.dart';
import 'package:bylwapp/ui/home_dashboard.dart';
import 'package:bylwapp/ui/ring_control_page.dart';
import 'package:bylwapp/ui/research_page.dart';

class AppShell extends StatefulWidget {
  const AppShell({
    super.key,
    required this.repository,
    required this.settings,
    required this.ble,
    this.clientFactory,
    this.study,
    this.prefs,
    this.devices,
    this.autoRegister = false,
    this.traces,
  });

  final HealthRepository repository;
  final SettingsStore settings;
  final BleClient ble;
  final ServerClient Function(String baseUrl)? clientFactory;
  final StudyBundle? study;
  final CollectorPrefs? prefs;
  final BleDeviceManager? devices;
  final bool autoRegister;
  final RingTraceStore? traces;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  int _index = 0;
  int _syncTick = 0;
  List<LocalRecord> _records = const [];
  late final BleDeviceManager _devices = widget.devices ?? BleDeviceManager();
  StreamSubscription<BleLink>? _links;
  StreamSubscription<RingSnapshot>? _ringSnapshots;
  Timer? _syncTimer;
  Timer? _syncSoon;
  bool _reconnected = false;
  final AccountStore _account = PrefsAccountStore();

  /// BLE callbacks can outlive this state; they must not touch [_devices]
  /// after it is disposed.
  bool _disposed = false;

  @override
  void initState() {
    super.initState();
    _devices.addListener(_onDevices);
    _links = widget.ble.links.listen(_devices.applyLink);
    _ringSnapshots = widget.ble.ringSnapshots.listen((snap) {
      final at = snap.historySyncedAt;
      if (at != null) {
        widget.settings.setLastRingHistoryAt(at);
      }
    });
    _reload();
    widget.ble.onRingPacket = _keepTrace;
    if (widget.autoRegister) {
      _armRingHistory();
      _bootSync();
      _applyRingPrefs().whenComplete(_reconnectLastLink);
      _syncTimer = Timer.periodic(const Duration(seconds: 45), (_) {
        _bootSync();
      });
    }
  }

  Future<void> _applyRingPrefs() async {
    widget.ble.setExploreEvents(await widget.settings.getExploreEvents());
    widget.ble.setHeartSchedule(await widget.settings.getHeartSchedule());
    widget.ble.setGestureMark(await widget.settings.getGestureMark());
  }

  Future<void> _keepTrace(RingPacketLog log) async {
    if (_disposed || !await widget.settings.getExploreEvents()) return;
    await widget.traces?.insert(log);
    if (log.direction != 'rx') return;
    if (log.solicited && !log.unknown) return;
    final hit = _devices.device;
    if (hit == null || hit.driverId != 'yawell_ring') return;
    await _onReading(
      HealthMeasurement(
        type: 'raw_event',
        unit: 'hex',
        recordedAt: log.at,
        values: {
          'cmd': log.cmd ?? -1,
          'sub': log.sub ?? -1,
          'hex': log.hex,
          'solicited': log.solicited,
          'label': log.label,
        },
      ),
      hit,
    );
  }

  Future<void> _armRingHistory() async {
    final last = await widget.settings.getLastRingHistoryAt();
    widget.ble.setRingHistoryDepth(ringHistoryDepth(last, DateTime.now()));
  }

  Future<void> _reconnectLastLink() async {
    if (_reconnected) return;
    _reconnected = true;
    if (!await widget.settings.getAutoReconnect()) return;
    final known = await preferredReconnectDevice(widget.settings);
    if (known != null) {
      await _reconnectKnown(known);
      return;
    }
    final driver = await preferredReconnectDriver(widget.settings);
    if (driver == 'blood_pressure') {
      await _reconnectLastBp();
      return;
    }
    if (driver == 'yawell_ring') {
      await _reconnectLastRing();
    }
  }

  Future<void> _reconnectKnown(KnownBleDevice saved) async {
    if (!mounted) return;
    bylwLog('reconnect ${saved.driverId} ${saved.name} ${saved.address}');
    final hit = BleScanHit(
      name: saved.name,
      address: saved.address,
      rssi: 0,
      driverId: saved.driverId,
    );
    try {
      await widget.ble.connect(
        hit: hit,
        onMeasurement: (measurement) => _onReading(measurement, hit),
      );
      await rememberLinkedDevice(widget.settings, hit);
    } catch (error) {
      bylwLog('reconnect ${saved.driverId} failed $error');
    }
  }

  Future<void> _reconnectLastRing() async {
    final saved = await widget.settings.getLastRing();
    if (saved == null || !mounted) return;
    bylwLog('reconnect ring ${saved.name} ${saved.address}');
    final hit = BleScanHit(
      name: saved.name,
      address: saved.address,
      rssi: 0,
      driverId: 'yawell_ring',
    );
    try {
      await widget.ble.connect(
        hit: hit,
        onMeasurement: (measurement) => _onReading(measurement, hit),
      );
    } catch (error) {
      bylwLog('reconnect ring failed $error');
    }
  }

  Future<void> _reconnectLastBp() async {
    final saved = await widget.settings.getLastBp();
    if (saved == null || !mounted) return;
    bylwLog('reconnect bp ${saved.name} ${saved.address}');
    final hit = BleScanHit(
      name: saved.name,
      address: saved.address,
      rssi: 0,
      driverId: 'blood_pressure',
    );
    try {
      await widget.ble.connect(
        hit: hit,
        onMeasurement: (measurement) => _onReading(measurement, hit),
      );
    } catch (error) {
      bylwLog('reconnect bp failed $error');
    }
  }

  /// Whose readings are taken from now on. A caregiver or doctor who signs in
  /// on a patient's phone does not become the person being measured.
  Future<AccountSession?> _measuredAccount() async {
    final session = await _account.read();
    if (session == null || session.token.isEmpty) return null;
    final bound = widget.study?.journal.boundTo ?? '';
    final own =
        session.hasRole('patient') ||
        ((bound.isEmpty || bound == session.email) &&
            (session.hasRole('doctor') || session.hasRole('caregiver')));
    return own ? session : null;
  }

  Future<void> _bootSync() async {
    widget.study?.journal.measuring = (await _measuredAccount())?.email ?? '';
    await _ensureRegistered();
    final prefs = widget.prefs;
    if (prefs != null && prefs.collectorId.isNotEmpty) {
      final base = await widget.settings.getServerBaseUrl();
      await _bindOwner(base, prefs.collectorId);
    }
    await _alignDevice();
    if (prefs == null || !prefs.autoSync || prefs.deviceToken.isEmpty) {
      return;
    }
    if (mounted) setState(() => _syncTick++);
  }

  bool _registering = false;

  Future<void> _ensureRegistered() async {
    final prefs = widget.prefs;
    if (prefs == null || prefs.deviceToken.isNotEmpty || _registering) {
      return;
    }
    _registering = true;
    try {
      if (prefs.collectorId.isEmpty || prefs.collectorId == 'phone-1') {
        prefs.collectorId = _freshDeviceId();
      }
      final base = await widget.settings.getServerBaseUrl();
      final session = await _account.read();
      final userToken = session?.token ?? '';
      final result = await registerPhone(
        baseUrl: base,
        deviceId: prefs.collectorId,
        userToken: userToken,
        newSignIn:
            widget.study?.journal.boundSession != sessionDigest(userToken),
        freshId: _freshDeviceId,
      );
      await widget.settings.setDeviceCredential(
        token: result.token,
        deviceId: result.deviceId,
      );
      prefs.deviceToken = result.token;
      prefs.collectorId = result.deviceId;
      prefs.registerError = '';
      await _bindOwner(base, result.deviceId);
    } catch (error) {
      prefs.registerError = '$error';
      if (mounted) setState(() {});
    } finally {
      _registering = false;
    }
  }

  Future<void> _bindOwner(String base, String deviceId) async {
    final session = await _measuredAccount();
    if (session == null) return;
    try {
      await bindOwnedDevice(
        baseUrl: base,
        userToken: session.token,
        deviceId: deviceId,
        deviceToken: widget.prefs?.deviceToken ?? '',
      );
      await widget.study?.journal.bind(
        session.email,
        sessionDigest(session.token),
      );
    } catch (error) {
      bylwLog('bind owner skipped $error');
    }
  }

  Future<void> _alignDevice() async {
    final prefs = widget.prefs;
    if (prefs == null || prefs.deviceToken.isEmpty) return;
    final base = await widget.settings.getServerBaseUrl();
    final known = await deviceForToken(baseUrl: base, token: prefs.deviceToken);
    if (known == null || known.isEmpty || known == prefs.collectorId) return;
    prefs.collectorId = known;
    await widget.settings.setDeviceCredential(
      token: prefs.deviceToken,
      deviceId: known,
    );
    bylwLog('align collector $known');
  }

  @override
  void dispose() {
    _disposed = true;
    widget.ble.onRingPacket = null;
    _syncSoon?.cancel();
    _syncTimer?.cancel();
    _ringSnapshots?.cancel();
    _links?.cancel();
    _devices.removeListener(_onDevices);
    if (widget.devices == null) {
      _devices.dispose();
    }
    super.dispose();
  }

  void _onDevices() {
    if (mounted) setState(() {});
  }

  Future<void> _reload() async {
    final records = await widget.repository.listRecent();
    if (mounted) setState(() => _records = records);
  }

  List<LocalRecord> get _visible {
    if (widget.prefs?.showDemo == true) return DemoCatalog.records();
    return _records;
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final pages = [
      HomeDashboard(
        records: _visible,
        demo: widget.prefs?.showDemo == true,
        study: widget.study,
        prefs: widget.prefs,
        settings: widget.settings,
        clientFactory: widget.clientFactory,
        accountStore: _account,
        syncTick: _syncTick,
        onChanged: () => setState(() {}),
        devices: _devices,
        onOpenReminders: () => setState(() => _index = 2),
        onOpenDevice: _openInsight,
      ),
      ScanScreen(
        repository: widget.repository,
        ble: widget.ble,
        embedded: true,
        devices: _devices,
        onReading: _onReading,
        onOpenKind: _openInsight,
        onConnected: _rememberDevice,
        settings: widget.settings,
      ),
      widget.study == null
          ? _NeedStudy(text: l.remindersNeedJournal)
          : ReminderScreen(study: widget.study!, embedded: true),
      ResearchPage(study: widget.study),
      SettingsScreen(
        settings: widget.settings,
        prefs: widget.prefs,
        clientFactory: widget.clientFactory,
        embedded: true,
        onOpenDebug: () {
          Navigator.of(context).push(
            MaterialPageRoute<void>(
              builder: (context) =>
                  DebugScreen(ble: widget.ble, prefs: widget.prefs),
            ),
          );
        },
        onChanged: () => setState(() {}),
        accountStore: _account,
      ),
    ];
    return Scaffold(
      body: SafeArea(
        child: IndexedStack(index: _index, children: pages),
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _index,
        onDestinationSelected: (value) => setState(() => _index = value),
        destinations: [
          NavigationDestination(
            icon: const Icon(Icons.home_outlined),
            selectedIcon: const Icon(Icons.home),
            label: l.navHome,
          ),
          NavigationDestination(
            icon: const Icon(Icons.bluetooth_outlined),
            selectedIcon: const Icon(Icons.bluetooth),
            label: l.navDevices,
          ),
          NavigationDestination(
            icon: const Icon(Icons.medication_outlined),
            selectedIcon: const Icon(Icons.medication),
            label: l.navReminders,
          ),
          NavigationDestination(
            icon: const Icon(Icons.science_outlined),
            selectedIcon: const Icon(Icons.science),
            label: l.navResearch,
          ),
          NavigationDestination(
            icon: const Icon(Icons.person_outline),
            selectedIcon: const Icon(Icons.person),
            label: l.navMe,
          ),
        ],
      ),
    );
  }

  void _openInsight(String kind) {
    if (kind == 'ring') {
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (context) => RingControlPage(
            ble: widget.ble,
            devices: _devices,
            journal: widget.study?.journal,
            settings: widget.settings,
            traces: widget.traces,
          ),
        ),
      );
      return;
    }
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (context) => DeviceDetailScreen(
          kind: kind,
          devices: _devices,
          journal: widget.study?.journal,
          demo: widget.prefs?.showDemo == true,
          ble: widget.ble,
          onReading: _onReading,
          onConnected: _rememberDevice,
          onRequestScan: () => setState(() => _index = 1),
        ),
      ),
    );
  }

  Future<void> _onReading(HealthMeasurement measurement, BleScanHit hit) async {
    if (_disposed) return;
    final kind = driverById(hit.driverId)?.kind ?? measurement.type;
    final quiet =
        measurement.type == 'raw_event' || measurement.type == 'gesture';
    if (!quiet) {
      _devices.addReading(kind, hit.address, measurement);
    }
    if (widget.prefs?.showDemo == true) {
      return;
    }
    final historical =
        measurement.values['stream'] == 'history' ||
        measurement.type == 'raw_event' ||
        measurement.type == 'gesture';
    final stamp = measurement.recordedAt.toUtc().microsecondsSinceEpoch;
    if (!_devices.gate.accept(
      history: historical,
      streamKey: '${hit.address}|${measurement.type}',
      historyKey: '${hit.address}|${measurement.type}|$stamp',
      now: DateTime.now(),
    )) {
      return;
    }
    if (hit.driverId == 'yawell_ring' && measurement.type == 'heart_rate') {
      bylwLog('store ring heart_rate ${measurement.values['bpm']}');
    }
    final driver = driverById(hit.driverId);
    await widget.repository.upsertDevice(
      HealthDevice(
        name: hit.name,
        kind: kind,
        address: hit.address,
        model: driver?.targetModel ?? hit.name,
      ),
    );
    if (!quiet) {
      await widget.repository.insertMeasurement(hit.address, measurement);
    }
    await _journalMeasurement(measurement, hit);
    await _reload();
    _scheduleUpload();
  }

  void _scheduleUpload() {
    final prefs = widget.prefs;
    if (prefs == null ||
        !prefs.autoSync ||
        prefs.deviceToken.isEmpty ||
        prefs.showDemo) {
      return;
    }
    _syncSoon?.cancel();
    _syncSoon = Timer(const Duration(seconds: 2), () {
      if (mounted) setState(() => _syncTick++);
    });
  }

  Future<void> _rememberDevice(BleScanHit hit) async {
    await rememberLinkedDevice(widget.settings, hit);
  }

  Future<void> _journalMeasurement(
    HealthMeasurement measurement,
    BleScanHit hit,
  ) async {
    final study = widget.study;
    final prefs = widget.prefs;
    if (study == null || prefs == null || prefs.showDemo) return;
    study.lastMeasurementAt = measurement.recordedAt.toUtc();
    study.journal.measuring = (await _measuredAccount())?.email ?? '';
    final worn = measurement.values['sensor_contact'];
    final stored = await study.journal.append(
      CanonicalEvent(
        eventId: pathToken(
          '${hit.address}-${measurement.type}-${measurement.recordedAt.microsecondsSinceEpoch}',
        ),
        deviceId: pathToken(prefs.collectorId),
        sessionId: study.sessionId,
        sensorAddress: pathToken(hit.address),
        sensorKind: hit.driverId == 'yawell_ring'
            ? 'ring'
            : (hit.driverId ?? 'collector'),
        sensorModel: hit.name,
        measurementType: measurement.type,
        unit: measurement.unit.isEmpty ? 'unit' : measurement.unit,
        monotonicUs: measurement.recordedAt.microsecondsSinceEpoch,
        wallTimeUtc: prefs.faultClockSkew ? null : zulu(measurement.recordedAt),
        clockState: prefs.faultClockSkew ? 'INVALID' : 'NTP_SYNCED',
        operatingState: prefs.faultClockSkew ? 'CLOCK_DEGRADED' : 'NOMINAL',
        values: {
          ...measurement.values,
          'match_key': pathToken('${hit.address}-${measurement.type}'),
          if (worn == 'detected') 'worn': true,
          if (worn == 'not_detected') 'worn': false,
        },
      ),
    );
    bylwLog(
      'journal ${stored ? 'saved' : 'duplicate'} ${hit.driverId} ${measurement.type}',
    );
    await _reload();
  }
}

/// Recognises a sign-in without keeping its token in a second place.
String sessionDigest(String token) =>
    sha256.convert(utf8.encode(token)).toString().substring(0, 16);

/// Persists every health device that connected, so the next launch and the
/// device list can reconnect it. Devices without a health driver are left alone.
Future<void> rememberLinkedDevice(
  SettingsStore settings,
  BleScanHit hit, {
  DateTime? now,
}) async {
  final driverId = hit.driverId;
  if (driverId == null || driverId.isEmpty) return;
  await settings.rememberKnownDevice(
    KnownBleDevice(
      name: hit.name,
      address: hit.address,
      driverId: driverId,
      lastConnectedAt: now ?? DateTime.now(),
    ),
  );
  if (hit.driverId == 'yawell_ring') {
    await settings.setLastRing(name: hit.name, address: hit.address);
    await settings.setLastLinkDriver('yawell_ring');
    return;
  }
  if (hit.driverId == 'blood_pressure') {
    await settings.setLastBp(name: hit.name, address: hit.address);
    await settings.setLastLinkDriver('blood_pressure');
  }
}

/// The most recent health device that connected, or null when none did.
Future<KnownBleDevice?> preferredReconnectDevice(SettingsStore settings) async {
  final known = await settings.getKnownDevices();
  return known.isEmpty ? null : known.first;
}

/// The last successfully linked device. A legacy install that only saved a
/// ring still reconnects the ring. A cuff-only install reconnects the cuff.
/// One radio session cannot hold both, so the most recent link wins.
Future<String?> preferredReconnectDriver(SettingsStore settings) async {
  final link = await settings.getLastLinkDriver();
  final bp = await settings.getLastBp();
  final ring = await settings.getLastRing();
  if (link == 'blood_pressure' && bp != null) return 'blood_pressure';
  if (ring != null && link != 'blood_pressure') return 'yawell_ring';
  if (bp != null) return 'blood_pressure';
  if (ring != null) return 'yawell_ring';
  return null;
}

String _freshDeviceId() {
  final clock = DateTime.now().microsecondsSinceEpoch.toRadixString(16);
  final salt = Random().nextInt(1 << 32).toRadixString(16);
  return 'phone-$clock$salt';
}

class _NeedStudy extends StatelessWidget {
  const _NeedStudy({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Text(text, textAlign: TextAlign.center),
      ),
    );
  }
}
