import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/clinical/clinical.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/reminders/reminder_engine.dart';
import 'package:bylwapp/screens/clinical_screens.dart';

void main() {
  testWidgets('a doctor opens readings and jumps to a prescription', (
    tester,
  ) async {
    String? reference;
    final client = ClinicalClient(
      baseUrl: 'https://example.test',
      token: 'tok',
      httpClient: MockClient((request) async {
        if (request.url.path.endsWith('/metrics')) {
          return http.Response(
            jsonEncode({
              'metrics': [
                {
                  'device_id': 'ring-1',
                  'event_id': 'evt-9',
                  'measurement_type': 'blood_pressure',
                  'server_received_at': '2026-12-05T08:15:09Z',
                  'values': {'systolic': 180, 'diastolic': 110},
                  'out_of_range': true,
                },
              ],
            }),
            200,
          );
        }
        reference = jsonDecode(request.body)['reference_event_id'] as String?;
        return http.Response(
          jsonEncode({
            'prescription': {'id': 3},
          }),
          201,
        );
      }),
    );
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ar'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appLocales,
        home: PatientMetricsScreen(
          client: client,
          patientId: 2,
          patientLabel: 'pat@gmail.com',
          approved: true,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('patient-metrics')), findsOneWidget);
    expect(find.byKey(const ValueKey('metric-bp')), findsOneWidget);
    expect(
      Directionality.of(tester.element(find.byType(Scaffold))),
      TextDirection.rtl,
    );
    expect(
      Directionality.of(
        tester.element(find.byKey(const ValueKey('metrics-patient'))),
      ),
      TextDirection.ltr,
    );
    await tester.tap(find.byKey(const ValueKey('metrics-refresh')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('metrics-prescribe')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).at(0), 'Aspirin');
    await tester.enterText(find.byType(TextField).at(1), '100 mg');
    await tester.enterText(find.byType(TextField).at(2), 'daily');
    await tester.tap(find.byType(FilledButton).last);
    await tester.pumpAndSettle();
    expect(reference, 'evt-9');
  });

  testWidgets('a patient binds a caregiver by email', (tester) async {
    final people = <Map<String, dynamic>>[];
    final client = ClinicalClient(
      baseUrl: 'https://example.test',
      token: 'tok',
      httpClient: MockClient((request) async {
        if (request.method == 'GET') {
          return http.Response(jsonEncode({'caregivers': people}), 200);
        }
        final email = jsonDecode(request.body)['email'];
        people.add({
          'id': 8,
          'email': email,
          'display_name': 'Care',
          'role': 'caregiver',
        });
        return http.Response(jsonEncode({'caregiver': people.single}), 200);
      }),
    );
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('en'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appLocales,
        home: CaregiversScreen(client: client),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('No caregiver yet'), findsOneWidget);
    await tester.enterText(
      find.byKey(const ValueKey('caregiver-email')),
      'care@gmail.com',
    );
    await tester.tap(find.text('Bind caregiver'));
    await tester.pumpAndSettle();
    expect(find.text('care@gmail.com'), findsWidgets);
  });

  testWidgets('a patient and a caregiver mark a dose and save a reminder', (
    tester,
  ) async {
    final engine = ReminderEngine();
    var marks = 0;
    final client = ClinicalClient(
      baseUrl: 'https://example.test',
      token: 'tok',
      httpClient: MockClient((request) async {
        if (request.url.path == '/api/v1/patient/prescriptions') {
          return http.Response(
            jsonEncode({
              'prescriptions': [
                {
                  'id': 4,
                  'medication_name': 'Aspirin',
                  'dosage': '100 mg',
                  'frequency': 'daily',
                  'duration_days': 7,
                  'instructions': 'after food',
                  'doctor_name': 'Ada',
                  'specialty': 'cardio',
                },
              ],
              'intakes': marks == 0
                  ? []
                  : [
                      {
                        'id': 1,
                        'prescription_id': 4,
                        'scheduled_time': '2026-12-05T08:00:00Z',
                        'status': 'taken',
                      },
                    ],
            }),
            200,
          );
        }
        marks += 1;
        return http.Response(
          jsonEncode({
            'intake': {
              'id': 1,
              'prescription_id': 4,
              'scheduled_time': '2026-12-05T08:00:00Z',
              'status': 'taken',
            },
          }),
          200,
        );
      }),
    );
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('en'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appLocales,
        home: PrescriptionListScreen(client: client, engine: engine),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Aspirin'), findsOneWidget);
    expect(find.textContaining('Not marked yet'), findsOneWidget);
    await tester.tap(find.text('Add reminder'));
    await tester.pumpAndSettle();
    expect(engine.items, hasLength(1));
    expect(engine.items.single.kind, 'MEDICATION');
    await tester.tap(find.byKey(const ValueKey('intake-4')));
    await tester.pumpAndSettle();
    expect(find.textContaining('Taken'), findsWidgets);

    final care = ClinicalClient(
      baseUrl: 'https://example.test',
      token: 'care',
      httpClient: MockClient((request) async {
        if (request.url.path == '/api/v1/caregiver/patients') {
          return http.Response(
            jsonEncode({
              'patients': [
                {
                  'id': 2,
                  'email': 'pat@gmail.com',
                  'display_name': 'Pat',
                  'role': 'patient',
                },
              ],
            }),
            200,
          );
        }
        if (request.url.path == '/api/v1/caregiver/prescriptions') {
          return http.Response(
            jsonEncode({
              'prescriptions': [
                {
                  'id': 4,
                  'medication_name': 'Aspirin',
                  'dosage': '100 mg',
                  'frequency': 'daily',
                  'duration_days': 7,
                  'doctor_name': 'Ada',
                  'specialty': 'cardio',
                },
              ],
              'intakes': [],
            }),
            200,
          );
        }
        return http.Response(
          jsonEncode({
            'intake': {
              'id': 2,
              'prescription_id': 4,
              'scheduled_time': '2026-12-05T09:00:00Z',
              'status': 'taken',
            },
          }),
          200,
        );
      }),
    );
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('fr'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appLocales,
        home: CaregiverCareScreen(client: care),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('caregiver-care')), findsOneWidget);
    expect(find.text('pat@gmail.com'), findsOneWidget);
    expect(find.text('Aspirin'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('care-intake-4')));
    await tester.pumpAndSettle();
    expect(find.text('Pris'), findsWidgets);
  });

  testWidgets('the second dose of a day can be saved, after a question', (
    tester,
  ) async {
    final doses = <Map<String, dynamic>>[];
    final asked = <Uri>[];
    var down = false;
    final client = ClinicalClient(
      baseUrl: 'https://example.test',
      token: 'tok',
      httpClient: MockClient((request) async {
        if (down) throw http.ClientException('offline');
        if (request.method == 'GET') {
          asked.add(request.url);
          return http.Response(
            jsonEncode({
              'prescriptions': [
                {
                  'id': 4,
                  'medication_name': 'Medicine C',
                  'dosage': '1 tablet',
                  'frequency': 'twice a day',
                  'duration_days': 7,
                },
              ],
              'intakes': doses,
            }),
            200,
          );
        }
        final body = jsonDecode(request.body) as Map<String, dynamic>;
        doses.add({
          'id': doses.length + 1,
          'prescription_id': 4,
          'scheduled_time': body['scheduled_time'],
          'status': 'taken',
        });
        return http.Response(jsonEncode({'intake': doses.last}), 200);
      }),
    );
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('en'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appLocales,
        home: PrescriptionListScreen(client: client),
      ),
    );
    await tester.pumpAndSettle();
    final since = DateTime.parse(asked.first.queryParameters['since']!);
    expect(DateTime.now().difference(since).inHours, 24);

    // The caregiver saves the morning dose while this list is open.
    doses.add({
      'id': 1,
      'prescription_id': 4,
      'scheduled_time': utcMinute(
        DateTime.now().subtract(const Duration(hours: 9)),
      ),
      'status': 'taken',
    });
    final mark = find.byKey(const ValueKey('intake-4'));
    await tester.tap(mark);
    await tester.pumpAndSettle();
    expect(find.textContaining('A dose is already recorded'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(doses, hasLength(1));
    expect(find.byKey(const ValueKey('intake-note')), findsNothing);
    expect(find.textContaining('Taken · '), findsOneWidget);

    await tester.tap(mark);
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('intake-again')));
    await tester.pumpAndSettle();
    expect(doses, hasLength(2));
    expect(find.byKey(const ValueKey('intake-note')), findsOneWidget);

    down = true;
    await tester.tap(mark);
    await tester.pumpAndSettle();
    expect(find.text('Network unavailable'), findsOneWidget);
  });
}
