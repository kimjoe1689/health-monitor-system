import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/account/account_store.dart';
import 'package:bylwapp/api/device_pairing.dart';
import 'package:bylwapp/api/device_register.dart';
import 'package:bylwapp/api/server_client.dart';
import 'package:bylwapp/ble/device_manager.dart';
import 'package:bylwapp/l10n/errors.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/models/health_record.dart';
import 'package:bylwapp/screens/study_screens.dart';
import 'package:bylwapp/settings/settings_store.dart';
import 'package:bylwapp/sync/sync_worker.dart';
import 'package:bylwapp/ui/device_profile.dart';
import 'package:bylwapp/ui/mini_chart.dart';

class HomeDashboard extends StatefulWidget {
  const HomeDashboard({
    super.key,
    required this.records,
    required this.demo,
    required this.settings,
    this.study,
    this.prefs,
    this.clientFactory,
    this.accountStore,
    this.onChanged,
    this.devices,
    this.onOpenReminders,
    this.onOpenDevice,
    this.syncTick = 0,
  });

  final List<LocalRecord> records;
  final bool demo;
  final SettingsStore settings;
  final StudyBundle? study;
  final CollectorPrefs? prefs;
  final ServerClient Function(String baseUrl)? clientFactory;
  final AccountStore? accountStore;
  final VoidCallback? onChanged;
  final BleDeviceManager? devices;
  final VoidCallback? onOpenReminders;
  final void Function(String kind)? onOpenDevice;
  final int syncTick;

  @override
  State<HomeDashboard> createState() => _HomeDashboardState();
}

class _HomeDashboardState extends State<HomeDashboard> {
  int _pending = 0;
  String? _lastSync;
  String? _failure;
  bool _serverOk = false;
  bool _syncing = false;

  @override
  void initState() {
    super.initState();
    _loadPending();
  }

