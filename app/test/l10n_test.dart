import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/app.dart';
import 'package:bylwapp/ble/ble_client.dart';
import 'package:bylwapp/data/memory_health_repository.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/models/health_record.dart';
import 'package:bylwapp/settings/settings_store.dart';
import 'package:bylwapp/usability/sus.dart';

Map<String, dynamic> _readArb(String name) =>
    jsonDecode(File('lib/l10n/$name').readAsStringSync())
        as Map<String, dynamic>;

Map<String, String> _messages(Map<String, dynamic> arb) => {
  for (final entry in arb.entries)
    if (!entry.key.startsWith('@')) entry.key: entry.value as String,
};

Set<String> _placeholders(String message) =>
    RegExp(r'\{(\w+)(?:\s*,\s*plural\b|\})')
        .allMatches(message)
        .map((m) => m.group(1)!)
        .toSet();

String _arbName(Locale locale) => locale.countryCode == null
    ? 'app_${locale.languageCode}.arb'
    : 'app_${locale.languageCode}_${locale.countryCode}.arb';

void main() {
  tearDown(() => useAppStrings(fallbackLocale));

  group('ARB files', () {
    final template = _readArb('app_en.arb');
    final keys = _messages(template).keys.toSet();
    final arbFiles = Directory('lib/l10n')
        .listSync()
        .whereType<File>()
        .map((f) => f.uri.pathSegments.last)
        .where((name) => name.endsWith('.arb'))
        .toSet();

    test('there is exactly one ARB per supported locale', () {
      expect(appLocales, hasLength(13));
      expect(arbFiles, {for (final l in appLocales) _arbName(l)});
    });

    test('template declares metadata for every placeholder', () {
      for (final entry in _messages(template).entries) {
        final used = _placeholders(entry.value);
        if (used.isEmpty) continue;
        final meta = template['@${entry.key}'] as Map<String, dynamic>?;
        final declared = (meta?['placeholders'] as Map<String, dynamic>?)?.keys
            .toSet();
        expect(declared, used, reason: entry.key);
      }
    });

    for (final locale in appLocales) {
      final name = _arbName(locale);
      test('$name matches the template keys and placeholders', () {
        final arb = _readArb(name);
        final messages = _messages(arb);
        expect(arb['@@locale'], name.substring(4, name.length - 4));
        expect(
          messages.keys.toSet().difference(keys),
          isEmpty,
          reason: 'extra keys',
        );
        expect(
          keys.difference(messages.keys.toSet()),
          isEmpty,
          reason: 'missing keys',
        );
        for (final key in keys) {
          final value = messages[key]!;
          expect(value.trim(), isNotEmpty, reason: '$name $key is empty');
          expect(
            _placeholders(value),
            _placeholders(_messages(template)[key]!),
            reason: '$name $key placeholders',
          );
        }
      });
    }

    test('every language names itself differently', () {
      final names = {
        for (final l in appLocales) lookupAppLocalizations(l).languageName,
      };
      expect(names, hasLength(appLocales.length));
    });

    // The wording is part of the instrument (Brooke, 1996). A changed item is a
    // different questionnaire, and its score cannot be compared.
    test('the English SUS items are the ten standard statements', () async {
      final en = await AppLocalizations.delegate.load(const Locale('en'));
      expect(susPrompts(en), const [
        'I think that I would like to use this system frequently.',
        'I found the system unnecessarily complex.',
        'I thought the system was easy to use.',
        'I think that I would need the support of a technical person to be able to use this system.',
        'I found the various functions in this system were well integrated.',
        'I thought there was too much inconsistency in this system.',
        'I would imagine that most people would learn to use this system very quickly.',
        'I found the system very cumbersome to use.',
        'I felt very confident using the system.',
        'I needed to learn a lot of things before I could get going with this system.',
      ]);
    });

    test('SUS keeps ten prompts in every language', () {
      for (final l in appLocales) {
        final prompts = susPrompts(lookupAppLocalizations(l));
        expect(prompts, hasLength(10));
        expect(prompts.toSet(), hasLength(10), reason: '$l');
      }
    });

    test('French punctuation uses non-breaking space U+00A0', () {
      final fr = _messages(_readArb('app_fr.arb'));
      final bad = RegExp(r' [?!;:]');
      for (final entry in fr.entries) {
        expect(
          bad.hasMatch(entry.value),
          isFalse,
          reason: 'fr ${entry.key}: ${entry.value}',
        );
      }
    });

    test('ICU plural rules handle English, Russian, Arabic, and Chinese', () {
      final en = lookupAppLocalizations(const Locale('en'));
      expect(en.scanSyncParsed(1), contains('1 record'));
      expect(en.scanSyncParsed(2), contains('2 records'));

      final ru = lookupAppLocalizations(const Locale('ru'));
      expect(ru.scanSyncParsed(1), contains('запись'));
      expect(ru.scanSyncParsed(2), contains('записи'));
      expect(ru.scanSyncParsed(5), contains('записей'));
      expect(ru.scanSyncParsed(21), contains('запись'));

      final ar = lookupAppLocalizations(const Locale('ar'));
      expect(ar.scanSyncParsed(0), isNot(equals(ar.scanSyncParsed(1))));
      expect(ar.scanSyncParsed(1), isNot(equals(ar.scanSyncParsed(2))));
      expect(ar.scanSyncParsed(2), isNot(equals(ar.scanSyncParsed(3))));
      expect(ar.scanSyncParsed(3), isNot(equals(ar.scanSyncParsed(11))));

      final zh = lookupAppLocalizations(const Locale('zh'));
      expect(zh.scanSyncParsed(3), '同步解析到 3 条记录');
    });

    test('ring packet and gesture rows use localized summaries', () {
      final when = DateTime.utc(2026, 11, 27, 6, 20, 5);
      useAppStrings(const Locale('zh'));
      expect(measurementLabel('gesture'), '手势');
      expect(measurementLabel('raw_event'), '戒指报文');
      expect(
        summarize(
          HealthMeasurement(
            type: 'gesture',
            unit: 'event',
            recordedAt: when,
            values: {'hex': '02 02'},
          ),
        ),
        '手势 · \u206602 02\u2069',
      );
      expect(
        summarize(
          HealthMeasurement(
            type: 'raw_event',
            unit: 'hex',
            recordedAt: when,
            values: {'label': '未知 0x73', 'hex': '73 01'},
          ),
        ),
        '未知 0x73 · \u206673 01\u2069',
      );
      expect(
        summarize(
          HealthMeasurement(
            type: 'raw_event',
            unit: 'hex',
            recordedAt: when,
            values: {'hex': '73 01'},
          ),
        ),
        '\u206673 01\u2069',
      );

      useAppStrings(const Locale('en'));
      expect(measurementLabel('gesture'), 'Gesture');
      expect(
        summarize(
          HealthMeasurement(
            type: 'gesture',
            unit: 'event',
            recordedAt: when,
            values: const {},
          ),
        ),
        'Gesture',
      );
    });

    test('intl number and clock formatters work for all 13 locales', () {
      final sample = DateTime(2026, 11, 27, 14, 20, 5);
      for (final locale in appLocales) {
        expect(
          formatIntlNumber(6.1, decimalDigits: 1, locale: locale),
          isNotEmpty,
        );
        expect(formatIntlClock(sample, locale: locale), isNotEmpty);
        expect(
          formatIntlClock(sample, seconds: true, locale: locale),
          isNotEmpty,
        );
      }
    });

    test('directional navigation icon mirrors in RTL', () {
      expect(Icons.chevron_right.matchTextDirection, isTrue);
    });
  });

  group('locale resolution', () {
    test('system preferences pick the first supported language', () {
      expect(resolveAppLocale(null), fallbackLocale);
      expect(resolveAppLocale(const []), fallbackLocale);
      expect(
        resolveAppLocale(const [Locale('it'), Locale('de')]),
        const Locale('de'),
      );
      expect(resolveAppLocale(const [Locale('it')]), fallbackLocale);
      expect(resolveAppLocale(const [Locale('pt', 'BR')]), const Locale('pt'));
      expect(resolveAppLocale(const [Locale('zh', 'CN')]), const Locale('zh'));
      expect(
        resolveAppLocale(const [Locale('zh', 'HK')]),
        const Locale('zh', 'TW'),
      );
      expect(
        resolveAppLocale(const [
          Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hant'),
        ]),
        const Locale('zh', 'TW'),
      );
      expect(resolveAppLocale(const [Locale('tl')]), const Locale('fil'));
      expect(resolveAppLocale(const [Locale('ar', 'EG')]), const Locale('ar'));
    });

    test('stored codes round-trip and unknown codes follow the system', () {
      for (final locale in appLocales) {
        expect(localeFromCode(localeCode(locale)), locale);
      }
      expect(localeCode(const Locale('zh')), 'zh-CN');
      expect(localeCode(const Locale('zh', 'TW')), 'zh-TW');
      expect(localeFromCode(''), isNull);
      expect(localeFromCode('xx'), isNull);
    });

    test('every app delegate supports every app locale', () {
      for (final delegate in appLocalizationsDelegates) {
        for (final locale in appLocales) {
          expect(
            delegate.isSupported(locale),
            isTrue,
            reason: '$delegate $locale',
          );
        }
      }
    });

    test('only Arabic is right-to-left', () {
      for (final locale in appLocales) {
        expect(isRtl(locale), locale.languageCode == 'ar', reason: '$locale');
      }
    });
  });

  testWidgets('settings switches the language live and persists it', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(412, 1000));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final settings = MemorySettingsStore();
    final zh = lookupAppLocalizations(const Locale('zh'));
    final en = lookupAppLocalizations(const Locale('en'));
    final ar = lookupAppLocalizations(const Locale('ar'));
    final controller = LocaleController(const Locale('zh'));
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      BylwApp(
        repository: MemoryHealthRepository(),
        settings: settings,
        ble: FakeBleClient(),
        prefs: CollectorPrefs(),
        locale: controller,
      ),
    );
    await tester.pumpAndSettle();
    expect(appStrings.navHome, zh.navHome);

    Future<void> pick(String languageName) async {
      await tester.tap(find.byKey(const ValueKey('language-picker')));
      await tester.pumpAndSettle();
      await tester.tap(find.text(languageName).last);
      await tester.pumpAndSettle();
    }

    await tester.tap(
      find.descendant(
        of: find.byType(NavigationBar),
        matching: find.text(zh.navMe),
      ),
    );
    await tester.pumpAndSettle();

    await pick(en.languageName);
    expect(controller.value, const Locale('en'));
    expect(await settings.getLocaleCode(), 'en');
    expect(find.text(en.settingsServerUrl), findsOneWidget);
    expect(find.text(zh.settingsServerUrl), findsNothing);
    expect(find.text(en.navHome), findsWidgets);
    expect(appStrings.navHome, en.navHome);
    expect(
      Directionality.of(tester.element(find.byType(NavigationBar))),
      TextDirection.ltr,
    );

    await pick(ar.languageName);
    expect(await settings.getLocaleCode(), 'ar');
    expect(find.text(ar.settingsServerUrl), findsOneWidget);
    expect(appStrings.navHome, ar.navHome);
    expect(
      Directionality.of(tester.element(find.byType(NavigationBar))),
      TextDirection.rtl,
    );

    await pick(ar.settingsLanguageSystem);
    expect(controller.value, isNull);
    expect(await settings.getLocaleCode(), '');
  });

  testWidgets('a stored language is applied on start', (tester) async {
    await tester.binding.setSurfaceSize(const Size(412, 1000));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final settings = MemorySettingsStore();
    await settings.setLocaleCode('zh-TW');
    final controller = LocaleController(
      localeFromCode(await settings.getLocaleCode()),
    );
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      BylwApp(
        repository: MemoryHealthRepository(),
        settings: settings,
        ble: FakeBleClient(),
        locale: controller,
      ),
    );
    await tester.pumpAndSettle();

    final tw = lookupAppLocalizations(const Locale('zh', 'TW'));
    expect(find.text(tw.navHome), findsWidgets);
    expect(appStrings.navDevices, tw.navDevices);
  });

  testWidgets('Hindi applies >= 1.6 line-height for Devanagari script', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(412, 1000));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final controller = LocaleController(const Locale('hi'));
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      BylwApp(
        repository: MemoryHealthRepository(),
        settings: MemorySettingsStore(),
        ble: FakeBleClient(),
        locale: controller,
      ),
    );
    await tester.pumpAndSettle();

    final theme = Theme.of(tester.element(find.byType(NavigationBar)));
    expect(theme.textTheme.bodyMedium?.height, greaterThanOrEqualTo(1.6));
  });
}
