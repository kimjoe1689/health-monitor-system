import 'dart:async';

import 'package:fl_chart/fl_chart.dart';
import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/ble/ble_client.dart';
import 'package:bylwapp/ble/bylw_log.dart';
import 'package:bylwapp/ble/device_manager.dart';
import 'package:bylwapp/ble/driver_registry.dart';
import 'package:bylwapp/journal/journal_store.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/models/health_record.dart';
import 'package:bylwapp/ui/demo_catalog.dart';
import 'package:bylwapp/ui/device_profile.dart';

class DeviceDetailScreen extends StatefulWidget {
  const DeviceDetailScreen({
    super.key,
    required this.kind,
    this.devices,
    this.journal,
    this.demo = false,
    this.ble,
    this.onReading,
    this.onConnected,
    this.onRequestScan,
  });

  final String kind;
  final BleDeviceManager? devices;
  final JournalStore? journal;
  final bool demo;
  final BleClient? ble;
  final Future<void> Function(HealthMeasurement measurement, BleScanHit hit)?
  onReading;
  final Future<void> Function(BleScanHit hit)? onConnected;
  final VoidCallback? onRequestScan;

  @override
  State<DeviceDetailScreen> createState() => _DeviceDetailScreenState();
}

class _DeviceDetailScreenState extends State<DeviceDetailScreen> {
  static const _pageSize = 20;
  String _range = 'live';
  List<JournalRecord> _history = const [];
  List<JournalRecord> _chartRows = const [];
  bool _loading = true;
  bool _more = false;
  bool _busy = false;
  bool _autoConnecting = false;
  bool _connectInFlight = false;
  bool _userDisconnected = false;
  HealthMeasurement? _seenBp;
  StreamSubscription<List<BleScanHit>>? _bpScanSub;

  DeviceProfile get _profile =>
      DeviceProfile.ofKind(widget.kind) ?? DeviceProfile.heart;

  @override
  void initState() {
    super.initState();
    widget.devices?.addListener(_refresh);
    _reload(reset: true);
    if (widget.kind == 'blood_pressure') {
      widget.ble?.setBpPageOpen(true);
      _bpScanSub = widget.ble?.scanHits.listen(_maybeConnectBp);
    }
  }

  @override
  void dispose() {
    if (widget.kind == 'blood_pressure') {
      widget.ble?.setBpPageOpen(false);
    }
    _bpScanSub?.cancel();
    widget.devices?.removeListener(_refresh);
    super.dispose();
  }

  Future<void> _maybeConnectBp(List<BleScanHit> hits) async {
    if (widget.kind != 'blood_pressure' ||
        _userDisconnected ||
        _autoConnecting ||
        _connectInFlight) {
      return;
    }
    final manager = widget.devices;
    if (manager != null &&
        manager.tracksKind('blood_pressure') &&
        (manager.phase == BleLinkPhase.connected ||
            manager.phase == BleLinkPhase.connecting)) {
      return;
    }
    BleScanHit? match;
    for (final hit in hits) {
      if (hit.driverId == 'blood_pressure') {
        match = hit;
        break;
      }
    }
    final hit = match;
    final ble = widget.ble;
    final onReading = widget.onReading;
    if (hit == null || ble == null || onReading == null) return;
    _connectInFlight = true;
    bylwLog('bp auto-connect ${hit.name} ${hit.address}');
    try {
      await ble.stopScan();
      await ble.connect(
        hit: hit,
        onMeasurement: (measurement) => onReading(measurement, hit),
      );
      _autoConnecting = true;
      await widget.onConnected?.call(hit);
    } catch (error) {
      bylwLog('bp auto-connect failed $error');
    } finally {
      _connectInFlight = false;
    }
  }

  void _refresh() {
    final manager = widget.devices;
    final held =
        manager != null &&
        manager.tracksKind(widget.kind) &&
        manager.phase != BleLinkPhase.disconnected;
    if (!held && !_connectInFlight) {
      _autoConnecting = false;
    }
    if (mounted) setState(() {});
    final latest = widget.devices?.latestByType['blood_pressure'];
    if (widget.kind != 'blood_pressure' ||
        widget.journal == null ||
        latest == null ||
        identical(latest, _seenBp)) {
      return;
    }
    _seenBp = latest;
    _reload(reset: true);
  }