  @override
  void didUpdateWidget(HomeDashboard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.syncTick != oldWidget.syncTick) {
      _sync(quiet: true);
    }
  }

  Future<void> _loadPending() async {
    final study = widget.study;
    if (study == null || widget.demo) {
      if (mounted) setState(() => _pending = 0);
      return;
    }
    final rows = await study.journal.pending();
    final syncedAt = await study.journal.latestSyncedAt();
    String? failure;
    for (final row in rows) {
      if (row.lastError.isNotEmpty) {
        failure = row.lastError;
        break;
      }
    }
    var serverOk = false;
    Object? healthError;
    final token = widget.prefs?.deviceToken ?? '';
    if (token.isNotEmpty && !widget.demo) {
      try {
        final base = await widget.settings.getServerBaseUrl();
        final client =
            (widget.clientFactory ?? (value) => ServerClient(baseUrl: value))(
              base,
            );
        await client.checkHealth();
        serverOk = true;
      } catch (error) {
        healthError = error;
      }
    }
    if (mounted) {
      final l = context.l10n;
      setState(() {
        _pending = rows.length;
        _lastSync = syncedAt;
        _failure =
            failure ??
            (healthError == null ? null : describeError(l, healthError));
        _serverOk = serverOk;
      });
    }
  }

  Future<void> _sync({bool quiet = false}) async {
    if (_syncing) return;
    final study = widget.study;
    final prefs = widget.prefs;
    if (widget.demo) {
      if (!quiet) _snack((l) => l.homeDemoNoSync);
      return;
    }
    if (study == null || prefs == null || prefs.deviceToken.isEmpty) {
      if (!quiet) {
        _snack(
          (l) => prefs?.registerError.isNotEmpty == true
              ? l.homeNotRegistered(prefs!.registerError)
              : l.homeConnecting,
        );
      }
      return;
    }
    if (quiet && !prefs.autoSync) return;
    setState(() => _syncing = true);
    try {
      final base = await widget.settings.getServerBaseUrl();
      var deviceId = '';
      final known = await deviceForToken(
        baseUrl: base,
        token: prefs.deviceToken,
      );
      if (known != null && known.isNotEmpty) {
        deviceId = known;
        if (prefs.collectorId != known) {
          prefs.collectorId = known;
          await widget.settings.setDeviceCredential(
            token: prefs.deviceToken,
            deviceId: known,
          );
        }
      }
      final worker = SyncWorker(
        journal: study.journal,
        baseUrl: base,
        token: prefs.deviceToken,
        deviceId: deviceId,
        onDevice: (id) {
          prefs.collectorId = id;
          unawaited(
            widget.settings.setDeviceCredential(
              token: prefs.deviceToken,
              deviceId: id,
            ),
          );
        },
        renewToken: (id) async {
          try {
            final session = await widget.accountStore?.read();
            final result = await registerDevice(
              baseUrl: base,
              deviceId: id,
              userToken: session?.token ?? '',
              deviceToken: prefs.deviceToken,
            );
            prefs.deviceToken = result.token;
            prefs.collectorId = result.deviceId;
            await widget.settings.setDeviceCredential(
              token: result.token,
              deviceId: result.deviceId,
            );
            return result.token;
          } on PairingException catch (error) {
            // Removed on the web page or given to someone else. The readings
            // stay here; the next registration decides what happens.
            if (error.statusCode == 403) {
              prefs.deviceToken = '';
              prefs.registerError = '$error';
              await widget.settings.setDeviceCredential(
                token: '',
                deviceId: prefs.collectorId,
              );
            }
            return null;
          } catch (_) {
            return null;
          }
        },
        faults: SyncFaults(
          networkDown: prefs.faultNetworkDown,
          timeoutAfterCommit: prefs.faultTimeoutAfterCommit,
          clockSkew: prefs.faultClockSkew,
        ),
      );
      final count = await worker.syncOnce();
      await _loadPending();
      if (!quiet) _snack((l) => l.homeSyncDone(count));
    } catch (error) {
      if (mounted) {
        final text = describeError(context.l10n, error);
        setState(() => _failure = text);
      }
      if (!quiet) _snack((l) => l.syncFailed(describeError(l, error)));
    } finally {
      if (mounted) setState(() => _syncing = false);
    }
  }

  void _snack(String Function(AppLocalizations l) message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message(context.l10n))));
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final scheme = Theme.of(context).colorScheme;
    final now = DateTime.now();
    final hello = now.hour < 11
        ? l.homeGreetingMorning
        : (now.hour < 18 ? l.homeGreetingAfternoon : l.homeGreetingEvening);
    final items = widget.study?.engine.items ?? const [];
    final done = items
        .where(
          (item) =>
              item.disposition == 'ACK_TIMELY' ||
              item.disposition == 'ACK_DELAYED',
        )
        .length;
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
      children: [
        Text(hello, style: Theme.of(context).textTheme.headlineMedium),
        Text(
          MaterialLocalizations.of(context).formatFullDate(now),
          style: TextStyle(color: scheme.onSurfaceVariant),
        ),
        if (widget.demo)
          Padding(
            padding: const EdgeInsets.only(top: 10),
            child: Material(
              color: scheme.tertiaryContainer,
              borderRadius: BorderRadius.circular(14),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Text(l.homeDemoBanner),
              ),
            ),
          ),
        const SizedBox(height: 14),
        _SyncBar(
          pending: widget.demo ? 0 : _pending,
          lastSync: widget.demo ? null : _lastSync,
          paired: widget.prefs?.deviceToken.isNotEmpty == true,
          serverOk: _serverOk,
          failure:
              _failure ??
              (widget.prefs?.deviceToken.isNotEmpty == true
                  ? null
                  : widget.prefs?.registerError),
          syncing: _syncing,
          onSync: _sync,
        ),
        const SizedBox(height: 16),
        Text(
          l.homeDeviceStatus,
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 8),
        Card(
          child: Column(
            children: [
              _DeviceRow(
                title: _ringTitle(l),
                icon: Icons.circle_outlined,
                kind: 'ring',
                record: _latestKind('ring'),
                devices: widget.demo ? null : widget.devices,
                onTap: () => widget.onOpenDevice?.call('ring'),
              ),
              const Divider(height: 1),
              _DeviceRow(
                title: l.deviceHeartStrap,
                icon: Icons.monitor_heart_outlined,
                kind: 'heart_rate',
                record: _latestKind('heart_rate'),
                devices: widget.demo ? null : widget.devices,
                onTap: () => widget.onOpenDevice?.call('heart_rate'),
              ),
              const Divider(height: 1),
              _DeviceRow(
                title: l.deviceBpMonitor,
                icon: Icons.bloodtype_outlined,
                kind: 'blood_pressure',
                record: _latestKind('blood_pressure'),
                devices: widget.demo ? null : widget.devices,
                onTap: () => widget.onOpenDevice?.call('blood_pressure'),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        Text(
          l.homeTodayMetrics,
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 8),
        _MetricGrid(
          records: widget.records,
          devices: widget.demo ? null : widget.devices,
          onOpen: widget.onOpenDevice,
        ),
        const SizedBox(height: 16),
        _ReminderCard(
          empty: items.isEmpty,
          done: done,
          total: items.length,
          onOpen: widget.onOpenReminders,
        ),
      ],
    );
  }

  String _ringTitle(AppLocalizations l) {
    final devices = widget.devices;
    final live = devices?.device?.name ?? '';
    if (devices != null && devices.tracksKind('ring') && live.isNotEmpty) {
      return live;
    }
    return l.deviceRing;
  }

  LocalRecord? _latestKind(String kind) {
    for (final record in widget.records) {
      if (record.device.kind == kind ||
          _nameMatchesKind(record.device.name, kind)) {
        return record;
      }
    }
    return null;
  }

  bool _nameMatchesKind(String name, String kind) {
    final upper = name.toUpperCase();
    if (kind == 'ring') {
      return RegExp(r'R\d{2}|COLMI').hasMatch(upper);
    }
    if (kind == 'heart_rate') return upper.contains('H303');
    return upper.contains('YE680');
  }
}

