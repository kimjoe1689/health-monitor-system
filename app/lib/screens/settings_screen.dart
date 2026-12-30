import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/account/account_client.dart';
import 'package:bylwapp/account/account_store.dart';
import 'package:bylwapp/api/server_client.dart';
import 'package:bylwapp/clinical/clinical.dart';
import 'package:bylwapp/l10n/errors.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/screens/account_screen.dart';
import 'package:bylwapp/screens/clinical_screens.dart';
import 'package:bylwapp/settings/settings_store.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({
    super.key,
    required this.settings,
    this.clientFactory,
    this.prefs,
    this.embedded = false,
    this.onOpenDebug,
    this.onChanged,
    this.accountStore,
  });

  final SettingsStore settings;
  final ServerClient Function(String baseUrl)? clientFactory;
  final CollectorPrefs? prefs;
  final bool embedded;
  final VoidCallback? onOpenDebug;
  final VoidCallback? onChanged;
  final AccountStore? accountStore;

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  final _controller = TextEditingController();
  bool _ready = false;
  bool _busy = false;
  bool _autoReconnect = true;
  AccountSession? _account;

  @override
  void initState() {
    super.initState();
    widget.settings.getAutoReconnect().then((value) {
      if (mounted) setState(() => _autoReconnect = value);
    });
    widget.accountStore?.read().then((session) {
      if (mounted) setState(() => _account = session);
    });
    widget.settings.getServerBaseUrl().then((url) {
      if (!mounted) {
        return;
      }
      _controller.text = url;
      setState(() => _ready = true);
    });
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final l = context.l10n;
    final url = _controller.text.trim();
    if (!isHttpUrl(url)) {
      _message(l.settingsUrlInvalid);
      return;
    }
    await widget.settings.setServerBaseUrl(url);
    _message(l.settingsSaved);
  }

  Future<void> _check() async {
    final l = context.l10n;
    final url = _controller.text.trim();
    if (!isHttpUrl(url)) {
      _message(l.settingsUrlInvalid);
      return;
    }
    setState(() => _busy = true);
    try {
      final client =
          (widget.clientFactory ?? (value) => ServerClient(baseUrl: value))(
            url,
          );
      await client.checkHealth();
      _message(l.settingsServerReachable);
    } catch (error) {
      _message(l.connectFailed(describeError(l, error)));
    } finally {
      if (mounted) {
        setState(() => _busy = false);
      }
    }
  }

  Future<void> _setLanguage(String code) async {
    LocaleScope.maybeOf(context)?.value = localeFromCode(code);
    await widget.settings.setLocaleCode(code);
  }

  void _message(String text) {
    if (!mounted) {
      return;
    }
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final body = ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(l.navMe, style: Theme.of(context).textTheme.headlineSmall),
        const SizedBox(height: 8),
        if (widget.accountStore != null) ...[
          if (_account != null)
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Directionality(
                textDirection: TextDirection.ltr,
                child: Text(_account!.email),
              ),
              subtitle: Text(
                l.accountSignedIn(
                  _account!.email,
                  _roleLabel(l, _account!.role),
                ),
              ),
              trailing: TextButton(
                onPressed: () async {
                  final token = _account!.token;
                  final url = _controller.text.trim().isEmpty
                      ? defaultServerBaseUrl
                      : _controller.text.trim();
                  unawaited(AccountClient(baseUrl: url).logout(token));
                  await widget.accountStore!.clear();
                  if (mounted) setState(() => _account = null);
                },
                child: Text(l.accountSignOut),
              ),
            ),
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: FilledButton.tonal(
              onPressed: () async {
                final url = _controller.text.trim().isEmpty
                    ? defaultServerBaseUrl
                    : _controller.text.trim();
                await Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (context) => AccountScreen(
                      client: AccountClient(baseUrl: url),
                      store: widget.accountStore!,
                      onChanged: widget.onChanged,
                    ),
                  ),
                );
                final session = await widget.accountStore!.read();
                if (mounted) setState(() => _account = session);
              },
              child: Text(l.accountOpen),
            ),
          ),
          if (_account != null && _account!.hasRole('patient')) ...[
            TextButton(
              onPressed: () =>
                  _openClinical(DoctorDirectoryScreen(client: _clinical())),
              child: Text(l.clinicalChooseDoctor),
            ),
            TextButton(
              onPressed: () => _openClinical(
                PrescriptionListScreen(client: _clinical(), engine: null),
              ),
              child: Text(l.clinicalMyRx),
            ),
            TextButton(
              onPressed: () =>
                  _openClinical(CaregiversScreen(client: _clinical())),
              child: Text(l.caregiversTitle),
            ),
          ],
          if (_account != null && _account!.hasRole('caregiver')) ...[
            TextButton(
              onPressed: () =>
                  _openClinical(CaregiverCareScreen(client: _clinical())),
              child: Text(l.careTitle),
            ),
          ],
          if (_account != null && _account!.hasRole('doctor')) ...[
            TextButton(
              onPressed: () =>
                  _openClinical(DoctorCredentialScreen(client: _clinical())),
              child: Text(l.clinicalCredentials),
            ),
            TextButton(
              onPressed: () =>
                  _openClinical(DoctorPatientsScreen(client: _clinical())),
              child: Text(l.clinicalPrescribe),
            ),
          ],
          const SizedBox(height: 16),
        ],
        _LanguagePicker(onChanged: _setLanguage),
        const SizedBox(height: 16),
        Text(l.settingsServerUrl),
        const SizedBox(height: 8),
        TextField(
          controller: _controller,
          enabled: _ready && !_busy,
          textDirection: TextDirection.ltr,
          decoration: const InputDecoration(
            border: OutlineInputBorder(),
            hintText: defaultServerBaseUrl,
          ),
          keyboardType: TextInputType.url,
        ),
        const SizedBox(height: 8),
        Text(l.settingsUrlHint),
        const SizedBox(height: 16),
        if (widget.prefs != null) ...[
          SwitchListTile(
            title: Text(l.settingsElderMode),
            value: widget.prefs!.elderMode,
            onChanged: (value) {
              setState(() => widget.prefs!.elderMode = value);
              widget.onChanged?.call();
            },
          ),
          SwitchListTile(
            title: Text(l.settingsDemo),
            subtitle: Text(l.settingsDemoHint),
            value: widget.prefs!.showDemo,
            onChanged: (value) {
              setState(() => widget.prefs!.showDemo = value);
              widget.onChanged?.call();
            },
          ),
          SwitchListTile(
            title: Text(l.settingsAutoSync),
            value: widget.prefs!.autoSync,
            onChanged: (value) =>
                setState(() => widget.prefs!.autoSync = value),
          ),
        ],
        SwitchListTile(
          key: const ValueKey('settings-auto-reconnect'),
          title: Text(l.settingsAutoReconnect),
          subtitle: Text(l.settingsAutoReconnectHint),
          value: _autoReconnect,
          onChanged: (value) {
            setState(() => _autoReconnect = value);
            widget.settings.setAutoReconnect(value);
          },
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            FilledButton(
              onPressed: _ready && !_busy ? _save : null,
              child: Text(l.commonSave),
            ),
            FilledButton.tonal(
              onPressed: _ready && !_busy ? _check : null,
              child: Text(l.settingsCheck),
            ),
            TextButton(
              onPressed: widget.onOpenDebug,
              child: Text(l.settingsBleDebug),
            ),
          ],
        ),
      ],
    );
    if (widget.embedded) return body;
    return Scaffold(
      appBar: AppBar(title: Text(l.navMe)),
      body: body,
    );
  }

  ClinicalClient _clinical() {
    final url = _controller.text.trim().isEmpty
        ? defaultServerBaseUrl
        : _controller.text.trim();
    return ClinicalClient(baseUrl: url, token: _account?.token ?? '');
  }

  Future<void> _openClinical(Widget page) {
    return Navigator.of(context)
        .push(MaterialPageRoute<void>(builder: (_) => page));
  }

  String _roleLabel(AppLocalizations l, String role) {
    return switch (role) {
      'doctor' => l.accountRoleDoctor,
      'caregiver' => l.accountRoleCaregiver,
      _ => l.accountRolePatient,
    };
  }
}

/// Lists every language in its own name, plus "follow the system".
class _LanguagePicker extends StatelessWidget {
  const _LanguagePicker({required this.onChanged});

  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final chosen = LocaleScope.maybeOf(context)?.value;
    return InputDecorator(
      decoration: InputDecoration(
        labelText: l.settingsLanguage,
        border: const OutlineInputBorder(),
        prefixIcon: const Icon(Icons.translate),
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<String>(
          key: const ValueKey('language-picker'),
          isExpanded: true,
          isDense: true,
          value: chosen == null ? '' : localeCode(chosen),
          items: [
            DropdownMenuItem(value: '', child: Text(l.settingsLanguageSystem)),
            for (final locale in appLocales)
              DropdownMenuItem(
                value: localeCode(locale),
                child: Text(lookupAppLocalizations(locale).languageName),
              ),
          ],
          onChanged: (code) {
            if (code != null) onChanged(code);
          },
        ),
      ),
    );
  }
}
