import 'package:material_ui/material_ui.dart';

import '../clinical/clinical.dart';
import '../l10n/l10n.dart';

/// Words, icon and colour for a status. The three always appear together, so
/// nobody has to tell a status from its colour.
class ReadingLook {
  const ReadingLook(this.label, this.advice, this.icon, this.tone);

  final String label;
  final String advice;
  final IconData icon;

  /// ok, warn, bad or neutral.
  final String tone;
}

const _icons = {
  'check': Icons.check_circle_outline,
  'alert': Icons.warning_amber_outlined,
  'urgent': Icons.report_outlined,
  'info': Icons.info_outline,
  'invalid': Icons.cancel_outlined,
  'empty': Icons.remove_circle_outline,
};

/// Null when there is nothing to say: no reference range for this type, or an
/// older server that did not mark the reading.
ReadingLook? readingLook(AppLocalizations l, VitalPoint point) {
  final a = point.assessment;
  final words = switch (a?.status) {
    'within_range' => (l.statusWithinRange, l.adviceWithinRange),
    'needs_attention' => (l.statusNeedsAttention, l.adviceNeedsAttention),
    'prompt_assessment' => (l.statusPromptAssessment, l.advicePromptAssessment),
    'not_rated' => (
      l.statusNotRated,
      a?.reason == 'site' ? l.adviceSkinTemperature : l.adviceNotRated,
    ),
    'invalid_data' => (l.statusInvalidData, l.adviceInvalidData),
    'no_data' => (l.statusNoData, l.adviceNoData),
    _ => null,
  };
  if (a != null && words != null) {
    return ReadingLook(
      words.$1,
      words.$2,
      _icons[a.icon] ?? Icons.info_outline,
      a.color,
    );
  }
  // A server from before the shared rules sends only out_of_range.
  return point.outOfRange
      ? ReadingLook(
          l.monitorOutOfRange,
          l.adviceNeedsAttention,
          Icons.warning_amber_outlined,
          'warn',
        )
      : null;
}

class ReadingStatusBadge extends StatelessWidget {
  const ReadingStatusBadge({
    super.key,
    required this.point,
    this.latest = false,
  });

  final VitalPoint point;

  /// Age matters only for the newest reading. It is a separate badge.
  final bool latest;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final look = readingLook(l, point);
    return Wrap(
      spacing: 8,
      children: [
        if (look != null) _Badge(look.label, look.icon, look.tone),
        if (latest && point.outOfDate)
          _Badge(l.statusOutOfDate, Icons.schedule, 'neutral'),
      ],
    );
  }
}

/// The range used, what to do next, and the rule version.
class ReadingStatusDetail extends StatelessWidget {
  const ReadingStatusDetail({super.key, required this.point});

  final VitalPoint point;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final look = readingLook(l, point);
    if (look == null) return const SizedBox.shrink();
    final a = point.assessment;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (a != null && a.referenceRange.isNotEmpty)
          Text(l.readingRange(a.referenceRange)),
        Text(look.advice),
        if (a != null && a.ruleVersion.isNotEmpty)
          Text(
            l.readingRuleSet(a.ruleVersion),
            style: Theme.of(context).textTheme.bodySmall,
          ),
      ],
    );
  }
}

class _Badge extends StatelessWidget {
  const _Badge(this.label, this.icon, this.tone);

  final String label;
  final IconData icon;
  final String tone;

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    final (ink, fill) = switch (tone) {
      'ok' => (const Color(0xFF05603A), const Color(0xFFE7F6EE)),
      'warn' => (const Color(0xFF8A3506), const Color(0xFFFEF0E0)),
      'bad' => (const Color(0xFFA51D14), const Color(0xFFFDECEB)),
      _ => (const Color(0xFF41504C), const Color(0xFFEAF0EE)),
    };
    final front = dark ? fill : ink;
    return Container(
      margin: const EdgeInsets.symmetric(vertical: 4),
      padding: const EdgeInsets.fromLTRB(8, 4, 12, 4),
      decoration: BoxDecoration(
        color: dark ? ink : fill,
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 18, color: front),
          const SizedBox(width: 6),
          Flexible(
            child: Text(
              label,
              style: TextStyle(color: front, fontWeight: FontWeight.w600),
            ),
          ),
        ],
      ),
    );
  }
}

String readingTypeLabel(AppLocalizations l, String type) => switch (type) {
  'blood_pressure' => l.monitorLatestBp,
  'heart_rate' => l.monitorLatestHr,
  'spo2' => l.monitorLatestSpo2,
  'temperature' => l.monitorLatestTemp,
  _ => type,
};

/// The unit is left out when the server did not say which one applies.
String readingValueText(VitalPoint point) {
  String n(String key) => point.values[key]?.toString() ?? '–';
  final a = point.assessment;
  final unit = a == null || a.reason == 'unit' ? '' : ' ${a.unit}';
  return switch (point.type) {
    'blood_pressure' => '${n('systolic')}/${n('diastolic')}$unit',
    'heart_rate' => '${n('bpm')}$unit',
    'spo2' => '${n('spo2')}$unit',
    'temperature' => '${n('celsius')}$unit',
    _ => point.values.entries.map((e) => '${e.key} ${e.value}').join(' · '),
  };
}

String readingTimeText(BuildContext context, String at) {
  final time = DateTime.tryParse(at)?.toLocal();
  if (time == null) return at;
  final words = MaterialLocalizations.of(context);
  return '${words.formatMediumDate(time)} '
      '${words.formatTimeOfDay(TimeOfDay.fromDateTime(time))}';
}