class _MetricSpec {
  const _MetricSpec(this.type, this.unit, this.icon, this.pick);

  final String type;
  final String unit;
  final IconData icon;
  final double Function(Map<String, Object?> values) pick;

  String unitText(AppLocalizations l) => switch (type) {
    'steps' => l.unitSteps,
    'sleep' => l.unitMinutes,
    _ => unit,
  };
}

class _MetricGrid extends StatelessWidget {
  const _MetricGrid({
    required this.records,
    required this.devices,
    required this.onOpen,
  });

  final List<LocalRecord> records;
  final BleDeviceManager? devices;
  final void Function(String kind)? onOpen;

  static const _specs = [
    _MetricSpec('heart_rate', 'bpm', Icons.favorite_outline, _bpm),
    _MetricSpec('blood_pressure', 'mmHg', Icons.bloodtype_outlined, _systolic),
    _MetricSpec('spo2', '%', Icons.water_drop_outlined, _spo2),
    _MetricSpec('temperature', '°C', Icons.thermostat_outlined, _temp),
    _MetricSpec('steps', '', Icons.directions_walk, _steps),
    _MetricSpec('sleep', '', Icons.bedtime_outlined, _sleep),
  ];

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final width = (constraints.maxWidth - 8) / 2;
        return Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final spec in _specs)
              SizedBox(
                width: width,
                child: _MetricCard(
                  spec: spec,
                  records: records,
                  devices: devices,
                  onTap: () =>
                      onOpen?.call(DeviceProfile.kindForMetric(spec.type)),
                ),
              ),
          ],
        );
      },
    );
  }
}

class _MetricCard extends StatelessWidget {
  const _MetricCard({
    required this.spec,
    required this.records,
    required this.devices,
    required this.onTap,
  });

