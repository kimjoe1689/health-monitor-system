import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path/path.dart' as p;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'package:bylwapp/account/account_client.dart';
import 'package:bylwapp/account/account_store.dart';
import 'package:bylwapp/app.dart';
import 'package:bylwapp/ble/ble_client.dart';
import 'package:bylwapp/ble/device_manager.dart';
import 'package:bylwapp/clinical/clinical.dart';
import 'package:bylwapp/data/memory_health_repository.dart';
import 'package:bylwapp/journal/journal_store.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/models/health_record.dart';
import 'package:bylwapp/reminders/reminder_engine.dart';
import 'package:bylwapp/screens/account_screen.dart';
import 'package:bylwapp/screens/clinical_screens.dart';
import 'package:bylwapp/screens/study_screens.dart';
import 'package:bylwapp/settings/settings_store.dart';
import 'package:bylwapp/ui/app_theme.dart';

/// Pictures of the real healthApp screens for the thesis, drawn by the Flutter
/// engine on a computer. They are not photos of a phone. Synthetic data.
///   APP_SHOTS=folder APP_SHOTS_FONTS=flutter/bin/cache/artifacts/material_fonts flutter test test/screens_test.dart
/// The folder must hold metrics.json from worker/e2e/console-shots.ts, which is
/// the answer of a local server.
void main() {
  final folder = Platform.environment['APP_SHOTS'] ?? '';
  final fonts = Platform.environment['APP_SHOTS_FONTS'] ?? '';
  const size = Size(390, 844);
  final root = GlobalKey();
  late JournalStore journal;
  late Directory temp;

  Future<ByteData> font(String name) async =>
      ByteData.sublistView(await File(p.join(fonts, name)).readAsBytes());

  setUpAll(() async {
    if (folder.isEmpty) return;
    final roboto = FontLoader('Roboto')
      ..addFont(font('roboto-regular.ttf'))
      ..addFont(font('roboto-medium.ttf'))
      ..addFont(font('roboto-bold.ttf'));
    await roboto.load();
    await (FontLoader(
      'MaterialIcons',
    )..addFont(font('materialicons-regular.otf'))).load();
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    temp = await Directory.systemTemp.createTemp('bylw-shots-');
    journal = await JournalStore.openPath(p.join(temp.path, 's.db'));
  });

  tearDownAll(() async {
    if (folder.isEmpty) return;
    await journal.close();
    await temp.delete(recursive: true);
  });

  Future<void> show(WidgetTester tester, Widget app) async {
    tester.view.physicalSize = size * 3;
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(RepaintBoundary(key: root, child: app));
    await tester.pumpAndSettle();
  }

  Future<void> shot(WidgetTester tester, String name) async {
    await tester.runAsync(() async {
      final box =
          root.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      final image = await box.toImage(pixelRatio: 3);
      final png = await image.toByteData(format: ui.ImageByteFormat.png);
      await File(p.join(folder, 'APP-$name.png'))
          .writeAsBytes(png!.buffer.asUint8List());
    });
  }

  Widget page(Widget home) => MaterialApp(
    debugShowCheckedModeBanner: false,
    theme: buildBylwTheme(brightness: Brightness.light, elder: false),
    locale: const Locale('en'),
    localizationsDelegates: appLocalizationsDelegates,
    supportedLocales: appLocales,
    home: home,
  );

  testWidgets('screens', (tester) async {
    SharedPreferences.setMockInitialValues({});
    WidgetsApp.debugAllowBannerOverride = false;
    // Tests draw a black line in place of a shadow. The phone does not.
    debugDisableShadows = false;
    final client = ClinicalClient(
      baseUrl: 'https://example.test',
      token: 'synthetic',
      httpClient: MockClient(
        (request) async => http.Response.bytes(
          request.url.path.endsWith('/metrics')
              ? File(p.join(folder, 'metrics.json')).readAsBytesSync()
              : utf8.encode('{}'),
          200,
          headers: const {'content-type': 'application/json; charset=utf-8'},
        ),
      ),
    );
    await show(
      tester,
      page(
        PatientMetricsScreen(
          client: client,
          patientId: 2,
          patientLabel: 'Demo Patient A',
          approved: true,
        ),
      ),
    );
    await shot(tester, '01-patient-readings-with-status');
    await tester.scrollUntilVisible(find.text('History'), 300);
    await tester.drag(find.byType(ListView), const Offset(0, -150));
    await tester.pumpAndSettle();
    await shot(tester, '02-reading-history-with-status');
    await tester.tap(find.byKey(const ValueKey('metrics-prescribe')));
    await tester.pumpAndSettle();
    await shot(tester, '03-doctor-prescription');

    final engine = ReminderEngine()
      ..schedule(
        scheduleId: 'demo-medicine-a',
        kind: 'MEDICATION',
        due: DateTime.now().add(const Duration(hours: 2)),
      )
      ..schedule(
        scheduleId: 'demo-water',
        kind: 'HYDRATION',
        due: DateTime.now().subtract(const Duration(minutes: 1)),
      );
    final prefs = CollectorPrefs();
    final study = StudyBundle(
      journal: journal,
      prefs: prefs,
      engine: engine,
      sessionId: 'demo',
    );
    final devices = BleDeviceManager()
      ..applyLink(
        const BleLink(
          phase: BleLinkPhase.connected,
          address: '00:00:00:00:00:02',
          name: 'H303',
          driverId: 'heart_rate',
        ),
      )
      ..addReading(
        'heart_rate',
        '00:00:00:00:00:02',
        HealthMeasurement(
          type: 'heart_rate',
          unit: 'bpm',
          recordedAt: DateTime.now().toUtc(),
          values: const {'bpm': 72, 'sensor_contact': 'detected'},
        ),
      );
    await show(
      tester,
      BylwApp(
        key: UniqueKey(),
        repository: MemoryHealthRepository(),
        settings: MemorySettingsStore(),
        ble: FakeBleClient(),
        prefs: prefs,
        devices: devices,
        study: study,
        locale: LocaleController(const Locale('en')),
      ),
    );
    await shot(tester, '04-home');
    final bar = find.byType(NavigationBar);
    for (final (index, name) in const [
      (1, '05-devices'),
      (2, '06-reminders'),
      (3, '07-research'),
    ]) {
      await tester.tap(
        find
            .descendant(of: bar, matching: find.byType(NavigationDestination))
            .at(index),
      );
      await tester.pumpAndSettle();
      await shot(tester, name);
    }
    await tester.tap(find.text('SUS questionnaire'));
    await tester.pumpAndSettle();
    await shot(tester, '08-sus-questionnaire');
    await show(
      tester,
      page(
        AccountScreen(
          key: UniqueKey(),
          store: MemoryAccountStore(),
          links: const Stream.empty(),
          client: AccountClient(
            baseUrl: 'https://example.test',
            httpClient: MockClient(
              (request) async => http.Response(
                jsonEncode({
                  'enabled': true,
                  'google_web_client_id': 'demo',
                  'google_start_path': '/google/start',
                }),
                200,
              ),
            ),
          ),
        ),
      ),
    );
    await shot(tester, '09-new-account');
    await tester.tap(find.text('Sign in').first);
    await tester.pumpAndSettle();
    await shot(tester, '10-sign-in');
    await tester.pumpWidget(const SizedBox());
    debugDisableShadows = true;
    WidgetsApp.debugAllowBannerOverride = true;
  }, skip: folder.isEmpty);
}
