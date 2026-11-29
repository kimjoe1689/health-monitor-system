import 'package:bylwapp/ble/ring/ring_parser.dart';
import 'package:bylwapp/l10n/l10n.dart';

class RingSnapshot {
  const RingSnapshot({
    this.batteryPercent,
    this.charging = false,
    this.historySyncedAt,
    this.measuring = false,
    this.temperatureC,
    this.temperatureChecked = false,
    this.info,
  });

  final int? batteryPercent;
  final bool charging;
  final DateTime? historySyncedAt;
  final bool measuring;
  final double? temperatureC;
  final bool temperatureChecked;
  final RingDeviceInfo? info;

  RingSnapshot copyWith({
    int? batteryPercent,
    bool? charging,
    DateTime? historySyncedAt,
    bool? measuring,
    double? temperatureC,
    bool? temperatureChecked,
    RingDeviceInfo? info,
  }) {
    return RingSnapshot(
      batteryPercent: batteryPercent ?? this.batteryPercent,
      charging: charging ?? this.charging,
      historySyncedAt: historySyncedAt ?? this.historySyncedAt,
      measuring: measuring ?? this.measuring,
      temperatureC: temperatureC ?? this.temperatureC,
      temperatureChecked: temperatureChecked ?? this.temperatureChecked,
      info: info == null ? this.info : (this.info?.merge(info) ?? info),
    );
  }
}

class RingNotice {
  const RingNotice({
    required this.at,
    required this.hex,
    required this.label,
    this.count = 1,
    this.developerOnly = false,
  });

  final int count;
  final bool developerOnly;

  final DateTime at;
  final String hex;
  final String label;
}

class RingAction {
  const RingAction(this.id, {this.metric, this.enabled, this.minutes});

  final String id;
  final String? metric;
  final bool? enabled;
  final int? minutes;

  static const find = RingAction('find');
  static const syncTime = RingAction('time');
  static const syncHistory = RingAction('history');
  static const battery = RingAction('battery');
  static const powerOff = RingAction('power');
  static const factoryReset = RingAction('factory');
  static const startHeart = RingAction('live-start', metric: 'heart_rate');
  static const stopHeart = RingAction('live-stop', metric: 'heart_rate');
  static const gestureOn = RingAction('gesture-on');
  static const gestureWait = RingAction('gesture-wait');
  static const gestureOff = RingAction('gesture-off');

  static RingAction readAuto(String metric) =>
      RingAction('auto-read', metric: metric);

  static RingAction writeAuto(
    String metric, {
    required bool enabled,
    required int minutes,
  }) {
    return RingAction(
      'auto-write',
      metric: metric,
      enabled: enabled,
      minutes: minutes,
    );
  }
}

class RingActionResult {
  const RingActionResult({
    required this.supported,
    this.message = '',
    this.batteryPercent,
    this.charging,
    this.enabled,
    this.minutes,
  });

  final bool supported;
  final String message;
  final int? batteryPercent;
  final bool? charging;
  final bool? enabled;
  final int? minutes;

  static RingActionResult get unsupported =>
      RingActionResult(supported: false, message: appStrings.ringUnsupported);
  static RingActionResult get ok =>
      RingActionResult(supported: true, message: appStrings.ringSent);
}
