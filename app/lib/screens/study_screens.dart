import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/journal/canonical_event.dart';
import 'package:bylwapp/journal/journal_store.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/reminders/reminder_engine.dart';
import 'package:bylwapp/settings/settings_store.dart';
import 'package:bylwapp/usability/sus.dart';

class StudyBundle {
  StudyBundle({
    required this.journal,
    required this.prefs,
    required this.engine,
    required this.sessionId,
  });

  final JournalStore journal;
  final CollectorPrefs prefs;
  final ReminderEngine engine;
  final String sessionId;
  int _ticks = 0;
  DateTime? lastMeasurementAt;

  Future<void> journalReminder(ReminderDraft item) async {
    final now = DateTime.now().toUtc();
    await journal.append(
      CanonicalEvent(
        eventId: pathToken(
          'rem-${item.scheduleId}-${item.disposition}-$_ticks',
        ),
        deviceId: pathToken(prefs.collectorId),
        sessionId: sessionId,
        sensorAddress: 'local',
        sensorKind: 'collector',
        sensorModel: 'bylwapp',
        measurementType: 'reminder',
        unit: 'state',
        monotonicUs: _ticks++,
        wallTimeUtc: prefs.faultClockSkew ? null : zulu(now),
        clockState: prefs.faultClockSkew ? 'INVALID' : 'NTP_SYNCED',
        operatingState: prefs.faultClockSkew ? 'CLOCK_DEGRADED' : 'NOMINAL',
        values: {
          'schedule_id': item.scheduleId,
          'match_key': item.scheduleId,
          'kind': item.kind,
          'disposition': item.disposition,
          'delay_ms': item.delayMs(now),
        },
      ),
    );
  }
}

class ReminderScreen extends StatefulWidget {
  const ReminderScreen({super.key, required this.study, this.embedded = false});

  final StudyBundle study;
  final bool embedded;

  @override
  State<ReminderScreen> createState() => _ReminderScreenState();
}

