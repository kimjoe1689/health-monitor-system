import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

const defaultServerBaseUrl = 'https://health.zzjteacher.com';

/// How many connected-before devices are kept. The oldest is dropped first.
const knownDeviceLimit = 20;

/// A Bluetooth health device that connected successfully at least once.
class KnownBleDevice {
  const KnownBleDevice({
    required this.name,
    required this.address,
    required this.driverId,
    required this.lastConnectedAt,
  });

  final String name;
  final String address;
  final String driverId;
  final DateTime lastConnectedAt;

  Map<String, Object> toJson() => {
    'name': name,
    'address': address,
    'driver': driverId,
    'at': lastConnectedAt.toUtc().toIso8601String(),
  };

  static KnownBleDevice? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final address = raw['address']?.toString().trim() ?? '';
    final driver = raw['driver']?.toString().trim() ?? '';
    final at = DateTime.tryParse(raw['at']?.toString() ?? '');
    if (address.isEmpty || driver.isEmpty || at == null) return null;
    return KnownBleDevice(
      name: raw['name']?.toString() ?? address,
      address: address,
      driverId: driver,
      lastConnectedAt: at,
    );
  }
}

/// Adds or refreshes [device], newest first, one entry per address.
List<KnownBleDevice> mergeKnownDevice(
  List<KnownBleDevice> current,
  KnownBleDevice device,
) {
  final key = device.address.toUpperCase();
  final next = [
    device,
    for (final item in current)
      if (item.address.toUpperCase() != key) item,
  ]..sort((a, b) => b.lastConnectedAt.compareTo(a.lastConnectedAt));
  return next.length > knownDeviceLimit
      ? next.sublist(0, knownDeviceLimit)
      : next;
}

List<KnownBleDevice> decodeKnownDevices(String? raw) {
  if (raw == null || raw.isEmpty) return const [];
  try {
    final list = jsonDecode(raw);
    if (list is! List) return const [];
    final out = <KnownBleDevice>[];
    for (final item in list) {
      final device = KnownBleDevice.fromJson(item);
      if (device != null) out.add(device);
    }
    out.sort((a, b) => b.lastConnectedAt.compareTo(a.lastConnectedAt));
    return out;
  } on FormatException {
    return const [];
  }
}

const retiredServerBaseUrl = 'https://bylw-api.zzjteacher.com';

abstract class SettingsStore {
  Future<String> getServerBaseUrl();

  Future<void> setServerBaseUrl(String url);

  Future<String> getDeviceToken();

  Future<String> getCollectorId();

  Future<void> setDeviceCredential({
    required String token,
    required String deviceId,
  });

  Future<void> setLastRing({required String name, required String address});

  Future<({String name, String address})?> getLastRing();

  Future<void> setLastBp({required String name, required String address});

  Future<({String name, String address})?> getLastBp();

  /// `yawell_ring` or `blood_pressure`. Empty on installs that predate it.
  Future<void> setLastLinkDriver(String driverId);

  Future<String> getLastLinkDriver();

  Future<DateTime?> getLastRingHistoryAt();

  Future<void> setLastRingHistoryAt(DateTime time);

  Future<bool> getRingClockCorrected();

  Future<void> setRingClockCorrected();

  /// Record every ring packet. Defaults to on so a new install explores.
  Future<bool> getExploreEvents();

  Future<void> setExploreEvents(bool enabled);

  /// `continuous` or `interval` (30 seconds every 5 minutes).
  Future<String> getHeartSchedule();

  Future<void> setHeartSchedule(String mode);

  Future<bool> getGestureMark();

  Future<void> setGestureMark(bool enabled);

  /// App language such as `zh-CN` or `ar`. Empty follows the system.
  Future<String> getLocaleCode();

  Future<void> setLocaleCode(String code);

  /// Health devices that connected successfully, newest first.
  Future<List<KnownBleDevice>> getKnownDevices();

  Future<void> rememberKnownDevice(KnownBleDevice device);

  /// Reconnect devices that connected before. On unless the user turns it off.
  Future<bool> getAutoReconnect();

  Future<void> setAutoReconnect(bool enabled);
}

class MemorySettingsStore implements SettingsStore {
  MemorySettingsStore({
    this.url = defaultServerBaseUrl,
    this.token = '',
    this.collectorId = 'phone-1',
  });

  String url;
  String token;
  String collectorId;
  String lastRingName = '';
  String lastRingAddress = '';
  String lastBpName = '';
  String lastBpAddress = '';
  String lastLinkDriver = '';
  DateTime? lastRingHistoryAt;
  bool ringClockCorrected = false;
  bool exploreEvents = true;
  String heartSchedule = 'interval';
  bool gestureMark = false;
  String localeCode = '';
  List<KnownBleDevice> knownDevices = const [];
  bool autoReconnect = true;

