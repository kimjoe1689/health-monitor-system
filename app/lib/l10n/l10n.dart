import 'package:flutter/widgets.dart';
import 'package:intl/intl.dart' show DateFormat, NumberFormat;
import 'package:material_ui/material_ui.dart'
    show GlobalMaterialLocalizations, TextTheme, Theme;

import 'package:bylwapp/l10n/gen/app_localizations.dart';

export 'package:bylwapp/l10n/gen/app_localizations.dart';

/// The 13 supported languages in menu order. `zh` is Simplified Chinese.
const appLocales = <Locale>[
  Locale('zh'),
  Locale('zh', 'TW'),
  Locale('en'),
  Locale('es'),
  Locale('fr'),
  Locale('de'),
  Locale('ja'),
  Locale('ko'),
  Locale('pt'),
  Locale('ru'),
  Locale('ar'),
  Locale('hi'),
  Locale('fil'),
];

const fallbackLocale = Locale('en');

/// Use this instead of `AppLocalizations.localizationsDelegates`: the
/// generated list still names the flutter_localizations delegates, which do
/// not serve the material_ui and cupertino_ui widgets.
const appLocalizationsDelegates = <LocalizationsDelegate<dynamic>>[
  AppLocalizations.delegate,
  ...GlobalMaterialLocalizations.delegates,
];

/// Stored form of a locale, matching the admin console codes.
String localeCode(Locale locale) {
  if (locale.languageCode == 'zh') {
    return locale.countryCode == 'TW' ? 'zh-TW' : 'zh-CN';
  }
  return locale.languageCode;
}

/// Parses a stored code. Empty or unknown codes mean "follow the system".
Locale? localeFromCode(String code) {
  for (final locale in appLocales) {
    if (localeCode(locale) == code) return locale;
  }
  return null;
}

/// Picks the first supported language from the system preferences, the
/// same way the admin console reads Accept-Language.
Locale resolveAppLocale(List<Locale>? preferred) {
  for (final wanted in preferred ?? const <Locale>[]) {
    final match = _match(wanted);
    if (match != null) return match;
  }
  return fallbackLocale;
}

Locale? _match(Locale wanted) {
  final language = wanted.languageCode.toLowerCase();
  if (language == 'zh') {
    final script = wanted.scriptCode?.toLowerCase();
    final region = wanted.countryCode?.toUpperCase();
    final traditional =
        script == 'hant' || region == 'TW' || region == 'HK' || region == 'MO';
    return traditional ? const Locale('zh', 'TW') : const Locale('zh');
  }
  if (language == 'tl' || language == 'fil') return const Locale('fil');
  for (final locale in appLocales) {
    if (locale.languageCode == language) return locale;
  }
  return null;
}

bool isRtl(Locale locale) => locale.languageCode == 'ar';

extension AppL10nContext on BuildContext {
  AppLocalizations get l10n => AppLocalizations.of(this);
}

AppLocalizations _current = lookupAppLocalizations(fallbackLocale);
Locale _currentLocale = fallbackLocale;

/// Strings for code without a BuildContext (BLE session, ring parser,
/// device manager). The app updates it whenever the language changes.
AppLocalizations get appStrings => _current;

Locale get currentAppLocale => _currentLocale;

void useAppStrings(Locale locale) {
  _currentLocale = locale;
  _current = lookupAppLocalizations(locale);
}

String _intlLocaleTag(Locale locale) => locale.countryCode == null
    ? locale.languageCode
    : '${locale.languageCode}_${locale.countryCode}';

/// Formats a number with `intl` for the active locale (integers without
/// decimals, or with [decimalDigits]).
String formatIntlNumber(num value, {int? decimalDigits, Locale? locale}) {
  final tag = _intlLocaleTag(locale ?? _currentLocale);
  final effectiveDigits =
      decimalDigits ?? (value == value.roundToDouble() ? 0 : 1);
  try {
    return NumberFormat.decimalPatternDigits(
      locale: tag,
      decimalDigits: effectiveDigits,
    ).format(value);
  } catch (_) {
    return NumberFormat.decimalPatternDigits(
      locale: 'en',
      decimalDigits: effectiveDigits,
    ).format(value);
  }
}

/// Formats a wall-clock time (`HH:mm` or `HH:mm:ss`) via `intl`.
String formatIntlClock(DateTime time, {bool seconds = false, Locale? locale}) {
  final tag = _intlLocaleTag(locale ?? _currentLocale);
  try {
    return (seconds ? DateFormat.Hms(tag) : DateFormat.Hm(tag)).format(time);
  } catch (_) {
    return (seconds ? DateFormat.Hms() : DateFormat.Hm()).format(time);
  }
}

/// `MaterialApp.builder` that keeps [appStrings] on the active language and
/// adjusts Devanagari (`hi`) line-height so ascenders/matras never clip.
Widget localizedAppBuilder(BuildContext context, Widget? child) {
  final active = Localizations.localeOf(context);
  useAppStrings(active);
  final content = child ?? const SizedBox.shrink();
  if (active.languageCode == 'hi') {
    final theme = Theme.of(context);
    final t = theme.textTheme;
    return Theme(
      data: theme.copyWith(
        textTheme: TextTheme(
          displayLarge: t.displayLarge?.copyWith(height: 1.7),
          displayMedium: t.displayMedium?.copyWith(height: 1.7),
          displaySmall: t.displaySmall?.copyWith(height: 1.7),
          headlineLarge: t.headlineLarge?.copyWith(height: 1.7),
          headlineMedium: t.headlineMedium?.copyWith(height: 1.7),
          headlineSmall: t.headlineSmall?.copyWith(height: 1.7),
          titleLarge: t.titleLarge?.copyWith(height: 1.7),
          titleMedium: t.titleMedium?.copyWith(height: 1.7),
          titleSmall: t.titleSmall?.copyWith(height: 1.7),
          bodyLarge: t.bodyLarge?.copyWith(height: 1.7),
          bodyMedium: t.bodyMedium?.copyWith(height: 1.7),
          bodySmall: t.bodySmall?.copyWith(height: 1.7),
          labelLarge: t.labelLarge?.copyWith(height: 1.7),
          labelMedium: t.labelMedium?.copyWith(height: 1.7),
          labelSmall: t.labelSmall?.copyWith(height: 1.7),
        ),
      ),
      child: content,
    );
  }
  return content;
}

/// The language chosen in settings. Null follows the system.
class LocaleController extends ValueNotifier<Locale?> {
  LocaleController([super.value]);
}

/// Exposes the [LocaleController] to the settings page.
class LocaleScope extends InheritedNotifier<LocaleController> {
  const LocaleScope({
    super.key,
    required LocaleController controller,
    required super.child,
  }) : super(notifier: controller);

  static LocaleController? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<LocaleScope>()?.notifier;
}