class _ReminderScreenState extends State<ReminderScreen> {
  Timer? _timer;
  DateTime? _lastCareLog;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 30), (_) => _tick());
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _add(String kind, int minutes) async {
    final id = 'rem-${DateTime.now().millisecondsSinceEpoch}';
    final item = widget.study.engine.schedule(
      scheduleId: id,
      kind: kind,
      due: DateTime.now().toUtc().add(Duration(minutes: minutes)),
    );
    await widget.study.journalReminder(item);
    if (mounted) setState(() {});
  }

  Future<void> _openAdd() async {
    var kind = 'MEDICATION';
    var minutes = 15;
    final saved = await showModalBottomSheet<bool>(
      context: context,
      showDragHandle: true,
      builder: (context) {
        final l = context.l10n;
        return StatefulBuilder(
          builder: (context, setSheet) {
            return Padding(
              padding: EdgeInsets.fromLTRB(
                16,
                0,
                16,
                24 + MediaQuery.viewInsetsOf(context).bottom,
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    l.reminderAdd,
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                  const SizedBox(height: 16),
                  Wrap(
                    spacing: 12,
                    runSpacing: 12,
                    children: [
                      ChoiceChip(
                        label: Text(l.reminderMedication),
                        avatar: const Icon(Icons.medication_outlined, size: 18),
                        selected: kind == 'MEDICATION',
                        onSelected: (_) => setSheet(() => kind = 'MEDICATION'),
                      ),
                      ChoiceChip(
                        label: Text(l.reminderHydration),
                        avatar: const Icon(Icons.water_drop_outlined, size: 18),
                        selected: kind == 'HYDRATION',
                        onSelected: (_) => setSheet(() => kind = 'HYDRATION'),
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                  Text(l.reminderHowLong),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      for (final option in const [1, 5, 15, 30, 60])
                        ChoiceChip(
                          label: Text(l.commonMinutes(option)),
                          selected: minutes == option,
                          onSelected: (_) => setSheet(() => minutes = option),
                        ),
                    ],
                  ),
                  const SizedBox(height: 16),
                  Align(
                    alignment: AlignmentDirectional.centerEnd,
                    child: FilledButton(
                      onPressed: () => Navigator.pop(context, true),
                      child: Text(l.reminderAddConfirm),
                    ),
                  ),
                ],
              ),
            );
          },
        );
      },
    );
    if (saved == true) {
      await _add(kind, minutes);
    }
  }

  Future<void> _tick() async {
    final changed = widget.study.engine.tick(DateTime.now().toUtc());
    for (final item in changed) {
      await widget.study.journalReminder(item);
    }
    await _maybeCare();
    if (mounted) setState(() {});
  }

  Future<void> _ack(ReminderDraft item) async {
    final updated = widget.study.engine.acknowledge(
      item.scheduleId,
      DateTime.now().toUtc(),
    );
    if (updated != null) {
      await widget.study.journalReminder(updated);
    }
    if (mounted) setState(() {});
  }

  Future<void> _miss(ReminderDraft item) async {
    final updated = widget.study.engine.markMissed(
      item.scheduleId,
      DateTime.now().toUtc(),
    );
    if (updated != null) {
      await widget.study.journalReminder(updated);
    }
    if (mounted) setState(() {});
  }

  Future<void> _censor(ReminderDraft item) async {
    final updated = widget.study.engine.censor(item.scheduleId);
    if (updated != null) {
      await widget.study.journalReminder(updated);
    }
    if (mounted) setState(() {});
  }

  Future<void> _maybeCare() async {
    final window = Duration(minutes: widget.study.prefs.careWindowMinutes);
    ReminderDraft? fired;
    for (final item in widget.study.engine.items) {
      if (item.firedAt != null) {
        fired = item;
      }
    }
    final overdue = careAttentionOverdue(
      now: DateTime.now().toUtc(),
      window: window,
      reminderFiredAt: fired?.firedAt,
      reminderAcknowledged:
          fired != null &&
          (fired.disposition == 'ACK_TIMELY' ||
              fired.disposition == 'ACK_DELAYED'),
      lastMeasurementAt: widget.study.lastMeasurementAt,
    );
    if (!overdue) {
      return;
    }
    final now = DateTime.now().toUtc();
    if (_lastCareLog != null && now.difference(_lastCareLog!) < window) {
      return;
    }
    _lastCareLog = now;
    await widget.study.journal.append(
      CanonicalEvent(
        eventId: pathToken('care-${DateTime.now().microsecondsSinceEpoch}'),
        deviceId: pathToken(widget.study.prefs.collectorId),
        sessionId: widget.study.sessionId,
        sensorAddress: 'local',
        sensorKind: 'collector',
        sensorModel: 'bylwapp',
        measurementType: 'care_attention',
        unit: 'flag',
        monotonicUs: DateTime.now().microsecondsSinceEpoch,
        wallTimeUtc: zulu(DateTime.now()),
        clockState: 'NTP_SYNCED',
        operatingState: 'NOMINAL',
        values: {
          'flag': 'CARE_ATTENTION_OVERDUE',
          'match_key': fired?.scheduleId ?? 'measurement-gap',
          'reason': 'window',
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final body = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                l.navReminders,
                style: Theme.of(context).textTheme.headlineSmall,
              ),
              const SizedBox(height: 8),
              Text(
                l.reminderIntro,
                style: TextStyle(
                  color: Theme.of(context).colorScheme.onSurfaceVariant,
                ),
              ),
              const SizedBox(height: 16),
              Wrap(
                spacing: 12,
                runSpacing: 12,
                children: [
                  FilledButton.icon(
                    onPressed: _openAdd,
                    icon: const Icon(Icons.add),
                    label: Text(l.reminderAdd),
                  ),
                  OutlinedButton.icon(
                    onPressed: _tick,
                    icon: const Icon(Icons.update),
                    label: Text(l.reminderCheckDue),
                  ),
                ],
              ),
            ],
          ),
        ),
        Expanded(
          child: RefreshIndicator(
            onRefresh: _tick,
            child: _ReminderList(
              items: widget.study.engine.items,
              onAck: _ack,
              onMiss: _miss,
              onCensor: _censor,
            ),
          ),
        ),
      ],
    );
    if (widget.embedded) return body;
    return Scaffold(body: body);
  }
}

class _ReminderList extends StatelessWidget {
  const _ReminderList({
    required this.items,
    required this.onAck,
    required this.onMiss,
    required this.onCensor,
  });