  @override
  Future<String> getServerBaseUrl() async => url;

  @override
  Future<void> setServerBaseUrl(String value) async {
    url = value;
  }

  @override
  Future<String> getDeviceToken() async => token;

  @override
  Future<String> getCollectorId() async => collectorId;

  @override
  Future<void> setDeviceCredential({
    required String token,
    required String deviceId,
  }) async {
    this.token = token;
    collectorId = deviceId;
  }

  @override
  Future<void> setLastRing({
    required String name,
    required String address,
  }) async {
    lastRingName = name;
    lastRingAddress = address;
  }

  @override
  Future<({String name, String address})?> getLastRing() async {
    if (lastRingAddress.isEmpty) return null;
    return (name: lastRingName, address: lastRingAddress);
  }

  @override
  Future<void> setLastBp({
    required String name,
    required String address,
  }) async {
    lastBpName = name;
    lastBpAddress = address;
  }

  @override
  Future<({String name, String address})?> getLastBp() async {
    if (lastBpAddress.isEmpty) return null;
    return (name: lastBpName, address: lastBpAddress);
  }

  @override
  Future<void> setLastLinkDriver(String driverId) async {
    lastLinkDriver = driverId;
  }

  @override
  Future<String> getLastLinkDriver() async => lastLinkDriver;

  @override
  Future<DateTime?> getLastRingHistoryAt() async => lastRingHistoryAt;

  @override
  Future<void> setLastRingHistoryAt(DateTime time) async {
    lastRingHistoryAt = time.toUtc();
  }

  @override
  Future<bool> getRingClockCorrected() async => ringClockCorrected;

  @override
  Future<void> setRingClockCorrected() async {
    ringClockCorrected = true;
  }

  @override
  Future<bool> getExploreEvents() async => exploreEvents;

  @override
  Future<void> setExploreEvents(bool enabled) async {
    exploreEvents = enabled;
  }

  @override
  Future<String> getHeartSchedule() async => heartSchedule;

  @override
  Future<void> setHeartSchedule(String mode) async {
    heartSchedule = mode;
  }

  @override
  Future<bool> getGestureMark() async => gestureMark;

  @override
  Future<void> setGestureMark(bool enabled) async {
    gestureMark = enabled;
  }

  @override
  Future<String> getLocaleCode() async => localeCode;

  @override
  Future<void> setLocaleCode(String code) async {
    localeCode = code;
  }

  @override
  Future<List<KnownBleDevice>> getKnownDevices() async => knownDevices;

  @override
  Future<void> rememberKnownDevice(KnownBleDevice device) async {
    knownDevices = mergeKnownDevice(knownDevices, device);
  }

  @override
  Future<bool> getAutoReconnect() async => autoReconnect;

  @override
  Future<void> setAutoReconnect(bool enabled) async {
    autoReconnect = enabled;
  }
}

class SharedPreferencesSettingsStore implements SettingsStore {
  SharedPreferencesSettingsStore(this._prefs);

  static const key = 'server_base_url';
  static const tokenKey = 'device_token';
  static const collectorKey = 'collector_id';
  static const ringNameKey = 'last_ring_name';
  static const ringAddressKey = 'last_ring_address';
  static const bpNameKey = 'last_bp_name';
  static const bpAddressKey = 'last_bp_address';
  static const linkDriverKey = 'last_link_driver';
  static const ringHistoryKey = 'last_ring_history_at';
  static const ringClockKey = 'ring_clock_corrected';
  static const exploreKey = 'explore_events';
  static const heartScheduleKey = 'heart_schedule';
  static const gestureMarkKey = 'gesture_mark';
  static const localeKey = 'app_locale';
  static const knownDevicesKey = 'known_ble_devices';
  static const autoReconnectKey = 'auto_reconnect';
  final SharedPreferences _prefs;

  static Future<SharedPreferencesSettingsStore> open() async {
    return SharedPreferencesSettingsStore(
      await SharedPreferences.getInstance(),
    );
  }

  @override
  Future<String> getServerBaseUrl() async {
    final stored = _prefs.getString(key);
    if (stored == null || stored.trim().isEmpty) return defaultServerBaseUrl;
    if (Uri.tryParse(stored.trim())?.host ==
        Uri.parse(retiredServerBaseUrl).host) {
      await _prefs.setString(key, defaultServerBaseUrl);
      return defaultServerBaseUrl;
    }
    return stored;
  }

  @override
  Future<void> setServerBaseUrl(String url) async {
    await _prefs.setString(key, url);
  }

  @override
  Future<String> getDeviceToken() async => _prefs.getString(tokenKey) ?? '';

  @override
  Future<String> getCollectorId() async =>
      _prefs.getString(collectorKey) ?? 'phone-1';

