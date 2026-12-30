import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/clinical/clinical.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/ui/reading_status.dart';

/// The rule file and the vectors are the ones the Go server and the Worker use.
Object? _shared(String name) =>
    jsonDecode(File('../server/internal/rules/$name').readAsStringSync());

VitalPoint _point(Map<String, dynamic> extra) => VitalPoint.fromJson({
  'measurement_type': 'blood_pressure',
  'server_received_at': '2026-12-05T08:15:09Z',
  'values': {'systolic': 145, 'diastolic': 80},
  ...extra,
});

Widget _host(VitalPoint point) => MaterialApp(
  localizationsDelegates: appLocalizationsDelegates,
  supportedLocales: appLocales,
  home: Scaffold(
    body: Column(
      children: [
        ReadingStatusBadge(point: point, latest: true),
        ReadingStatusDetail(point: point),
      ],
    ),
  ),
);

void main() {
  test('every shared vector gets words, an icon and a tone', () async {
    final l = await AppLocalizations.delegate.load(const Locale('en'));
    final looks =
        (_shared('health-rules.json')! as Map)['statuses']
            as Map<String, dynamic>;
    final vectors = (_shared('testdata/vectors.json')! as List)
        .cast<Map<String, dynamic>>();
    expect(vectors.length, greaterThan(80));
    final seen = <String, ReadingLook>{};
    for (final v in vectors) {
      final status = v['status'] as String?;
      final point = VitalPoint.fromJson({
        'measurement_type': v['type'],
        'values': v['values'],
        'assessment': status == null
            ? null
            : {...looks[status] as Map<String, dynamic>, 'status': status},
      });
      final look = readingLook(l, point);
      if (status == null) {
        expect(look, isNull, reason: v['name'] as String);
        continue;
      }
      expect(look, isNotNull, reason: v['name'] as String);
      expect(look!.tone, (looks[status] as Map)['color']);
      expect(look.advice, isNotEmpty);
      seen[status] = look;
    }
    expect(seen.keys.toSet(), looks.keys.toSet());
    // No two statuses share their words or their icon.
    expect(seen.values.map((e) => e.label).toSet(), hasLength(looks.length));
    expect(seen.values.map((e) => e.icon).toSet(), hasLength(looks.length));
  });

  testWidgets('shows the server result, the range and the age of the reading', (
    tester,
  ) async {
    await tester.pumpWidget(
      _host(
        _point({
          'out_of_range': true,
          'out_of_date': true,
          'assessment': {
            'status': 'needs_attention',
            'color': 'warn',
            'icon': 'alert',
            'unit': 'mmHg',
            'reference_range': '90–134 / 60–84 mmHg',
            'rule_version': '1.0.0',
          },
        }),
      ),
    );
    expect(find.text('Needs attention'), findsOneWidget);
    expect(find.byIcon(Icons.warning_amber_outlined), findsOneWidget);
    expect(find.text('Older than 24 hours'), findsOneWidget);
    expect(find.textContaining('90–134 / 60–84 mmHg'), findsOneWidget);
    expect(find.textContaining('1.0.0'), findsOneWidget);
  });

  testWidgets('ring temperature is called skin temperature and is not rated', (
    tester,
  ) async {
    await tester.pumpWidget(
      _host(
        _point({
          'assessment': {
            'status': 'not_rated',
            'reason': 'site',
            'color': 'neutral',
            'icon': 'info',
            'unit': '°C',
          },
        }),
      ),
    );
    expect(find.text('Not rated'), findsOneWidget);
    expect(find.textContaining('skin temperature'), findsOneWidget);
  });

  testWidgets('an older server still marks a reading out of range', (
    tester,
  ) async {
    await tester.pumpWidget(_host(_point({'out_of_range': true})));
    expect(find.text('Outside the usual range'), findsOneWidget);
    expect(find.byIcon(Icons.warning_amber_outlined), findsOneWidget);
    await tester.pumpWidget(_host(_point({'out_of_range': false})));
    expect(find.byType(Icon), findsNothing);
  });

  test('a value never carries a unit that was not applied', () {
    expect(readingValueText(_point({})), '145/80');
    expect(
      readingValueText(
        _point({
          'assessment': {
            'status': 'not_rated',
            'reason': 'unit',
            'unit': 'mmHg',
          },
        }),
      ),
      '145/80',
    );
  });
}