  final List<ReminderDraft> items;
  final Future<void> Function(ReminderDraft item) onAck;
  final Future<void> Function(ReminderDraft item) onMiss;
  final Future<void> Function(ReminderDraft item) onCensor;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    if (items.isEmpty) {
      return ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        children: [
          const SizedBox(height: 48),
          const Center(child: Icon(Icons.event_available_outlined, size: 48)),
          const SizedBox(height: 12),
          Text(l.reminderEmptyTitle, textAlign: TextAlign.center),
          const SizedBox(height: 8),
          Text(l.reminderEmptyHint, textAlign: TextAlign.center),
        ],
      );
    }
    final now = DateTime.now();
    final endOfToday = DateTime(now.year, now.month, now.day + 1);
    bool finished(ReminderDraft item) {
      return item.disposition == 'ACK_TIMELY' ||
          item.disposition == 'ACK_DELAYED' ||
          item.disposition == 'MISSED' ||
          item.disposition == 'CENSORED';
    }

    final today = <ReminderDraft>[];
    final upcoming = <ReminderDraft>[];
    final done = <ReminderDraft>[];
    for (final item in items) {
      if (finished(item)) {
        done.add(item);
      } else if (item.due.toLocal().isBefore(endOfToday)) {
        today.add(item);
      } else {
        upcoming.add(item);
      }
    }
    final sections = [
      (l.commonToday, today),
      (l.reminderUpcoming, upcoming),
      (l.reminderDone, done),
    ];
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
      children: [
        for (final section in sections)
          if (section.$2.isNotEmpty) ...[
            Padding(
              padding: const EdgeInsets.only(top: 16, bottom: 8),
              child: Text(
                section.$1,
                style: Theme.of(context).textTheme.titleSmall,
              ),
            ),
            for (final item in section.$2)
              _ReminderTile(
                item: item,
                onAck: finished(item) ? null : () => onAck(item),
                onMiss: finished(item) ? null : () => onMiss(item),
                onCensor: finished(item) ? null : () => onCensor(item),
              ),
          ],
      ],
    );
  }
}

class _ReminderTile extends StatelessWidget {
  const _ReminderTile({
    required this.item,
    required this.onAck,
    required this.onMiss,
    required this.onCensor,
  });

  final ReminderDraft item;
  final VoidCallback? onAck;
  final VoidCallback? onMiss;
  final VoidCallback? onCensor;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final scheme = Theme.of(context).colorScheme;
    final water = item.kind == 'HYDRATION';
    final due = item.due.toLocal();
    final when = formatIntlClock(due);
    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: ListTile(
        leading: CircleAvatar(
          backgroundColor: water
              ? scheme.secondaryContainer
              : scheme.primaryContainer,
          child: Icon(
            water ? Icons.water_drop_outlined : Icons.medication_outlined,
          ),
        ),
        title: Text(water ? l.reminderHydration : l.reminderMedication),
        subtitle: Text(
          l.reminderDueStatus(when, _reminderLabel(l, item.disposition)),
        ),
        trailing: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (item.disposition == 'COMMAND_LOGGED')
              FilledButton.tonal(
                style: FilledButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                  minimumSize: const Size(64, 36),
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                ),
                onPressed: onAck,
                child: Text(l.commonConfirm),
              ),
            if (onMiss != null || onCensor != null)
              PopupMenuButton<String>(
                onSelected: (value) {
                  if (value == 'miss') onMiss?.call();
                  if (value == 'censor') onCensor?.call();
                },
                itemBuilder: (context) => [
                  PopupMenuItem(value: 'miss', child: Text(l.reminderMiss)),
                  PopupMenuItem(value: 'censor', child: Text(l.reminderCensor)),
                ],
              ),
          ],
        ),
      ),
    );
  }
}

String _reminderLabel(AppLocalizations l, String disposition) {
  return switch (disposition) {
    'SCHEDULED' => l.reminderScheduled,
    'COMMAND_LOGGED' => l.reminderDue,
    'ACK_TIMELY' => l.reminderAckTimely,
    'ACK_DELAYED' => l.reminderAckDelayed,
    'MISSED' => l.reminderMiss,
    'CENSORED' => l.reminderCensored,
    _ => disposition,
  };
}

class LedgerScreen extends StatefulWidget {
  const LedgerScreen({super.key, required this.study});

  final StudyBundle study;

  @override
  State<LedgerScreen> createState() => _LedgerScreenState();
}

class _LedgerScreenState extends State<LedgerScreen> {
  final _key = TextEditingController();
  String _type = 'worn';
  String _value = 'true';