  Future<void> _reload({required bool reset}) async {
    if (widget.demo || widget.journal == null) {
      if (mounted) {
        setState(() {
          _history = const [];
          _chartRows = const [];
          _loading = false;
          _more = false;
        });
      }
      return;
    }
    final offset = reset ? 0 : _history.length;
    final page = await widget.journal!.matching(
      match: (row) => sameDevice(row, _profile),
      limit: _pageSize,
      offset: offset,
    );
    final chart = await _chartQuery();
    if (!mounted) return;
    setState(() {
      _history = reset ? page : [..._history, ...page];
      _chartRows = chart;
      _more = page.length == _pageSize;
      _loading = false;
    });
  }

  Future<void> _reloadChart() async {
    if (widget.demo || widget.journal == null) return;
    final chart = await _chartQuery();
    if (!mounted) return;
    setState(() => _chartRows = chart);
  }

  Future<List<JournalRecord>> _chartQuery() {
    final since = _since();
    return widget.journal!.matching(
      match: (row) {
        if (!sameDevice(row, _profile)) return false;
        final at = eventTime(row.event).toLocal();
        return since == null || !at.isBefore(since);
      },
      limit: 240,
    );
  }

  DateTime? _since() {
    final now = DateTime.now();
    return switch (_range) {
      'today' => DateTime(now.year, now.month, now.day),
      'week' => now.subtract(const Duration(days: 7)),
      _ => now.subtract(const Duration(minutes: 15)),
    };
  }

  List<_Point> get _points {
    if (widget.demo) {
      final demo = [
        for (final record in DemoCatalog.records())
          if (record.device.kind == widget.kind)
            _Point(
              at: record.measurement.recordedAt,
              type: record.measurement.type,
              values: record.measurement.values,
              eventId: null,
              syncState: null,
            ),
      ];
      if (_range == 'live') return demo;
      final since = _since();
      return [
        for (final point in demo)
          if (since == null || !point.at.toLocal().isBefore(since)) point,
      ];
    }
    final live = <_Point>[
      for (final entry
          in widget.devices?.recentByAddress.entries ??
              const <MapEntry<String, List<HealthMeasurement>>>[])
        for (final measurement in entry.value)
          if (_profile.types.contains(measurement.type) &&
              _addressMatches(entry.key))
            _Point(
              at: measurement.recordedAt,
              type: measurement.type,
              values: measurement.values,
              eventId: null,
              syncState: null,
            ),
    ];
    final saved = [
      for (final row in _chartRows)
        _Point(
          at: eventTime(row.event),
          type: row.event.measurementType,
          values: row.event.values,
          eventId: row.event.eventId,
          syncState: row.syncState,
        ),
    ];
    final since = _since();
    final all = [...saved, ...live]..sort((a, b) => a.at.compareTo(b.at));
    if (widget.demo) return all;
    return [
      for (final point in all)
        if (since == null || !point.at.toLocal().isBefore(since)) point,
    ];
  }