  final _MetricSpec spec;
  final List<LocalRecord> records;
  final BleDeviceManager? devices;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final scheme = Theme.of(context).colorScheme;
    final rows = records
        .where((record) => record.measurement.type == spec.type)
        .toList();
    final live = devices?.latestByType[spec.type];
    final hasValue = live != null || rows.isNotEmpty;
    final latest =
        live?.values ?? (rows.isEmpty ? null : rows.first.measurement.values);
    final series = [
      ...rows.reversed.map((record) => spec.pick(record.measurement.values)),
      if (live != null) spec.pick(live.values),
    ];
    final value = !hasValue || latest == null
        ? '--'
        : spec.type == 'blood_pressure'
        ? '${_num(_asDouble(latest['systolic']))}/${_num(_asDouble(latest['diastolic']))}'
        : _num(spec.pick(latest));
    final color = hasValue ? scheme.onSurface : scheme.onSurfaceVariant;
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(
                spec.icon,
                size: 20,
                color: hasValue ? scheme.primary : scheme.outline,
              ),
              const SizedBox(height: 8),
              Tooltip(
                message: measurementLabel(spec.type),
                child: Text(
                  measurementLabel(spec.type),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              Tooltip(
                message: hasValue ? '$value ${spec.unitText(l)}' : '--',
                child: Directionality(
                  textDirection: TextDirection.ltr,
                  child: Text(
                    hasValue ? '$value ${spec.unitText(l)}' : '--',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.titleLarge
                        ?.copyWith(color: color),
                  ),
                ),
              ),
              MiniChart(
                values: hasValue ? series : const [],
                color: hasValue ? scheme.primary : scheme.outline,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

double _bpm(Map<String, Object?> values) => _asDouble(values['bpm']);
double _systolic(Map<String, Object?> values) => _asDouble(values['systolic']);
double _spo2(Map<String, Object?> values) => _asDouble(values['spo2']);
double _temp(Map<String, Object?> values) => _asDouble(values['celsius']);
double _steps(Map<String, Object?> values) => _asDouble(values['steps']);
double _sleep(Map<String, Object?> values) => _asDouble(values['duration_min']);

class _SyncBar extends StatelessWidget {
  const _SyncBar({
    required this.pending,
    required this.lastSync,
    required this.paired,
    required this.serverOk,
    required this.failure,
    required this.syncing,
    required this.onSync,
  });

  final int pending;
  final String? lastSync;
  final bool paired;
  final bool serverOk;
  final String? failure;
  final bool syncing;
  final VoidCallback onSync;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final title = !paired
        ? l.homeConnecting
        : serverOk
        ? l.homeServerConnected
        : l.homeServerDown;
    final detail = [
      pending == 0 ? l.homeNothingPending : l.homePending(pending),
      _syncLabel(context, lastSync),
      if (failure != null && failure!.isNotEmpty) failure!,
    ].join('\n');
    return Card(
      child: ListTile(
        leading: const Icon(Icons.cloud_upload_outlined),
        title: Text(title),
        subtitle: Text(detail),
        isThreeLine: failure != null && failure!.isNotEmpty,
        trailing: FilledButton.tonal(
          onPressed: syncing ? null : onSync,
          child: Text(syncing ? l.homeSyncing : l.homeSync),
        ),
      ),
    );
  }
}

class _DeviceRow extends StatelessWidget {
  const _DeviceRow({
    required this.title,
    required this.icon,
    required this.kind,
    required this.record,
    required this.devices,
    required this.onTap,
  });

  final String title;
  final IconData icon;
  final String kind;
  final LocalRecord? record;
  final BleDeviceManager? devices;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final scheme = Theme.of(context).colorScheme;
    final live = devices?.latestByKind[kind];
    final measurement = live ?? record?.measurement;
    final when = measurement?.recordedAt.toLocal();
    final contact = measurement?.values['sensor_contact'];
    final worn = switch (contact) {
      'detected' => l.homeContact,
      'not_detected' => l.homeNoContact,
      _ => null,
    };
    final status =
        devices?.phaseLabel(kind) ??
        (record == null ? l.phaseNotConnected : l.homeHasReading);
    final reading = measurement == null
        ? '--'
        : measurement.type == 'heart_rate'
        ? _num(_asDouble(measurement.values['bpm']))
        : measurement.type == 'blood_pressure'
        ? '${_num(_asDouble(measurement.values['systolic']))}/${_num(_asDouble(measurement.values['diastolic']))}'
        : summarize(measurement);
    final clock = when == null ? '' : _clock(when);
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        child: Row(
          children: [
            Icon(icon, color: scheme.primary),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Tooltip(
                    message: title,
                    child: Text(
                      title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Wrap(
                    spacing: 8,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      _StatusChip(label: status),
                      if (worn != null)
                        Text(
                          worn,
                          style: TextStyle(
                            fontSize: 12,
                            color: scheme.onSurfaceVariant,
                          ),
                        ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Text(reading, style: Theme.of(context).textTheme.titleMedium),
                if (clock.isNotEmpty)
                  Text(
                    clock,
                    style: TextStyle(
                      fontSize: 12,
                      color: scheme.onSurfaceVariant,
                    ),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _StatusChip extends StatelessWidget {
  const _StatusChip({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: scheme.secondaryContainer,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Text(
        label,
        style: TextStyle(fontSize: 11, color: scheme.onSecondaryContainer),
      ),
    );
  }
}

class _ReminderCard extends StatelessWidget {
  const _ReminderCard({
    required this.empty,
    required this.done,
    required this.total,
    required this.onOpen,
  });

  final bool empty;
  final int done;
  final int total;
  final VoidCallback? onOpen;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final scheme = Theme.of(context).colorScheme;
    final progress = total == 0 ? 0.0 : done / total;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          children: [
            if (empty)
              Icon(Icons.notifications_none, size: 40, color: scheme.primary)
            else
              SizedBox(
                width: 56,
                height: 56,
                child: CircularProgressIndicator(
                  value: progress,
                  strokeWidth: 6,
                  backgroundColor: scheme.surfaceContainerHighest,
                ),
              ),
            const SizedBox(height: 8),
            Text(
              empty ? l.homeNoReminders : l.homeRemindersDone(done, total),
              textAlign: TextAlign.center,
            ),
            if (empty) ...[
              const SizedBox(height: 4),
              Text(
                l.homeAddReminderHint,
                textAlign: TextAlign.center,
                style: TextStyle(color: scheme.onSurfaceVariant),
              ),
              const SizedBox(height: 12),
              FilledButton.tonal(
                onPressed: onOpen,
                child: Text(l.homeAddReminder),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

String _clock(DateTime local) => formatIntlClock(local);

String _syncLabel(BuildContext context, String? raw) {
  final l = context.l10n;
  if (raw == null || raw.isEmpty) {
    return l.homeLastSyncNever;
  }
  final parsed = DateTime.tryParse(raw);
  if (parsed == null) {
    return l.homeLastSync(raw);
  }
  final local = parsed.toLocal();
  final day = MaterialLocalizations.of(context).formatShortMonthDay(local);
  return l.homeLastSync('$day ${_clock(local)}');
}

String _num(double value) => formatIntlNumber(value);

double _asDouble(Object? value) {
  if (value is num) return value.toDouble();
  return 0;
}