  @override
  void dispose() {
    _key.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final match = _key.text.trim().isEmpty
        ? 'obs-${DateTime.now().millisecondsSinceEpoch}'
        : _key.text.trim();
    await widget.study.journal.append(
      CanonicalEvent(
        eventId: pathToken(
          'gt-$match-${DateTime.now().microsecondsSinceEpoch}',
        ),
        deviceId: pathToken(widget.study.prefs.collectorId),
        sessionId: widget.study.sessionId,
        sensorAddress: 'observer',
        sensorKind: 'collector',
        sensorModel: 'observer-ledger',
        measurementType: _type == 'worn'
            ? 'worn_state'
            : (_type == 'data_gap' ? 'data_gap' : 'care_attention'),
        unit: 'reference',
        monotonicUs: DateTime.now().microsecondsSinceEpoch,
        wallTimeUtc: zulu(DateTime.now()),
        clockState: 'NTP_SYNCED',
        operatingState: 'NOMINAL',
        values: {
          'match_key': pathToken(match),
          'reference_type': _type,
          'reference_value': _value,
          'observer': 'in-app',
          if (_type == 'worn') 'worn': _value == 'true',
          if (_type == 'data_gap') 'gap': _value == 'true',
          if (_type == 'care_attention')
            'flag': _value == 'true' ? 'CARE_ATTENTION_OVERDUE' : 'CLEAR',
        },
      ),
    );
    if (mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(context.l10n.ledgerSaved)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    return Scaffold(
      appBar: AppBar(title: Text(l.ledgerTitle)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(l.ledgerIntro),
          DropdownButton<String>(
            value: _type,
            items: [
              DropdownMenuItem(value: 'worn', child: Text(l.ledgerWorn)),
              DropdownMenuItem(value: 'data_gap', child: Text(l.ledgerDataGap)),
              DropdownMenuItem(
                value: 'care_attention',
                child: Text(l.ledgerCareOverdue),
              ),
              DropdownMenuItem(
                value: 'reminder_perceived',
                child: Text(l.ledgerReminderSeen),
              ),
            ],
            onChanged: (value) => setState(() => _type = value ?? 'worn'),
          ),
          DropdownButton<String>(
            value: _value,
            items: [
              DropdownMenuItem(value: 'true', child: Text(l.commonYes)),
              DropdownMenuItem(value: 'false', child: Text(l.commonNo)),
            ],
            onChanged: (value) => setState(() => _value = value ?? 'true'),
          ),
          TextField(
            controller: _key,
            decoration: InputDecoration(labelText: l.ledgerMatchKey),
          ),
          const SizedBox(height: 8),
          FilledButton(onPressed: _save, child: Text(l.ledgerSave)),
        ],
      ),
    );
  }
}

class SusScreen extends StatefulWidget {
  const SusScreen({super.key, required this.study});

  final StudyBundle study;

  @override
  State<SusScreen> createState() => _SusScreenState();
}

