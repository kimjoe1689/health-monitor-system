import 'package:flutter/widgets.dart';
import 'package:material_ui/material_ui.dart' show GlobalMaterialLocalizations;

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

/// Strings for code without a BuildContext (BLE session, ring parser,
/// device manager). The app updates it whenever the language changes.
AppLocalizations get appStrings => _current;

void useAppStrings(Locale locale) {
  _current = lookupAppLocalizations(locale);
}

/// `MaterialApp.builder` that keeps [appStrings] on the active language.
Widget localizedAppBuilder(BuildContext context, Widget? child) {
  useAppStrings(Localizations.localeOf(context));
  return child ?? const SizedBox.shrink();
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