  bool _addressMatches(String address) {
    final current = widget.devices?.device?.address;
    if (current == null || !widget.devices!.tracksKind(widget.kind)) {
      return true;
    }
    return current.toUpperCase() == address.toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final scheme = Theme.of(context).colorScheme;
    final points = _points;
    final latest = _headline(points);
    final primary = _primarySeries(points);
    final secondary = widget.kind == 'blood_pressure'
        ? _series(points, 'blood_pressure', 'diastolic')
        : const <_Spot>[];
    final stats = seriesStats(primary.map((spot) => spot.y));
    final when = _latestTime(points);
    final battery = _battery(latest);
    return Scaffold(
      appBar: AppBar(title: Text(_profile.title)),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
        children: [
          if (widget.demo)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Material(
                color: scheme.tertiaryContainer,
                borderRadius: BorderRadius.circular(12),
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Text(l.detailDemoBanner),
                ),
              ),
            ),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    _profile.title,
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      _Chip(
                        label:
                            widget.devices?.phaseLabel(widget.kind) ??
                            l.phaseNotConnected,
                      ),
                      if (when != null)
                        _Chip(label: l.detailUpdatedAt(_clock(when))),
                      if (battery != null) _Chip(label: l.ringBattery(battery)),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: _linkButton(l),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 8),
          if (points.isEmpty && latest.isEmpty)
            _Empty(guide: _profile.guide, onScan: _goScan)
          else ...[
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: _LiveValues(kind: widget.kind, latest: latest),
              ),
            ),
            const SizedBox(height: 8),
            SegmentedButton<String>(
              segments: [
                ButtonSegment(value: 'live', label: Text(l.detailRangeLive)),
                ButtonSegment(value: 'today', label: Text(l.commonToday)),
                ButtonSegment(value: 'week', label: Text(l.detailRangeWeek)),
              ],
              selected: {_range},
              onSelectionChanged: (value) {
                setState(() => _range = value.first);
                _reloadChart();
              },
            ),
            const SizedBox(height: 8),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: _Trend(
                  primary: primary,
                  secondary: secondary,
                  pressure: widget.kind == 'blood_pressure',
                ),
              ),
            ),
            if (stats != null) ...[
              const SizedBox(height: 8),
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Text(
                    l.detailStats(
                      _fmt(stats.max),
                      _fmt(stats.min),
                      _fmt(stats.average),
                      stats.count,
                    ),
                  ),
                ),
              ),
            ],
          ],
          const SizedBox(height: 16),
          Text(l.detailHistory, style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 8),
          if (_loading)
            const LinearProgressIndicator()
          else if (widget.demo)
            for (final point in points.reversed)
              _HistoryTile(point: point, demo: true)
          else if (_history.isEmpty)
            Text(l.detailHistoryEmpty)
          else ...[
            for (final row in _history) _JournalTile(row: row),
            if (_more)
              Align(
                child: TextButton(
                  onPressed: () => _reload(reset: false),
                  child: Text(l.detailLoadMore),
                ),
              ),
          ],
        ],
      ),
    );
  }

  Widget _linkButton(AppLocalizations l) {
    final manager = widget.devices;
    final phase =
        manager != null &&
            manager.device != null &&
            manager.tracksKind(widget.kind)
        ? manager.phase
        : BleLinkPhase.disconnected;
    if (phase == BleLinkPhase.connected) {
      return FilledButton.tonal(
        onPressed: _busy ? null : _disconnect,
        child: Text(l.actionDisconnect),
      );
    }
    if (phase == BleLinkPhase.connecting) {
      return FilledButton.tonal(
        onPressed: null,
        child: Text(l.phaseConnecting),
      );
    }
    return FilledButton.tonal(
      onPressed: _busy ? null : _connect,
      child: Text(l.actionConnect),
    );
  }

  Future<void> _disconnect() async {
    _userDisconnected = true;
    setState(() => _busy = true);
    try {
      await widget.ble?.disconnect();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _connect() async {
    _userDisconnected = false;
    final address = _knownAddress();
    final ble = widget.ble;
    final onReading = widget.onReading;
    if (address == null || ble == null || onReading == null) {
      _goScan();
      return;
    }
    final hit = BleScanHit(
      name:
          widget.devices?.device?.name ??
          driverById(_profile.driverId)?.targetModel ??
          _profile.driverId,
      address: address,
      rssi: 0,
      driverId: _profile.driverId,
    );
    setState(() => _busy = true);
    try {
      await ble.connect(
        hit: hit,
        onMeasurement: (measurement) => onReading(measurement, hit),
      );
      await widget.onConnected?.call(hit);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Map<String, _Point> _headline(List<_Point> points) {
    final latest = _latestByType(points);
    final manager = widget.devices;
    final address = manager != null && manager.tracksKind(widget.kind)
        ? manager.device?.address
        : null;
    final recent = address == null
        ? const <HealthMeasurement>[]
        : manager!.recentByAddress[address] ?? const <HealthMeasurement>[];
    for (final measurement in recent) {
      if (!_profile.types.contains(measurement.type)) continue;
      final point = _Point(
        at: measurement.recordedAt,
        type: measurement.type,
        values: measurement.values,
        eventId: null,
        syncState: null,
      );
      final previous = latest[measurement.type];
      if (previous == null || point.at.isAfter(previous.at)) {
        latest[measurement.type] = point;
      }
    }
    return latest;
  }

  String? _knownAddress() {
    final manager = widget.devices;
    if (manager != null && manager.tracksKind(widget.kind)) {
      return manager.device?.address;
    }
    return null;
  }

  void _goScan() {
    widget.onRequestScan?.call();
    if (mounted && Navigator.of(context).canPop()) {
      Navigator.of(context).pop();
    }
  }
}

class _Point {
  const _Point({
    required this.at,
    required this.type,
    required this.values,
    required this.eventId,
    required this.syncState,
  });

  final DateTime at;
  final String type;
  final Map<String, Object?> values;
  final String? eventId;
  final String? syncState;
}

class _Spot {
  const _Spot(this.x, this.y);
  final double x;
  final double y;
}

class _LiveValues extends StatelessWidget {
  const _LiveValues({required this.kind, required this.latest});

  final String kind;
  final Map<String, _Point> latest;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final style = Theme.of(context).textTheme.headlineMedium;
    if (kind == 'heart_rate') {
      final point = latest['heart_rate'];
      final rr = point?.values['rr_intervals_ms'];
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            point == null ? '-- bpm' : '${_fmt(_num(point.values['bpm']))} bpm',
            style: style,
          ),
          const SizedBox(height: 4),
          Text(_contact(l, point?.values['sensor_contact'])),
          if (rr != null) Text('RR ${_rr(rr)}'),
        ],
      );
    }
    if (kind == 'blood_pressure') {
      final point = latest['blood_pressure'];
      final sys = point == null ? '--' : _fmt(_num(point.values['systolic']));
      final dia = point == null ? '--' : _fmt(_num(point.values['diastolic']));
      final pulse = point?.values['pulse'];
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('$sys / $dia', style: style),
          const SizedBox(height: 4),
          Text(l.detailPulse(pulse == null ? '--' : _fmt(_num(pulse)))),
        ],
      );
    }
    String cell(String type, String unit, String key) {
      final label = measurementLabel(type);
      final point = latest[type];
      if (point == null) return '$label --';
      return '$label ${_fmt(_num(point.values[key]))} $unit';
    }

    return Wrap(
      spacing: 16,
      runSpacing: 8,
      children: [
        Text(cell('heart_rate', 'bpm', 'bpm'), style: style),
        Text(cell('spo2', '%', 'spo2')),
        Text(cell('temperature', '°C', 'celsius')),
        Text(cell('steps', l.unitSteps, 'steps')),
        Text(cell('sleep', l.unitMinutes, 'duration_min')),
      ],
    );
  }
}