class _SusScreenState extends State<SusScreen> {
  final List<int> _answers = List<int>.filled(10, 0);
  final PageController _pages = PageController();
  int _page = 0;
  // One questionnaire gives one record, also when Save is tapped twice.
  bool _saved = false;

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saved) {
      return;
    }
    setState(() => _saved = true);
    try {
      await _store();
    } catch (_) {
      // Nothing was stored, so the person can try again.
      if (mounted) {
        setState(() => _saved = false);
      }
      rethrow;
    }
    if (!mounted) {
      return;
    }
    final score = SusResponse(_answers).score;
    final l = context.l10n;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          score == null ? l.susIncomplete : l.susSaved(score.toString()),
        ),
      ),
    );
  }

  Future<void> _store() async {
    await widget.study.journal.append(
      CanonicalEvent(
        eventId: pathToken('sus-${DateTime.now().microsecondsSinceEpoch}'),
        deviceId: pathToken(widget.study.prefs.collectorId),
        sessionId: widget.study.sessionId,
        sensorAddress: 'local',
        sensorKind: 'collector',
        sensorModel: 'bylwapp',
        measurementType: 'sus',
        unit: 'score',
        monotonicUs: DateTime.now().microsecondsSinceEpoch,
        wallTimeUtc: zulu(DateTime.now()),
        clockState: 'NTP_SYNCED',
        operatingState: 'NOMINAL',
        values: {
          for (var i = 0; i < 10; i++) 'q${i + 1}': _answers[i],
          'match_key': 'sus',
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final prompts = susPrompts(l);
    return Scaffold(
      appBar: AppBar(title: Text('SUS ${_page + 1}/10')),
      body: Column(
        children: [
          LinearProgressIndicator(value: (_page + 1) / 10),
          Expanded(
            child: PageView.builder(
              controller: _pages,
              // Only the buttons turn the page, so no statement is skipped.
              physics: const NeverScrollableScrollPhysics(),
              itemCount: 10,
              onPageChanged: (value) => setState(() => _page = value),
              itemBuilder: (context, index) {
                return ListView(
                  padding: const EdgeInsets.all(24),
                  children: [
                    Text(
                      prompts[index],
                      style: Theme.of(context).textTheme.titleLarge,
                    ),
                    const SizedBox(height: 32),
                    _SusScale(
                      value: _answers[index],
                      onChanged: (value) {
                        if (!_saved) {
                          setState(() => _answers[index] = value);
                        }
                      },
                    ),
                  ],
                );
              },
            ),
          ),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(24, 8, 24, 16),
              child: Row(
                children: [
                  IconButton(
                    tooltip: MaterialLocalizations.of(context)
                        .previousPageTooltip,
                    onPressed: _page == 0
                        ? null
                        : () => _pages.previousPage(
                            duration: const Duration(milliseconds: 240),
                            curve: Curves.easeOut,
                          ),
                    icon: const Icon(Icons.arrow_back),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: FilledButton(
                      onPressed: _saved || _answers[_page] == 0
                          ? null
                          : _page == 9
                          ? _save
                          : () => _pages.nextPage(
                              duration: const Duration(milliseconds: 240),
                              curve: Curves.easeOut,
                            ),
                      child: Text(_page == 9 ? l.susSubmit : l.susNext),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Five choices from 1 to 5. Nothing is chosen at first (0).
class _SusScale extends StatelessWidget {
  const _SusScale({required this.value, required this.onChanged});

  final int value;
  final ValueChanged<int> onChanged;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final scheme = Theme.of(context).colorScheme;
    final small = Theme.of(context).textTheme.bodyMedium;
    return Column(
      children: [
        Row(
          children: [
            for (var choice = 1; choice <= 5; choice++)
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  child: Semantics(
                    button: true,
                    inMutuallyExclusiveGroup: true,
                    checked: value == choice,
                    label: switch (choice) {
                      1 => l.susDisagree,
                      5 => l.susAgree,
                      _ => null,
                    },
                    child: Material(
                      color: value == choice ? scheme.primary : scheme.surface,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                        side: BorderSide(color: scheme.primary, width: 1.5),
                      ),
                      clipBehavior: Clip.antiAlias,
                      child: InkWell(
                        key: ValueKey('sus-$choice'),
                        onTap: () => onChanged(choice),
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(minHeight: 56),
                          child: Center(
                            child: Text(
                              '$choice',
                              style: Theme.of(context).textTheme.titleLarge
                                  ?.copyWith(
                                    color: value == choice
                                        ? scheme.onPrimary
                                        : scheme.onSurface,
                                  ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
        const SizedBox(height: 10),
        ExcludeSemantics(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: Text(l.susDisagree, style: small)),
              const SizedBox(width: 24),
              Expanded(
                child: Text(l.susAgree, style: small, textAlign: TextAlign.end),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class TaskLogScreen extends StatefulWidget {
  const TaskLogScreen({super.key, required this.study});

  final StudyBundle study;

  @override
  State<TaskLogScreen> createState() => _TaskLogScreenState();
}

class _TaskLogScreenState extends State<TaskLogScreen> {
  DateTime? _started;

  Future<void> _finish(String disposition) async {
    final start = _started;
    final duration = start == null
        ? 0
        : DateTime.now().difference(start).inMilliseconds;
    await widget.study.journal.append(
      CanonicalEvent(
        eventId: pathToken('task-${DateTime.now().microsecondsSinceEpoch}'),
        deviceId: pathToken(widget.study.prefs.collectorId),
        sessionId: widget.study.sessionId,
        sensorAddress: 'local',
        sensorKind: 'collector',
        sensorModel: 'bylwapp',
        measurementType: 'usability_task',
        unit: 'ms',
        monotonicUs: DateTime.now().microsecondsSinceEpoch,
        wallTimeUtc: zulu(DateTime.now()),
        clockState: 'NTP_SYNCED',
        operatingState: 'NOMINAL',
        values: {
          'task_id': 'recognize-reminder',
          'disposition': disposition,
          'duration_ms': duration,
          'match_key': 'task',
        },
      ),
    );
    if (mounted) setState(() => _started = null);
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    return Scaffold(
      appBar: AppBar(title: Text(l.taskTitle)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          FilledButton(
            onPressed: () => setState(() => _started = DateTime.now()),
            child: Text(l.taskStart),
          ),
          const SizedBox(height: 8),
          FilledButton(
            onPressed: _started == null ? null : () => _finish('unassisted'),
            child: Text(l.taskUnassisted),
          ),
          FilledButton(
            onPressed: _started == null ? null : () => _finish('assisted'),
            child: Text(l.taskAssisted),
          ),
          FilledButton(
            onPressed: _started == null ? null : () => _finish('abandoned'),
            child: Text(l.taskAbandoned),
          ),
        ],
      ),
    );
  }
}
