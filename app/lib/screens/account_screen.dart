import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/account/account_client.dart';
import 'package:bylwapp/account/account_store.dart';
import 'package:bylwapp/account/google_email.dart';
import 'package:bylwapp/l10n/l10n.dart';

class AccountScreen extends StatefulWidget {
  const AccountScreen({
    super.key,
    required this.client,
    required this.store,
    this.onChanged,
  });

  final AccountClient client;
  final AccountStore store;
  final VoidCallback? onChanged;

  @override
  State<AccountScreen> createState() => _AccountScreenState();
}

class _AccountScreenState extends State<AccountScreen> {
  final _email = TextEditingController();
  final _name = TextEditingController();
  final _password = TextEditingController();
  var _registering = true;
  var _role = 'patient';
  var _busy = false;
  String? _error;
  String? _google;

  @override
  void initState() {
    super.initState();
    _loadGoogle();
  }

  Future<void> _loadGoogle() async {
    try {
      final config = await widget.client.googleConfig();
      if (!mounted) return;
      final l = context.l10n;
      setState(() {
        _google = config.enabled ? l.googleSignInOn : l.googleSignInOff;
      });
    } catch (_) {}
  }

  @override
  void dispose() {
    _email.dispose();
    _name.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final l = context.l10n;
    final email = normalizeGoogleEmail(_email.text);
    if (_registering) {
      if (email == null) {
        setState(() => _error = l.accountEmailInvalid);
        return;
      }
      if (_password.text.length < 8) {
        setState(() => _error = l.accountPasswordShort);
        return;
      }
    } else if (_email.text.trim().isEmpty || _password.text.isEmpty) {
      setState(() => _error = l.accountAuthFailed);
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final session = _registering
          ? await widget.client.register(
              email: email!,
              password: _password.text,
              role: _role,
              displayName: _name.text,
            )
          : await widget.client.login(
              email: _email.text.trim(),
              password: _password.text,
            );
      await widget.store.write(session);
      widget.onChanged?.call();
      if (mounted) Navigator.of(context).maybePop();
    } on AccountException catch (error) {
      if (!mounted) return;
      setState(() => _error = _message(l, error));
    } catch (error) {
      if (!mounted) return;
      setState(() => _error = l.accountNetwork);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _message(AppLocalizations l, AccountException error) {
    switch (error.statusCode) {
      case 409:
        return l.accountEmailTaken;
      case 400:
        return l.accountRoleRejected;
      case 401:
        return l.accountAuthFailed;
      case 403:
        return l.accountNotConsole;
      default:
        return l.accountNetwork;
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    return Scaffold(
      appBar: AppBar(title: Text(l.accountTitle)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(l.accountNotConsole),
          const SizedBox(height: 12),
          SegmentedButton<bool>(
            segments: [
              ButtonSegment(value: true, label: Text(l.accountRegister)),
              ButtonSegment(value: false, label: Text(l.accountLogin)),
            ],
            selected: {_registering},
            onSelectionChanged: (value) =>
                setState(() => _registering = value.first),
          ),
          const SizedBox(height: 16),
          Directionality(
            textDirection: TextDirection.ltr,
            child: TextField(
              key: const ValueKey('account-email'),
              controller: _email,
              keyboardType: TextInputType.emailAddress,
              autocorrect: false,
              decoration: InputDecoration(labelText: l.accountEmail),
            ),
          ),
          if (_registering) ...[
            const SizedBox(height: 12),
            TextField(
              key: const ValueKey('account-name'),
              controller: _name,
              decoration: InputDecoration(labelText: l.accountName),
            ),
          ],
          const SizedBox(height: 12),
          TextField(
            key: const ValueKey('account-password'),
            controller: _password,
            obscureText: true,
            decoration: InputDecoration(labelText: l.accountPassword),
          ),
          if (_registering) ...[
            const SizedBox(height: 16),
            Text(l.accountRole),
            const SizedBox(height: 8),
            SegmentedButton<String>(
              segments: [
                ButtonSegment(
                  value: 'patient',
                  label: Text(l.accountRolePatient),
                ),
                ButtonSegment(
                  value: 'doctor',
                  label: Text(l.accountRoleDoctor),
                ),
                ButtonSegment(
                  value: 'caregiver',
                  label: Text(l.accountRoleCaregiver),
                ),
              ],
              selected: {_role},
              onSelectionChanged: (value) =>
                  setState(() => _role = value.first),
            ),
          ],
          if (_error != null) ...[
            const SizedBox(height: 12),
            Text(_error!, key: const ValueKey('account-error')),
          ],
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _busy ? null : _submit,
            child: Text(
              _registering ? l.accountSubmitRegister : l.accountSubmitLogin,
            ),
          ),
          if (_google != null)
            Text(_google!, key: const ValueKey('google-config')),
          TextButton(
            onPressed: () => setState(() => _registering = !_registering),
            child: Text(
              _registering ? l.accountSwitchToLogin : l.accountSwitchToRegister,
            ),
          ),
        ],
      ),
    );
  }
}