class _Trend extends StatelessWidget {
  const _Trend({
    required this.primary,
    required this.secondary,
    required this.pressure,
  });

  final List<_Spot> primary;
  final List<_Spot> secondary;
  final bool pressure;

  @override
  Widget build(BuildContext context) {
    if (primary.length < 2 && secondary.length < 2) {
      return Text(context.l10n.detailTrendEmpty);
    }
    final scheme = Theme.of(context).colorScheme;
    final spots = [
      ...primary.map((spot) => spot.y),
      ...secondary.map((spot) => spot.y),
    ];
    final low = spots.reduce((a, b) => a < b ? a : b);
    final high = spots.reduce((a, b) => a > b ? a : b);
    final pad = high == low ? 1.0 : 0.0;
    return SizedBox(
      height: 160,
      child: LineChart(
        duration: Duration.zero,
        LineChartData(
          minY: low - pad,
          maxY: high + pad,
          gridData: const FlGridData(show: false),
          titlesData: const FlTitlesData(show: false),
          borderData: FlBorderData(show: false),
          lineTouchData: const LineTouchData(enabled: false),
          lineBarsData: [
            if (primary.length >= 2) _bar(primary, scheme.primary),
            if (pressure && secondary.length >= 2)
              _bar(secondary, scheme.tertiary),
          ],
        ),
      ),
    );
  }
}

LineChartBarData _bar(List<_Spot> spots, Color color) {
  return LineChartBarData(
    spots: [for (final spot in spots) FlSpot(spot.x, spot.y)],
    isCurved: spots.length > 2,
    color: color,
    barWidth: 2.4,
    dotData: FlDotData(show: spots.length < 8),
    belowBarData: BarAreaData(show: false),
  );
}

class _HistoryTile extends StatelessWidget {
  const _HistoryTile({required this.point, required this.demo});

  final _Point point;
  final bool demo;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    return ListTile(
      contentPadding: EdgeInsets.zero,
      title: Text(_summary(point)),
      subtitle: Text(
        '${_clock(point.at)} · ${demo ? l.detailDemo : l.detailRangeLive}',
      ),
      onTap: () => _showRaw(
        context,
        point.eventId,
        point.values['raw']?.toString(),
        demo ? l.detailDemo : null,
      ),
    );
  }
}

