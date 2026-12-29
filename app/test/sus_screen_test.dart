import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'package:bylwapp/journal/journal_store.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/reminders/reminder_engine.dart';
import 'package:bylwapp/screens/study_screens.dart';
import 'package:bylwapp/settings/settings_store.dart';

void main() {
  late Directory temp;
  late JournalStore journal;

  setUp(() async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    temp = await Directory.systemTemp.createTemp('bylw-sus-');
    journal = await JournalStore.openPath(p.join(temp.path, 's.db'));
  });

  tearDown(() async {
    await journal.close();
    await temp.delete(recursive: true);
  });

  testWidgets('SUS has five labeled choices and none is chosen', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('en'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appLocales,
        home: SusScreen(
          study: StudyBundle(
            journal: journal,
            prefs: CollectorPrefs(),
            engine: ReminderEngine(),
            sessionId: 'test',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final next = find.byType(FilledButton);
    bool enabled() => tester.widget<FilledButton>(next).onPressed != null;

    expect(find.byType(Slider), findsNothing);
    for (var i = 1; i <= 5; i++) {
      expect(find.byKey(ValueKey('sus-$i')), findsOneWidget);
    }
    final low = tester.getCenter(find.text('Strongly disagree')).dx;
    expect(low, lessThan(tester.getCenter(find.text('Strongly agree')).dx));

    const answers = [4, 2, 5, 1, 4, 2, 5, 1, 4, 2];
    for (var i = 0; i < 10; i++) {
      expect(find.text('SUS ${i + 1}/10'), findsOneWidget);
      expect(enabled(), isFalse, reason: 'statement ${i + 1} is unanswered');
      // A swipe must not skip it either.
      await tester.drag(find.byType(PageView), const Offset(-500, 0));
      await tester.pumpAndSettle();
      expect(find.text('SUS ${i + 1}/10'), findsOneWidget);
      await tester.tap(find.byKey(ValueKey('sus-${answers[i]}')));
      await tester.pumpAndSettle();
      expect(enabled(), isTrue);
      if (i < 9) {
        await tester.tap(next);
        await tester.pumpAndSettle();
      }
    }
    await tester.runAsync(() async {
      // Two quick taps must store one record.
      await tester.tap(next);
      await tester.tap(next);
      await Future<void>.delayed(const Duration(milliseconds: 300));
    });
    await tester.pump();
    final saved = await tester.runAsync(() => journal.all());
    // The stored format is the same as before.
    expect(saved!.single.event.values, {
      for (var i = 0; i < 10; i++) 'q${i + 1}': answers[i],
      'match_key': 'sus',
    });
    expect(find.text('Saved, score 85.0'), findsOneWidget);
    expect(enabled(), isFalse);
  });
}
