import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/api/server_client.dart';
import 'package:bylwapp/l10n/errors.dart';
import 'package:bylwapp/l10n/l10n.dart';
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
  });

  final SettingsStore settings;
  final ServerClient Function(String baseUrl)? clientFactory;
  final CollectorPrefs? prefs;
  final bool embedded;
  final VoidCallback? onOpenDebug;
  final VoidCallback? onChanged;

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  final _controller = TextEditingController();
  bool _ready = false;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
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