  @override
  Future<void> setDeviceCredential({
    required String token,
    required String deviceId,
  }) async {
    await _prefs.setString(tokenKey, token);
    await _prefs.setString(collectorKey, deviceId);
  }

  @override
  Future<void> setLastRing({
    required String name,
    required String address,
  }) async {
    await _prefs.setString(ringNameKey, name);
    await _prefs.setString(ringAddressKey, address);
  }

  @override
  Future<({String name, String address})?> getLastRing() async {
    final address = _prefs.getString(ringAddressKey) ?? '';
    if (address.isEmpty) return null;
    return (name: _prefs.getString(ringNameKey) ?? address, address: address);
  }

  @override
  Future<void> setLastBp({
    required String name,
    required String address,
  }) async {
    await _prefs.setString(bpNameKey, name);
    await _prefs.setString(bpAddressKey, address);
  }

  @override
  Future<({String name, String address})?> getLastBp() async {
    final address = _prefs.getString(bpAddressKey) ?? '';
    if (address.isEmpty) return null;
    return (name: _prefs.getString(bpNameKey) ?? address, address: address);
  }

  @override
  Future<void> setLastLinkDriver(String driverId) async {
    await _prefs.setString(linkDriverKey, driverId);
  }

  @override
  Future<String> getLastLinkDriver() async =>
      _prefs.getString(linkDriverKey) ?? '';

  @override
  Future<DateTime?> getLastRingHistoryAt() async {
    final raw = _prefs.getString(ringHistoryKey);
    if (raw == null || raw.isEmpty) return null;
    return DateTime.tryParse(raw)?.toUtc();
  }

  @override
  Future<void> setLastRingHistoryAt(DateTime time) async {
    await _prefs.setString(ringHistoryKey, time.toUtc().toIso8601String());
  }

  @override
  Future<bool> getRingClockCorrected() async =>
      _prefs.getBool(ringClockKey) ?? false;

  @override
  Future<void> setRingClockCorrected() async {
    await _prefs.setBool(ringClockKey, true);
  }

  @override
  Future<bool> getExploreEvents() async => _prefs.getBool(exploreKey) ?? true;

  @override
  Future<void> setExploreEvents(bool enabled) async {
    await _prefs.setBool(exploreKey, enabled);
  }

  @override
  Future<String> getHeartSchedule() async =>
      _prefs.getString(heartScheduleKey) ?? 'interval';

  @override
  Future<void> setHeartSchedule(String mode) async {
    await _prefs.setString(heartScheduleKey, mode);
  }

  @override
  Future<bool> getGestureMark() async =>
      _prefs.getBool(gestureMarkKey) ?? false;

  @override
  Future<void> setGestureMark(bool enabled) async {
    await _prefs.setBool(gestureMarkKey, enabled);
  }

  @override
  Future<String> getLocaleCode() async => _prefs.getString(localeKey) ?? '';

  @override
  Future<void> setLocaleCode(String code) async {
    await _prefs.setString(localeKey, code);
  }

  @override
  Future<List<KnownBleDevice>> getKnownDevices() async =>
      decodeKnownDevices(_prefs.getString(knownDevicesKey));

  @override
  Future<void> rememberKnownDevice(KnownBleDevice device) async {
    final next = mergeKnownDevice(await getKnownDevices(), device);
    await _prefs.setString(
      knownDevicesKey,
      jsonEncode([for (final item in next) item.toJson()]),
    );
  }

  @override
  Future<bool> getAutoReconnect() async =>
      _prefs.getBool(autoReconnectKey) ?? true;

  @override
  Future<void> setAutoReconnect(bool enabled) async {
    await _prefs.setBool(autoReconnectKey, enabled);
  }
}

class CollectorPrefs {
  CollectorPrefs({
    this.collectorId = 'phone-1',
    this.deviceToken = '',
    this.autoSync = true,
    this.elderMode = false,
    this.faultNetworkDown = false,
    this.faultTimeoutAfterCommit = false,
    this.faultClockSkew = false,
    this.careWindowMinutes = 30,
    this.showDemo = false,
    this.registerError = '',
  });

  String collectorId;
  String deviceToken;
  bool autoSync;
  bool elderMode;
  bool faultNetworkDown;
  bool faultTimeoutAfterCommit;
  bool faultClockSkew;
  int careWindowMinutes;

  /// Display-only sample readings. Never written to the journal or uploaded.
  bool showDemo;

  /// Last automatic registration failure. Empty after a token is stored.
  String registerError;
}

bool isHttpUrl(String value) {
  final uri = Uri.tryParse(value.trim());
  return uri != null &&
      (uri.scheme == 'http' || uri.scheme == 'https') &&
      uri.host.isNotEmpty;
}
