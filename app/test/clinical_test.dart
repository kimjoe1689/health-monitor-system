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
  test('license files reject the wrong type and files over 2MB', () {
    expect(
      licenseProblem(
        const LicenseFile(name: 'a.txt', mime: 'text/plain', bytes: [1]),
      ),
      'mime',
    );
    expect(
      licenseProblem(
        LicenseFile(
          name: 'a.png',
          mime: 'image/png',
          bytes: List.filled(licenseByteLimit + 1, 1),
        ),
      ),
      'size',
    );
    expect(
      licenseProblem(
        const LicenseFile(name: 'a.png', mime: 'image/png', bytes: [1, 2]),
      ),
      isNull,
    );
  });

  test('a prescription becomes a medication reminder', () {
    final engine = ReminderEngine();
    final draft = medicationReminder(
      engine,
      const RxItem(
        id: 7,
        medication: 'Aspirin',
        dosage: '100 mg',
        frequency: 'daily',
        days: 7,
        instructions: '',
        doctorName: 'Ada',
        specialty: 'cardio',
      ),
    );
    expect(draft.kind, 'MEDICATION');
    expect(draft.scheduleId, 'rx-7');
    expect(engine.items, hasLength(1));
  });

  testWidgets('a patient can select an approved doctor', (tester) async {
    final client = ClinicalClient(
      baseUrl: 'https://example.test',
      token: 'tok',
      httpClient: MockClient((request) async {
        if (request.url.path == '/api/v1/doctors') {
          return http.Response(
            jsonEncode({
              'doctors': [
                {
                  'user_id': 4,
                  'display_name': 'Dr Ada',
                  'specialty': 'cardiology',
                  'hospital': 'City',
                  'years_experience': 12,
                  'bio': 'Heart',
                  'verification_status': 'approved',
                },
              ],
            }),
            200,
          );
        }
        if (request.url.path == '/api/v1/patient/doctor') {
          return http.Response(jsonEncode({'doctor': null}), 200);
        }
        expect(request.url.path, '/api/v1/patient/select-doctor');
        return http.Response(
          jsonEncode({
            'doctor': {
              'user_id': 4,
              'display_name': 'Dr Ada',
              'specialty': 'cardiology',
              'hospital': 'City',
              'years_experience': 12,
              'bio': 'Heart',
              'verification_status': 'approved',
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
        home: DoctorDirectoryScreen(client: client),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Dr Ada'), findsOneWidget);
    await tester.tap(find.text('Select'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Dr Ada'), findsWidgets);
  });

  testWidgets(
    'prescribing stays disabled until approval and an Arabic email stays LTR',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          locale: const Locale('ar'),
          localizationsDelegates: appLocalizationsDelegates,
          supportedLocales: appLocales,
          home: DoctorRxScreen(
            client: ClinicalClient(
              baseUrl: 'https://example.test',
              token: 'tok',
            ),
            approved: false,
            patientId: 1,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('rx-locked')), findsOneWidget);
      expect(
        tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
        isNull,
      );
      expect(
        Directionality.of(tester.element(find.byType(Scaffold))),
        TextDirection.rtl,
      );

      var sent = false;
      await tester.pumpWidget(
        MaterialApp(
          locale: const Locale('en'),
          localizationsDelegates: appLocalizationsDelegates,
          supportedLocales: appLocales,
          home: DoctorRxScreen(
            approved: true,
            patientId: 9,
            client: ClinicalClient(
              baseUrl: 'https://example.test',
              token: 'tok',
              httpClient: MockClient((request) async {
                sent = true;
                expect(jsonDecode(request.body)['medication_name'], 'Aspirin');
                return http.Response(
                  jsonEncode({
                    'prescription': {'id': 1},
                  }),
                  201,
                );
              }),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).at(0), 'Aspirin');
      await tester.enterText(find.byType(TextField).at(1), '100 mg');
      await tester.enterText(find.byType(TextField).at(2), 'daily');
      await tester.tap(find.widgetWithText(FilledButton, 'Prescribe'));
      await tester.pumpAndSettle();
      expect(sent, isTrue);
    },
  );

  testWidgets('uploading a license shows the pending status', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('en'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appLocales,
        home: DoctorCredentialScreen(
          pickFile: () async => const LicenseFile(
            name: 'lic.png',
            mime: 'image/png',
            bytes: [1, 2, 3],
          ),
          client: ClinicalClient(
            baseUrl: 'https://example.test',
            token: 'tok',
            httpClient: MockClient((request) async {
              if (request.method == 'GET') {
                return http.Response(
                  jsonEncode({
                    'profile': {
                      'user_id': 3,
                      'verification_status': 'unverified',
                      'display_name': 'Ada',
                    },
                  }),
                  200,
                );
              }
              return http.Response(
                jsonEncode({
                  'profile': {
                    'user_id': 3,
                    'verification_status': 'pending',
                    'display_name': 'Ada',
                  },
                }),
                200,
              );
            }),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('unverified'), findsOneWidget);
    await tester.enterText(
      find.byKey(const ValueKey('license-number')),
      'LIC-1',
    );
    await tester.tap(find.text('Upload license'));
    await tester.pumpAndSettle();
    expect(find.textContaining('pending'), findsOneWidget);
  });
}