class _JournalTile extends StatelessWidget {
  const _JournalTile({required this.row});

  final JournalRecord row;

  @override
  Widget build(BuildContext context) {
    final point = _Point(
      at: eventTime(row.event),
      type: row.event.measurementType,
      values: row.event.values,
      eventId: row.event.eventId,
      syncState: row.syncState,
    );
    return ListTile(
      contentPadding: EdgeInsets.zero,
      title: Text(_summary(point)),
      subtitle: Text('${_clock(point.at)} · ${syncLabel(row.syncState)}'),
      onTap: () => _showRaw(
        context,
        row.event.eventId,
        row.event.values['raw']?.toString(),
        syncLabel(row.syncState),
      ),
    );
  }
}

class _Empty extends StatelessWidget {
  const _Empty({required this.guide, required this.onScan});

  final String guide;
  final VoidCallback onScan;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final scheme = Theme.of(context).colorScheme;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          children: [
            Icon(Icons.monitor_heart_outlined, size: 40, color: scheme.primary),
            const SizedBox(height: 8),
            Text(l.detailNoReading, textAlign: TextAlign.center),
            const SizedBox(height: 4),
            Text(guide, textAlign: TextAlign.center),
            const SizedBox(height: 12),
            FilledButton.tonal(
              onPressed: onScan,
              child: Text(l.detailGoConnect),
            ),
          ],
        ),
      ),
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: scheme.secondaryContainer,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Text(
        label,
        style: TextStyle(color: scheme.onSecondaryContainer, fontSize: 12),
      ),
    );
  }
}

Map<String, _Point> _latestByType(List<_Point> points) {
  final latest = <String, _Point>{};
  for (final point in points) {
    final previous = latest[point.type];
    if (previous == null || point.at.isAfter(previous.at)) {
      latest[point.type] = point;
    }
  }
  return latest;
}

List<_Spot> _primarySeries(List<_Point> points) {
  if (points.any((point) => point.type == 'heart_rate')) {
    return _series(points, 'heart_rate', 'bpm');
  }
  if (points.any((point) => point.type == 'blood_pressure')) {
    return _series(points, 'blood_pressure', 'systolic');
  }
  if (points.any((point) => point.type == 'spo2')) {
    return _series(points, 'spo2', 'spo2');
  }
  return const [];
}

List<_Spot> _series(List<_Point> points, String type, String key) {
  final rows = points.where((point) => point.type == type).toList()
    ..sort((a, b) => a.at.compareTo(b.at));
  if (rows.isEmpty) return const [];
  final start = rows.first.at;
  return [
    for (final row in rows)
      _Spot(
        row.at.difference(start).inSeconds.toDouble(),
        _num(row.values[key]),
      ),
  ];
}

DateTime? _latestTime(List<_Point> points) {
  DateTime? latest;
  for (final point in points) {
    if (latest == null || point.at.isAfter(latest)) latest = point.at;
  }
  return latest;
}

int? _battery(Map<String, _Point> latest) {
  for (final point in latest.values) {
    for (final key in ['battery', 'battery_percent']) {
      final value = point.values[key];
      if (value is num) return value.round();
    }
  }
  return null;
}

String _summary(_Point point) {
  return summarize(
    HealthMeasurement(
      type: point.type,
      unit: '',
      recordedAt: point.at,
      values: point.values,
    ),
  );
}

void _showRaw(
  BuildContext context,
  String? eventId,
  String? raw,
  String? sync,
) {
  final l = context.l10n;
  showDialog<void>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text(l.detailRecord),
      content: Text(
        l.detailRecordBody(
          eventId ?? l.detailNoEvent,
          sync ?? l.detailDemo,
          raw == null || raw.isEmpty ? l.detailNone : raw,
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(l.commonClose),
        ),
      ],
    ),
  );
}

String _contact(AppLocalizations l, Object? value) {
  return switch (value) {
    'detected' => l.homeContact,
    'not_detected' => l.homeNoContact,
    _ => l.detailContactUnknown,
  };
}

String _rr(Object? value) {
  if (value is List && value.isNotEmpty) {
    final first = value.first;
    if (first is num) return '${_fmt(first.toDouble())} ms';
  }
  return '--';
}

String _clock(DateTime time) => formatIntlClock(time.toLocal(), seconds: true);

double _num(Object? value) => value is num ? value.toDouble() : 0;

String _fmt(double value) => formatIntlNumber(value);
