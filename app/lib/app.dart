import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/api/server_client.dart';
import 'package:bylwapp/ble/ble_client.dart';
import 'package:bylwapp/ble/ring/ring_trace.dart';
import 'package:bylwapp/ble/device_manager.dart';
import 'package:bylwapp/data/health_repository.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/screens/study_screens.dart';
import 'package:bylwapp/settings/settings_store.dart';
import 'package:bylwapp/ui/app_shell.dart';
import 'package:bylwapp/ui/app_theme.dart';

class BylwApp extends StatefulWidget {
  const BylwApp({
    super.key,
    required this.repository,
    required this.settings,
    required this.ble,
    this.clientFactory,
    this.study,
    this.prefs,
    this.devices,
    this.autoRegister = false,
    this.traces,
    this.locale,
  });

  final HealthRepository repository;
  final SettingsStore settings;
  final BleClient ble;
  final ServerClient Function(String baseUrl)? clientFactory;
  final StudyBundle? study;
  final CollectorPrefs? prefs;
  final BleDeviceManager? devices;

  /// Production turns this on. Tests leave it off so they do not call the network.
  final bool autoRegister;
  final RingTraceStore? traces;

  /// The language picked in settings. Null follows the system.
  final LocaleController? locale;

  @override
  State<BylwApp> createState() => _BylwAppState();
}

class _BylwAppState extends State<BylwApp> {
  late final LocaleController _locale = widget.locale ?? LocaleController();

  @override
  void dispose() {
    if (widget.locale == null) _locale.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final elder = widget.prefs?.elderMode ?? false;
    return LocaleScope(
      controller: _locale,
      child: ValueListenableBuilder<Locale?>(
        valueListenable: _locale,
        builder: (context, chosen, _) => MaterialApp(
          onGenerateTitle: (context) => context.l10n.appTitle,
          theme: buildBylwTheme(brightness: Brightness.light, elder: elder),
          darkTheme: buildBylwTheme(brightness: Brightness.dark, elder: elder),
          locale: chosen,
          supportedLocales: appLocales,
          localizationsDelegates: appLocalizationsDelegates,
          localeListResolutionCallback: (preferred, _) =>
              resolveAppLocale(preferred),
          builder: localizedAppBuilder,
          home: AppShell(
            repository: widget.repository,
            settings: widget.settings,
            ble: widget.ble,
            clientFactory: widget.clientFactory,
            study: widget.study,
            prefs: widget.prefs,
            devices: widget.devices,
            autoRegister: widget.autoRegister,
            traces: widget.traces,
          ),
        ),
      ),
    );
  }
}
